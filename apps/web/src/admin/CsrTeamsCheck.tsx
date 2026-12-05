import type { AdminUser } from '@ccq/contracts';
import { CSR_ROLE, matchesAnyEmail } from '@ccq/domain';

/**
 * FB-42 (N1204-15): under the `csr_teams` editor in Admin → Settings, who in the draft has signed in to
 * QuoteFlow and holds the role they need (a lead: CsrLead; a member: Csr), so the Admin can see who still
 * needs a role from IT. Emails match a user's email or sign-in name, without regard to case. Read-only:
 * the server validates and saves the setting.
 */

export type CsrEmailStatus = 'ready' | 'no_role' | 'not_signed_in';

export interface CsrEmailCheck {
  email: string;
  status: CsrEmailStatus;
  name: string | null;
}

export interface CsrTeamCheck {
  lead: CsrEmailCheck;
  members: CsrEmailCheck[];
}

const LEAD_ROLE = 'CsrLead';

function check(email: string, role: string, users: readonly AdminUser[]): CsrEmailCheck {
  const user = users.find((u) => u.active && matchesAnyEmail(u, [email]));
  if (!user) return { email, status: 'not_signed_in', name: null };
  return {
    email,
    status: user.roles.includes(role) ? 'ready' : 'no_role',
    name: user.displayName,
  };
}

/** The draft's teams with each email's status; null when the draft is not a list of teams yet. */
export function csrTeamsCheck(draft: unknown, users: readonly AdminUser[]): CsrTeamCheck[] | null {
  let value: unknown = draft;
  if (typeof draft === 'string') {
    try {
      value = JSON.parse(draft) as unknown;
    } catch {
      return null;
    }
  }
  if (!Array.isArray(value)) return null;
  const teams: CsrTeamCheck[] = [];
  for (const t of value) {
    if (!t || typeof t !== 'object') return null;
    const { leadEmail, memberEmails } = t as { leadEmail?: unknown; memberEmails?: unknown };
    if (typeof leadEmail !== 'string' || !Array.isArray(memberEmails)) return null;
    teams.push({
      lead: check(leadEmail.trim(), LEAD_ROLE, users),
      members: memberEmails
        .filter((m): m is string => typeof m === 'string')
        .map((m) => check(m.trim(), CSR_ROLE, users)),
    });
  }
  return teams;
}

const TEXT: Record<CsrEmailStatus, (role: string) => string> = {
  ready: (role) => `signed in, has ${role}`,
  no_role: (role) => `signed in, needs the ${role} role from IT`,
  not_signed_in: () => 'not signed in yet',
};

function Line({ c, role }: { c: CsrEmailCheck; role: string }) {
  return (
    <li className="text-xs" data-testid="csr-team-email" data-status={c.status}>
      <span className="font-mono break-all">{c.email}</span>
      {c.name ? ` (${c.name})` : ''}: {TEXT[c.status](role)}
    </li>
  );
}

export function CsrTeamsCheck({ draft, users }: { draft: unknown; users: readonly AdminUser[] }) {
  const teams = csrTeamsCheck(draft, users);
  return (
    <section
      aria-label="Who has signed in"
      className="bg-secondary grid gap-2 rounded-md p-3"
      data-testid="csr-teams-check"
    >
      <p className="text-sm font-medium">Who has signed in</p>
      {teams === null ? (
        <p className="text-muted-foreground text-xs">
          Write the teams as a list, for example [{'{'}"leadEmail": "lead@example.com",
          "memberEmails": ["csr@example.com"]{'}'}].
        </p>
      ) : teams.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          No teams: every CSR lead is offered every CSR.
        </p>
      ) : (
        teams.map((t) => (
          <div key={t.lead.email} className="grid gap-1">
            <ul className="grid gap-0.5">
              <Line c={t.lead} role={LEAD_ROLE} />
            </ul>
            <ul className="grid gap-0.5 pl-4">
              {t.members.length === 0 ? (
                <li className="text-muted-foreground text-xs">No members yet.</li>
              ) : (
                t.members.map((m) => <Line key={m.email} c={m} role={CSR_ROLE} />)
              )}
            </ul>
          </div>
        ))
      )}
      <p className="text-muted-foreground text-xs">
        A person appears here once they have signed in. Every member needs the {CSR_ROLE} role and
        every lead the {LEAD_ROLE} role from IT (sales associates and representatives too).
      </p>
    </section>
  );
}
