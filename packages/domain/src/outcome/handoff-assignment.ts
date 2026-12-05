import { z } from 'zod';

import { DomainError } from '../errors';
import {
  HANDOFF_STAGE_KEYS,
  type HandoffInput,
  type HandoffValues,
  type ReceivingRoleOption,
} from './handoff';
import { COMMIT_STAGE_KEY } from './report';
import { proposalCalendarDate } from '../final-review/release';
import { isRole, type Role } from '../types/roles';

/**
 * FB-36 (Dec 1 QuoteFlow Sync up; Bailey Schmitt; provisional): who receives an award.
 *
 * - N1201-11: the NPI hand-off lead reviews the award and assigns an NPI project engineer (post-award).
 *   That assignment **is** the hand-off acceptance ("accepted by" date), so the KAM no longer ticks
 *   "Hand-off accepted by the receiving team". Behind `handoff_npi_assignment_enabled` (seeded off).
 * - N1201-12: a CSR lead assigns the CSR. It never blocks a gate. Behind `handoff_csr_assignment_enabled`
 *   (seeded off).
 *
 * With a setting off, that half of the hand-off behaves exactly as before FB-36. Pure: the API loads the
 * record, the assignee and the settings, then writes what the plan says.
 */

/** The two app settings (provisional, seeded `false`: the roles have no members until IT creates them). */
export const HANDOFF_NPI_ASSIGNMENT_SETTING = 'handoff_npi_assignment_enabled';
export const HANDOFF_CSR_ASSIGNMENT_SETTING = 'handoff_csr_assignment_enabled';
export const HANDOFF_NPI_ASSIGNMENT_ENABLED_SEED = false;
export const HANDOFF_CSR_ASSIGNMENT_ENABLED_SEED = false;

/** Help text shown above each new block on the hand-off card (app settings, provisional wording). */
export const HANDOFF_NPI_HELP_SETTING = 'handoff_npi_help_text';
export const HANDOFF_CSR_HELP_SETTING = 'handoff_csr_help_text';
export const HANDOFF_NPI_HELP_SEED =
  'The NPI hand-off lead reviews the award and assigns an NPI project engineer (post-award). The assignment is the hand-off acceptance.';
export const HANDOFF_CSR_HELP_SEED =
  'A CSR lead assigns the CSR who looks after the customer after the award. It does not hold up closing the quote.';

/** The role an assignee must hold: the NPI project engineer (post-award) is `PostAward` (FB-35). */
export const NPI_ENGINEER_ROLE: Role = 'PostAward';
export const CSR_ROLE: Role = 'Csr';

/**
 * FB-42 (N1204-14; provisional, waits on Bailey Schmitt): the roles the NPI hand-off lead may assign,
 * an app setting seeded with today's picker (`PostAward`, the NPI project engineer). Adding
 * `ProductEngineer` is Bailey's decision, not the build's. Only post-award engineering roles are valid.
 */
export const HANDOFF_NPI_ASSIGNEE_ROLES_SETTING = 'handoff_npi_assignee_roles';
export const HANDOFF_NPI_ASSIGNEE_ROLES_SEED: readonly Role[] = [NPI_ENGINEER_ROLE];
/** The post-award engineering roles `handoff_npi_assignee_roles` may name. */
export const NPI_ASSIGNABLE_ROLES: readonly Role[] = ['PostAward', 'ProductEngineer'];

const npiAssigneeRolesSchema = z
  .array(z.string().trim())
  .min(1, 'Name at least one role')
  .refine((roles) => new Set(roles).size === roles.length, 'Each role only once')
  .refine(
    (roles) => roles.every((r) => isRole(r) && NPI_ASSIGNABLE_ROLES.includes(r)),
    `Only post-award roles: ${NPI_ASSIGNABLE_ROLES.join(', ')}`,
  );

/** Validates `handoff_npi_assignee_roles`. Throws INVALID_CONFIG. */
export function parseNpiAssigneeRoles(value: unknown): Role[] {
  const parsed = npiAssigneeRolesSchema.safeParse(value);
  if (!parsed.success) {
    throw new DomainError(
      'INVALID_CONFIG',
      `handoff_npi_assignee_roles: ${parsed.error.issues[0]?.message ?? 'not valid'}`,
    );
  }
  return parsed.data as Role[];
}

