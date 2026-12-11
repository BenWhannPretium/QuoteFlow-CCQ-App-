import { withAppRole, withRequestContext, type Database } from '@ccq/db';
import {
  findUserByEntraOid,
  getSetting,
  getUserScope,
  hasAuditSince,
  insertAuditEvent,
  listSettings,
  listUserPreferences,
  lockKey,
  setUserScope,
  syncUserRoles,
  upsertUser,
} from '@ccq/db/repos';
import {
  SHOW_FIELD_DEFINITIONS_PREFERENCE,
  showFieldDefinitions,
  type Role,
  type Scope,
} from '@ccq/domain';

import { AuthError, type Identity } from './identity';

/** A signed-in user after provisioning: what the request context is built from. */
export interface ProvisionedUser {
  userId: string;
  displayName: string;
  upn: string;
  email: string | null;
  roles: Role[];
  scope: Scope;
}

export interface RequestMeta {
  ip?: string | undefined;
  userAgent?: string | undefined;
  requestId?: string | undefined;
}

/**
 * MCP-02: what a sign-in row records. The client comes from the current request's `Identity` (the dev
 * `x-dev-client` header, the token's azp), never from the provisioning cache, so it is required here.
 */
export interface SignInMeta extends RequestMeta {
  clientApp: string;
}

/** Persistence behind sign-in. Postgres in the app; an in-memory fake in unit tests. */
export interface UserDirectory {
  /** Upsert `app_user` by oid, make `user_role` match the token, and load the data scope. */
  provision(identity: Identity): Promise<ProvisionedUser>;
  /**
   * Append a `sign_in` audit row unless the user already has one from the same client since `since`.
   * True if written. MCP-02: keyed on `meta.clientApp`, so a person's sign-in never hides an assistant's.
   */
  recordSignIn(user: ProvisionedUser, since: Date, meta: SignInMeta): Promise<boolean>;
  /** Boolean app settings, camelCased (`g1_enabled` → `g1Enabled`). */
  featureFlags(): Promise<Record<string, boolean>>;
  /** FB-63 (N1210-26): the user's screen preferences (a missing row means the default). */
  uiPreferences?(userId: string): Promise<{ showFieldDefinitions: boolean }>;
}

const camel = (key: string) => key.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

/** `default_scope_type` app setting (PRD lean: full pipeline). Only value-less scopes can be defaults. */
export function defaultScopeFrom(setting: unknown): Scope {
  return setting === 'owner' ? { type: 'owner' } : { type: 'all' };
}

export function createPgDirectory(db: Database, now: () => Date = () => new Date()): UserDirectory {
  return {
    provision: (identity) =>
      withAppRole(db, async (tx) => {
        // Dev personas keep the seeded profile (faker names) when the database has been seeded.
        const existing = identity.dev ? await findUserByEntraOid(tx, identity.oid) : undefined;
        const user = await upsertUser(tx, {
          entraOid: identity.oid,
          upn: existing?.upn ?? identity.upn,
          displayName: existing?.displayName ?? identity.displayName,
          email: existing ? existing.email : identity.email,
          lastSeenAt: now(),
        });
        if (!user.active) {
          throw new AuthError(
            'no_role',
            403,
            'Your QuoteFlow account is deactivated; contact an admin',
          );
        }
        await syncUserRoles(tx, user.id, identity.roles);

        let scope = await getUserScope(tx, user.id);
        if (!scope && identity.dev) {
          await setUserScope(tx, user.id, identity.dev.scope);
          scope = identity.dev.scope;
        }
        scope ??= defaultScopeFrom(await getSetting(tx, 'default_scope_type'));

        return {
          userId: user.id,
          displayName: user.displayName,
          upn: user.upn,
          email: user.email,
          roles: identity.roles,
          scope,
        };
      }),

    recordSignIn: (user, since, meta) =>
      withRequestContext(db, user, async (tx) => {
        // Serialized per user and client, so several API instances still write one row per window.
        await lockKey(tx, `audit-sign-in:${user.userId}:${meta.clientApp}`);
        if (await hasAuditSince(tx, user.userId, 'sign_in', since, meta.clientApp)) return false;
        await insertAuditEvent(tx, {
          actorId: user.userId,
          actorRoles: [...user.roles],
          action: 'sign_in',
          entity: 'app_user',
          entityId: user.userId,
          ip: meta.ip ?? null,
          userAgent: meta.userAgent ?? null,
          requestId: meta.requestId ?? null,
          clientApp: meta.clientApp,
        });
        return true;
      }),

    featureFlags: () =>
      withAppRole(db, async (tx) => {
        const flags: Record<string, boolean> = {};
        for (const s of await listSettings(tx)) {
          if (typeof s.value === 'boolean') flags[camel(s.key)] = s.value;
        }
        return flags;
      }),

    uiPreferences: (userId) =>
      withAppRole(db, async (tx) => {
        const stored = (await listUserPreferences(tx, userId)).find(
          (p) => p.key === SHOW_FIELD_DEFINITIONS_PREFERENCE,
        );
        return { showFieldDefinitions: showFieldDefinitions(stored?.value) };
      }),
  };
}

