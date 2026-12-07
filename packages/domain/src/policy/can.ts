import { ForbiddenError } from '../errors';
import { PERMISSION_MATRIX } from './matrix';
import type { Grant } from './matrix';
import { isAgent, type Actor } from '../types/actor';
import type { UserId } from '../types/ids';
import { PERMISSIONS } from '../types/permissions';
import type { Permission } from '../types/permissions';
import type { QuoteState } from '../types/quote';
import { HANDOFF_ROLES } from '../types/roles';
import type { Role } from '../types/roles';

/** What a permission check needs to know about the thing being touched. A `QuoteState` fits. */
export interface PolicyResource {
  kamUserId?: UserId;
  assignedEngineerId?: UserId | null;
  /** FB-16: the production scheduler assigned to the quote's capacity part. */
  assignedSchedulerId?: UserId | null;
  /** FB-21: the pricer the pricing lead assigned (`payback.request` for Pricing). */
  assignedPricerId?: string | null;
  region?: string;
  accountId?: string;
  stageKey?: string;
  /** For override permissions: the field the override targets. */
  overrideField?: string;
}

export type ResourceFromQuote = Pick<
  QuoteState,
  | 'kamUserId'
  | 'assignedEngineerId'
  | 'assignedSchedulerId'
  | 'assignedPricerId'
  | 'region'
  | 'accountId'
  | 'stageKey'
>;

function grantApplies(grant: Grant, actor: Actor, resource: PolicyResource | undefined): boolean {
  if (grant === true) return true;
  // A qualified grant is about specific resources: without one, there is nothing to qualify against.
  if (!resource) return false;
  switch (grant.kind) {
    case 'own':
      return resource.kamUserId === actor.userId;
    case 'assigned':
      return resource.assignedEngineerId === actor.userId;
    case 'assignedScheduler':
      return resource.assignedSchedulerId != null && resource.assignedSchedulerId === actor.userId;
    case 'assignedPricer':
      return resource.assignedPricerId != null && resource.assignedPricerId === actor.userId;
    case 'fields':
      return resource.overrideField !== undefined && grant.fields.includes(resource.overrideField);
    case 'stages':
      return resource.stageKey !== undefined && grant.stageKeys.includes(resource.stageKey);
  }
}

/** The roles RLS never narrows by an `owner` scope (`app_sees_all_quotes`, migration 0031). Keep in step. */
const SEES_ALL_QUOTES: readonly Role[] = [
  'Admin',
  'Leadership',
  'EngLead',
  'Pricing',
  'PricingLead',
  'Finance',
  'Approver',
  'SalesLeader',
];

/**
 * Data scope: all | owner (KAM of the quote, the assigned engineer for an Engineer, or the assigned
 * scheduler for a ProductionScheduler) | region | account_list. The hand-off roles (FB-35) are not
 * scoped here: `can()` scopes their grants by the stage (`roleInScope`).
 */
export function inScope(actor: Actor, resource: PolicyResource): boolean {
  const scope = actor.scope;
  switch (scope.type) {
    case 'all':
      return true;
    case 'owner':
      // Owner means "mine": the KAM of the quote, for an Engineer the assigned engineer, or (FB-16) for a
      // ProductionScheduler the assigned scheduler (matches RLS `app_quote_visible`, migration 0045).
      // Only those three follow it: the roles RLS shows every quote are not narrowed, so the
      // `default_scope_type = owner` setting cannot lock the leads and approvers out of every gate.
      return (
        actor.roles.some((role) => SEES_ALL_QUOTES.includes(role)) ||
        (resource.kamUserId !== undefined && resource.kamUserId === actor.userId) ||
        (actor.roles.includes('Engineer') &&
          resource.assignedEngineerId != null &&
          resource.assignedEngineerId === actor.userId) ||
        (actor.roles.includes('ProductionScheduler') &&
          resource.assignedSchedulerId != null &&
          resource.assignedSchedulerId === actor.userId)
      );
    case 'region':
      return resource.region !== undefined && scope.values.includes(resource.region);
    case 'account_list':
      return resource.accountId !== undefined && scope.values.includes(resource.accountId);
  }
}