/** The stored setting for reading; a missing or malformed value falls back to the seed (today's picker). */
export function npiAssigneeRolesOrSeed(value: unknown): Role[] {
  try {
    return parseNpiAssigneeRoles(value);
  } catch {
    return [...HANDOFF_NPI_ASSIGNEE_ROLES_SEED];
  }
}

/**
 * FB-42 (N1204-15; provisional): each CSR lead assigns from their own team. An app setting, seeded empty
 * (every CSR lead is offered every active CSR, as before). Emails, because most people have not signed
 * in yet; an Admin enters the lists. Never seed or commit a real name or email.
 */
export const CSR_TEAMS_SETTING = 'csr_teams';
export interface CsrTeam {
  leadEmail: string;
  memberEmails: string[];
}
export const CSR_TEAMS_SEED: readonly CsrTeam[] = [];

const teamEmail = z.string().trim().toLowerCase().pipe(z.email('Enter an email address'));

const csrTeamsSchema = z
  .array(
    z.object({
      leadEmail: teamEmail,
      memberEmails: z
        .array(teamEmail)
        .refine((m) => new Set(m).size === m.length, 'A member is listed twice in one team'),
    }),
  )
  .refine(
    (teams) => new Set(teams.map((t) => t.leadEmail)).size === teams.length,
    'A lead is listed twice',
  );

/** Validates `csr_teams`: lower-cased, trimmed emails, no lead twice, no member twice in one team. */
export function parseCsrTeams(value: unknown): CsrTeam[] {
  const parsed = csrTeamsSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? ` (at ${issue.path.join('.')})` : '';
    throw new DomainError('INVALID_CONFIG', `csr_teams: ${issue?.message ?? 'not valid'}${where}`);
  }
  return parsed.data;
}

/** The stored setting for reading; a malformed value reads as no teams (today's picker). */
export function csrTeamsOrEmpty(value: unknown): CsrTeam[] {
  try {
    return parseCsrTeams(value);
  } catch {
    return [];
  }
}

/** A person's sign-in addresses (either may be missing). */
export interface SignInIdentity {
  email?: string | null;
  upn?: string | null;
}

/** The lower-cased email and UPN of a person, without blanks or repeats. */
export function identityEmails(person: SignInIdentity): string[] {
  return [
    ...new Set(
      [person.email, person.upn]
        .map((e) => e?.trim().toLowerCase() ?? '')
        .filter((e) => e.length > 0),
    ),
  ];
}

/** Whether one of the person's addresses is in `emails`, case-insensitive on both sides. */
export function matchesAnyEmail(person: SignInIdentity, emails: readonly string[]): boolean {
  const wanted = new Set(emails.map((e) => e.trim().toLowerCase()));
  return identityEmails(person).some((e) => wanted.has(e));
}

/**
 * The team a CSR lead assigns from, or null for "every active CSR": null when the assigner is an Admin
 * (Admin always sees everyone) or has no entry in `csr_teams`. Matches the lead's email and UPN,
 * case-insensitively. An empty setting therefore changes nothing.
 */
export function csrTeamForAssigner(
  teams: readonly CsrTeam[],
  assigner: SignInIdentity & { roles: readonly string[] },
): CsrTeam | null {
  if (assigner.roles.includes('Admin')) return null;
  return teams.find((t) => matchesAnyEmail(assigner, [t.leadEmail])) ?? null;
}

/** The receiving-role code the assignment fills in, when the configured list still has it. */
export const NPI_RECEIVING_ROLE_CODE = 'npi_post_award_pm';

/** The six `handoff_record` columns FB-36 adds. All null until someone is assigned. */
export interface HandoffAssignments {
  npiEngineerId: string | null;
  npiAssignedBy: string | null;
  npiAssignedAt: Date | null;
  csrUserId: string | null;
  csrAssignedBy: string | null;
  csrAssignedAt: Date | null;
}

/**
 * What a new award writes into the six columns: nothing assigned. A re-quote followed by a new award
 * upserts the same record, so without this the earlier award's assignments would survive; the audit
 * trail keeps them.
 */
export const NO_HANDOFF_ASSIGNMENTS: Readonly<HandoffAssignments> = Object.freeze({
  npiEngineerId: null,
  npiAssignedBy: null,
  npiAssignedAt: null,
  csrUserId: null,
  csrAssignedBy: null,
  csrAssignedAt: null,
});