/** For apps built without a database (health-only unit tests): any sign-in is a 500. */
export function unavailableDirectory(): UserDirectory {
  const fail = () => Promise.reject(new Error('No database configured for user provisioning'));
  return { provision: fail, recordSignIn: fail, featureFlags: fail };
}

export const PROVISION_CACHE_MS = 5 * 60_000;
export const SIGN_IN_WINDOW_MS = 8 * 60 * 60_000;
const MAX_CACHE_ENTRIES = 10_000;

const sameRoles = (a: readonly Role[], b: readonly Role[]) =>
  a.length === b.length && a.every((r) => b.includes(r));

/**
 * Provisioning with a 5-minute cache per oid (a role change in the token bypasses the cache, so
 * removed roles take effect on the next request) and one `sign_in` audit per user per client per 8 hours.
 */
export function createIdentityService(
  directory: UserDirectory,
  {
    now = () => new Date(),
    cacheMs = PROVISION_CACHE_MS,
    signInWindowMs = SIGN_IN_WINDOW_MS,
  }: { now?: () => Date; cacheMs?: number; signInWindowMs?: number } = {},
) {
  const cache = new Map<string, { user: ProvisionedUser; at: number }>();
  /** MCP-02: `${userId}:${clientApp}` → when this process last checked that sign-in. */
  const lastSignInCheck = new Map<string, number>();

  return {
    async resolve(identity: Identity, meta: RequestMeta): Promise<ProvisionedUser> {
      const t = now().getTime();
      const hit = cache.get(identity.oid);
      let user: ProvisionedUser;
      if (hit && t - hit.at < cacheMs && sameRoles(hit.user.roles, identity.roles)) {
        user = hit.user;
      } else {
        user = await directory.provision(identity);
        if (cache.size >= MAX_CACHE_ENTRIES) cache.clear();
        cache.set(identity.oid, { user, at: t });
      }

      // MCP-02: the client is this request's, from its Identity. Never from the oid-keyed `cache` or the
      // ProvisionedUser it holds: a cache hit from a web request must not make an agent request look like web.
      const clientApp = identity.client.clientApp;
      const signInKey = `${user.userId}:${clientApp}`;
      const checked = lastSignInCheck.get(signInKey);
      if (checked === undefined || t - checked >= signInWindowMs) {
        // Marked before the write: the page's first requests arrive together and each would record one.
        if (lastSignInCheck.size >= MAX_CACHE_ENTRIES) lastSignInCheck.clear();
        lastSignInCheck.set(signInKey, t);
        try {
          await directory.recordSignIn(user, new Date(t - signInWindowMs), { ...meta, clientApp });
        } catch (err) {
          if (checked === undefined) lastSignInCheck.delete(signInKey);
          else lastSignInCheck.set(signInKey, checked);
          throw err;
        }
      }
      return user;
    },
    featureFlags: () => directory.featureFlags(),
    /** FB-63: the defaults when the directory cannot read preferences (a fake in unit tests). */
    uiPreferences: (userId: string) =>
      directory.uiPreferences?.(userId) ?? Promise.resolve({ showFieldDefinitions: true }),
    /**
     * Forget cached users (B-19: after an admin edits a data scope, so this instance applies it on the
     * next request; other instances pick it up when their 5-minute cache entry expires).
     */
    clear: () => cache.clear(),
  };
}

export type IdentityService = ReturnType<typeof createIdentityService>;