/**
 * MCP-01 (plan P0-3): the permissions that read figures (price, margin, capital, payback, the offer
 * letter's piece prices). An AI assistant's request never holds them, whatever the user's roles, so every
 * service that hides figures from a role without them (Finance, FB-42) hides them from an assistant the
 * same way. Resource checks only (`hasPermission`, `can`): the route gate (`holdsPermission`) is
 * unchanged, and an assistant cannot reach the routes behind these permissions anyway (the agent
 * allow-list in the API's auth hook).
 */
export const AGENT_WITHHELD_PERMISSIONS: readonly Permission[] = [
  'quote.read.commercialFields',
  'roi.read',
  'offer.read',
];

const withheldFromAgent = (actor: Actor, permission: Permission): boolean =>
  isAgent(actor) && AGENT_WITHHELD_PERMISSIONS.includes(permission);

/**
 * True if any of the actor's roles grants the permission (union of roles), ignoring data scope. MCP-01:
 * never one of `AGENT_WITHHELD_PERMISSIONS` for an assistant's request.
 */
export function hasPermission(
  actor: Actor,
  permission: Permission,
  resource?: PolicyResource,
): boolean {
  if (withheldFromAgent(actor, permission)) return false;
  const grants = PERMISSION_MATRIX[permission];
  return actor.roles.some((role) => {
    const grant = grants[role];
    return grant !== undefined && grantApplies(grant, actor, resource);
  });
}

/**
 * The data scope of one role's grant. A hand-off role (FB-35) is scoped by the stage, as row-level
 * security scopes it (`app_quote_visible`, the FB-35 migration fb35_handoff_roles): the resource is in its scope when the role
 * may read it (its own `quote.read` stage qualifier), whatever the user's owner, region or account
 * scope. Every other role follows `inScope`. Per role, so a region-scoped KAM who is also a CSR reads a
 * quote outside their region as CSR and still cannot edit it as KAM.
 */
function roleInScope(actor: Actor, role: Role, resource: PolicyResource): boolean {
  if (HANDOFF_ROLES.includes(role)) {
    const read = PERMISSION_MATRIX['quote.read'][role];
    return read !== undefined && grantApplies(read, actor, resource);
  }
  return inScope(actor, resource);
}

/**
 * Role permission AND data scope, for some one role of the actor. With no `resource`, only the role is
 * checked (scope can't be evaluated), and qualified grants (own/assigned/…) don't apply. Routes should
 * always pass the resource.
 */
export function can(actor: Actor, permission: Permission, resource?: PolicyResource): boolean {
  if (resource === undefined) return hasPermission(actor, permission);
  if (withheldFromAgent(actor, permission)) return false;
  const grants = PERMISSION_MATRIX[permission];
  return actor.roles.some((role) => {
    const grant = grants[role];
    return (
      grant !== undefined &&
      grantApplies(grant, actor, resource) &&
      roleInScope(actor, role, resource)
    );
  });
}

export function assertCan(actor: Actor, permission: Permission, resource?: PolicyResource): void {
  if (!can(actor, permission, resource)) throw new ForbiddenError(permission);
}

export function canSeeOverrideLog(actor: Actor): boolean {
  return hasPermission(actor, 'overrideLog.read');
}

/**
 * Price, margin and capital figures. FB-42: every role but Finance. MCP-01: never an AI assistant's
 * request, whatever its roles (the plan's P0-3: the assistant's vendor never receives a figure).
 */
export function canSeeCommercialFields(actor: Actor): boolean {
  return !isAgent(actor) && hasPermission(actor, 'quote.read.commercialFields');
}

/**
 * Route-level check: does any of the actor's roles hold the permission at all, qualified grants
 * included? A KAM holds `outcome.record` (own quotes only), so the route lets them in and the
 * service runs `assertCan` with the resource. Never use this as the final check on a resource.
 */
export function holdsPermission(actor: Pick<Actor, 'roles'>, permission: Permission): boolean {
  const grants = PERMISSION_MATRIX[permission];
  return actor.roles.some((role) => grants[role] !== undefined);
}

export function assertHoldsPermission(actor: Pick<Actor, 'roles'>, permission: Permission): void {
  if (!holdsPermission(actor, permission)) throw new ForbiddenError(permission);
}

/** Every permission the roles hold in any form (what `GET /me` reports to the UI). */
export function permissionsForRoles(roles: readonly Role[]): Permission[] {
  return PERMISSIONS.filter((p) => holdsPermission({ roles }, p));
}