/** The person being assigned, as the API loaded them. */
export interface HandoffAssignee {
  id: string;
  displayName: string;
  active: boolean;
  roles: readonly string[];
  /** FB-42: the sign-in addresses, matched against the CSR lead's team. */
  email?: string | null;
  upn?: string | null;
}

export type HandoffAssignmentKind = 'npi' | 'csr';

export type HandoffAssignmentPlan =
  | {
      ok: true;
      /** The record after the assignment (only changes when this assignment records the acceptance). */
      values: HandoffValues;
      assignments: HandoffAssignments;
      /** The person assigned before, when this is a change. */
      previousId: string | null;
      /** This assignment recorded the hand-off acceptance (NPI only, first time on an open record). */
      accepted: boolean;
      /** The same person was already assigned: nothing to write, nobody to tell. */
      unchanged: boolean;
    }
  | { ok: false; status: 404 | 409 | 422; errors: DomainError[] };

const WHO: Record<HandoffAssignmentKind, string> = {
  npi: 'an NPI project engineer (post-award)',
  csr: 'a CSR',
};

/**
 * Plan an assignment (`PUT /quotes/:qn/handoff/npi-engineer` or `/csr`). Refused when the setting is
 * off, outside Commit & Hand Off and Closed – Won, before the award opened the record, or for someone
 * who is not an active holder of the assignee role.
 *
 * NPI (B.2): when the record is not accepted yet (`completedAt` null) the assignment accepts it, as a
 * manual acceptance would, so G6's `COMMITTED` rule passes with nobody ticking the old box: `completedAt`
 * and `completedBy` (the lead), the accepted-by date (the day of the first assignment, US Central), the
 * receiving contact (the engineer's name) and the receiving role (`npi_post_award_pm`, only while the
 * configured list still has it; otherwise left empty so an Admin's edit of the list can never make the
 * assignment fail). When it is already accepted (a KAM accepted it by hand) only the three `npi_*`
 * columns change: the KAM's acceptance fields are left exactly as they are. A reassignment changes the
 * engineer and never the date.
 *
 * CSR (C.2): only the three `csr_*` columns change. Nothing in G6 needs a CSR.
 *
 * FB-42: the NPI assignee must hold one of `npiAssigneeRoles` (`handoff_npi_assignee_roles`, seeded
 * `PostAward`); a CSR lead with a team in `csr_teams` (`csrTeam`) may assign only a member of it.
 */
export function planHandoffAssignment(input: {
  kind: HandoffAssignmentKind;
  enabled: boolean;
  stageKey: string;
  current: HandoffValues | null;
  assignments: HandoffAssignments | null;
  assignee: HandoffAssignee | null;
  actorId: string;
  now: Date;
  receivingRoles: readonly ReceivingRoleOption[];
  /** FB-42: the roles an NPI assignee may hold; omitted = the seed (`PostAward`). */
  npiAssigneeRoles?: readonly Role[];
  /** FB-42: the assigning CSR lead's team (`csrTeamForAssigner`); null or omitted = every CSR. */
  csrTeam?: CsrTeam | null;
}): HandoffAssignmentPlan {
  const { kind, current, assignee, now } = input;
  if (!input.enabled) {
    return {
      ok: false,
      status: 409,
      errors: [
        new DomainError(
          'ASSIGNMENT_OFF',
          kind === 'npi'
            ? 'Assigning an NPI project engineer is switched off (handoff_npi_assignment_enabled). The KAM records the hand-off acceptance on the hand-off card.'
            : 'Assigning a CSR is switched off (handoff_csr_assignment_enabled).',
        ),
      ],
    };
  }
  if (!HANDOFF_STAGE_KEYS.includes(input.stageKey) || !current) {
    return {
      ok: false,
      status: 409,
      errors: [
        new DomainError(
          'NOT_AWARDED',
          `You can assign ${WHO[kind]} only after the customer's award is recorded (Commit & Hand Off or Closed – Won)`,
        ),
      ],
    };
  }
  const roles: readonly string[] =
    kind === 'npi' ? (input.npiAssigneeRoles ?? HANDOFF_NPI_ASSIGNEE_ROLES_SEED) : [CSR_ROLE];
  if (!assignee || !assignee.active || !assignee.roles.some((r) => roles.includes(r))) {
    return {
      ok: false,
      status: 422,
      errors: [
        new DomainError(
          'INVALID_ASSIGNEE',
          `Choose an active user who is ${WHO[kind]} in QuoteFlow`,
          'userId',
        ),
      ],
    };
  }

  if (kind === 'csr' && input.csrTeam && !matchesAnyEmail(assignee, input.csrTeam.memberEmails)) {
    return {
      ok: false,
      status: 422,
      errors: [
        new DomainError(
          'INVALID_ASSIGNEE',
          'Choose a CSR from your own team (Admin, Settings: CSR teams)',
          'userId',
        ),
      ],
    };
  }

  const before = input.assignments ?? NO_HANDOFF_ASSIGNMENTS;
  const previousId = kind === 'npi' ? before.npiEngineerId : before.csrUserId;
  if (previousId === assignee.id) {
    return {
      ok: true,
      values: current,
      assignments: { ...before },
      previousId,
      accepted: false,
      unchanged: true,
    };
  }

  if (kind === 'csr') {
    return {
      ok: true,
      values: current,
      assignments: {
        ...before,
        csrUserId: assignee.id,
        csrAssignedBy: input.actorId,
        csrAssignedAt: now,
      },
      previousId,
      accepted: false,
      unchanged: false,
    };
  }

  const assignments: HandoffAssignments = {
    ...before,
    npiEngineerId: assignee.id,
    npiAssignedBy: input.actorId,
    npiAssignedAt: now,
  };
  if (current.completedAt) {
    // Accepted already (by hand, or by an earlier assignment): the acceptance fields stay as they are.
    return {
      ok: true,
      values: current,
      assignments,
      previousId,
      accepted: false,
      unchanged: false,
    };
  }
  const roleCode = input.receivingRoles.some((r) => r.code === NPI_RECEIVING_ROLE_CODE)
    ? NPI_RECEIVING_ROLE_CODE
    : null;
  return {
    ok: true,
    values: {
      ...current,
      receivingRole: roleCode,
      receivingRoleOther: null,
      receivingContactName: assignee.displayName,
      acceptedOn: proposalCalendarDate(now),
      completedAt: now,
      completedBy: input.actorId,
    },
    assignments,
    previousId,
    accepted: true,
    unchanged: false,
  };
}

/**
 * B.4: with `handoff_npi_assignment_enabled` on, the NPI hand-off lead's assignment records the
 * acceptance, so `PUT /handoff` refuses a change to the four acceptance controls (receiving role and
 * team, receiving contact, accepted-by date, "Hand-off accepted"). A key sent with the value it already
 * has is not a change. Everything else on the card (evidence, CER, notes, "Ready for CER development")
 * still saves. With the setting off this returns nothing: the card works as before FB-36.
 */
export function handoffAcceptanceLockErrors(input: {
  enabled: boolean;
  current: HandoffValues | null;
  edit: HandoffInput;
}): DomainError[] {
  if (!input.enabled) return [];
  const { current, edit } = input;
  const text = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);
  const differs = (
    key: 'receivingRole' | 'receivingRoleOther' | 'receivingContactName' | 'acceptedOn',
  ) => {
    const sent = text(edit[key]);
    return sent !== undefined && sent !== (current?.[key] ?? null);
  };
  const locked: string[] = [];
  if (differs('receivingRole') || differs('receivingRoleOther')) locked.push('receivingRole');
  if (differs('receivingContactName')) locked.push('receivingContactName');
  if (differs('acceptedOn')) locked.push('acceptedOn');
  if (edit.complete !== undefined && edit.complete !== !!current?.completedAt) {
    locked.push('complete');
  }
  return locked.map(
    (field) =>
      new DomainError(
        'ACCEPTANCE_BY_ASSIGNMENT',
        'The NPI hand-off lead’s assignment of an NPI project engineer records the hand-off acceptance, so it cannot be changed here',
        field,
      ),
  );
}

/** Whether the hand-off still waits on the NPI hand-off lead (the same fact G6's `COMMITTED` rule reads). */
export function awaitingNpiAssignment(input: {
  enabled: boolean;
  stageKey: string;
  completedAt: Date | string | null | undefined;
  hasRecord: boolean;
}): boolean {
  return (
    input.enabled && input.stageKey === COMMIT_STAGE_KEY && input.hasRecord && !input.completedAt
  );
}
