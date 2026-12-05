import { ROLE_LABELS, roleLabel as domainRoleLabel, type Role } from '@ccq/domain';

/**
 * Role landing pages (F-02): the "My work" view of the Command Center (FB-18, W13-29). The header, the
 * call to action and the order of roles live here; the dashboard blocks themselves come from
 * `GET /api/v1/dashboards/:role` (B-17, `Dashboards.tsx`). Roles without a data dashboard (Admin, the
 * hand-off roles) keep the static cards below.
 * Copy here names roles and work, never stage or gate labels: those come from config.
 */
export type LandingRole = Role;

export interface LandingCard {
  title: string;
  description: string;
}

export interface LandingDefinition {
  role: LandingRole;
  /** Short role name for the eyebrow and the role switcher. */
  roleLabel: string;
  title: string;
  description: string;
  action?: { label: string; to: string; permission: string };
  /** Static cards, only for roles without a data dashboard. */
  cards?: LandingCard[];
}

export const LANDINGS: Record<LandingRole, LandingDefinition> = {
  KAM: {
    role: 'KAM',
    roleLabel: ROLE_LABELS.KAM,
    title: 'My quotes',
    description: 'Your intakes and quotes, and anything waiting on you.',
    action: { label: 'New intake', to: '/intake/new', permission: 'quote.create' },
  },
  SalesLeader: {
    role: 'SalesLeader',
    roleLabel: ROLE_LABELS.SalesLeader,
    title: 'Sales pipeline',
    description: 'Qualification decisions and the health of your team’s pipeline.',
    action: { label: 'New intake', to: '/intake/new', permission: 'quote.create' },
  },
  EngLead: {
    role: 'EngLead',
    roleLabel: ROLE_LABELS.EngLead,
    title: 'Engineering queue',
    description: 'Assign upfront engineering work and keep the queue moving.',
    action: { label: 'Open the queue', to: '/queue/engineering', permission: 'queue.assign' },
  },
  Engineer: {
    role: 'Engineer',
    roleLabel: ROLE_LABELS.Engineer,
    title: 'My assignments',
    description: 'The engineering reviews assigned to you.',
    action: { label: 'Open my work', to: '/queue/engineering', permission: 'engQueue.read' },
  },
  // FB-16 (W13-15; D-008 open, provisional): the Production Scheduler works the capacity part of a quote
  // alongside the engineer. No data dashboard: the action opens the queue page, which lists their
  // capacity requests first.
  ProductionScheduler: {
    role: 'ProductionScheduler',
    roleLabel: ROLE_LABELS.ProductionScheduler,
    title: 'Capacity requests',
    description:
      'The quotes whose capacity you own: enter the capacity evidence, then approve or block capacity.',
    action: {
      label: 'Open my capacity requests',
      to: '/queue/engineering',
      permission: 'engQueue.read',
    },
    cards: [
      {
        title: 'When a quote needs you',
        description:
          'You get a notification here and an email when the engineering lead assigns you to a quote, and again when the engineer has saved the plant and the machine type (“Capacity can start”). You can start earlier: nothing locks you out. The notification opens the quote’s Engineering tab.',
      },
      {
        title: 'What you do',
        description:
          'On the Engineering tab, the cards marked “Your part”: add the capacity evidence rows (site, line, effectiveness, how loaded the line is today) and QuoteFlow calculates the utilization with this business added. Then approve capacity, or block it with a note. A block sends the work straight back to the engineer with your note.',
      },
      {
        title: 'What you don’t do',
        description:
          'The solution, the pack-out and the two-step fields are the engineer’s part: you can read them but not change them. The engineering lead decides feasibility.',
      },
    ],
  },
  Pricing: {
    role: 'Pricing',
    roleLabel: ROLE_LABELS.Pricing,
    title: 'Pricing desk',
    description: 'Quotes ready to price and proposals coming up for renewal.',
    action: { label: 'Open the queue', to: '/queue/pricing', permission: 'quoting.edit' },
  },
  // B-26: the pricing lead triages Quoting work to the pricers (pricingQueue.assign).
  PricingLead: {
    role: 'PricingLead',
    roleLabel: ROLE_LABELS.PricingLead,
    title: 'Pricing triage',
    description: 'Assign Quoting work to the pricers and keep the pricing queue balanced.',
    action: { label: 'Open the queue', to: '/queue/pricing', permission: 'pricingQueue.assign' },
  },
  // FB-07 (F-083, D-001): Finance builds the ROI from Pricing's costing model and uploads it. No queue
  // and no data dashboard: the "ready for its ROI" notice links to the quote's Quoting tab.
  Finance: {
    role: 'Finance',
    roleLabel: ROLE_LABELS.Finance,
    title: 'Payback requests',
    description:
      'Quotes that need a payback model: take the assumptions from the costing model on the quote and upload the payback model.',
    action: { label: 'Find a quote', to: '/quotes', permission: 'quote.read' },
    cards: [
      {
        title: 'When a quote needs you',
        description:
          'You get a notification here and an email when the pricer or the pricing lead asks you for a payback model on a quote, with their note if they wrote one. If they withdraw the request, you are told so you can stop. The notification opens the Quoting tab, where you take action.',
      },
      {
        title: 'What you do',
        description:
          'On the Quoting tab, step 2 (Payback): download the current costing model, build the payback model on your template, then upload it. QuoteFlow shows a short summary of its headline figures, read from the workbook. A new upload replaces the current version; earlier versions stay in the history.',
      },
      {
        title: 'What you don’t do',
        description:
          'You provide the payback model; the pricing lead approves the price once it is uploaded. You can read quotes, upload the payback model and comment. You do not see prices, margins, capital figures, the price approval details or the offer letter, and you cannot change anything else.',
      },
    ],
  },
  Approver: {
    role: 'Approver',
    roleLabel: ROLE_LABELS.Approver,
    title: 'Approvals',
    description: 'Quotes waiting for your final review decision.',
    action: { label: 'Review approvals', to: '/approvals', permission: 'gate.G4.decide' },
  },
  // FB-18 (W13-29): no "Open analytics" button. Analytics is the second view of the Command Center, one
  // click away in the header for everyone who may read it.
  Leadership: {
    role: 'Leadership',
    roleLabel: ROLE_LABELS.Leadership,
    title: 'Leadership overview',
    description: 'Pipeline value, throughput and where work is waiting.',
  },
  Admin: {
    role: 'Admin',
    roleLabel: ROLE_LABELS.Admin,
    title: 'Administration',
    description: 'Configuration, users and system status.',
    action: { label: 'Open admin', to: '/admin', permission: 'config.manage' },
    cards: [
      { title: 'Provisional settings', description: 'Seed values still waiting on an owner.' },
      { title: 'Users and roles', description: 'Who has which QuoteFlow role.' },
    ],
  },
  // FB-35 (N1201-13, provisional): the hand-off roles read a quote from the moment the customer's award
  // is recorded, and edit nothing. Assigning the NPI project engineer and the CSR comes with FB-36. No
  // data dashboard: the action opens the Pipeline, which lists only the quotes they may read.
  // PostAward is the NPI project engineer (post-award); its key and Entra role keep the old name.
  PostAward: {
    role: 'PostAward',
    roleLabel: ROLE_LABELS.PostAward,
    title: 'Awarded quotes',
    description:
      'The quotes customers have awarded, from the moment the award is recorded: what was agreed, the figures and the files.',
    action: { label: 'Find an awarded quote', to: '/quotes', permission: 'quote.read' },
    cards: [
      {
        title: 'What you can see',
        description:
          'Every quote from the moment the customer’s award is recorded, with all its figures, files and offer letters. You do not see a quote before the award.',
      },
      {
        title: 'Coming next',
        description:
          'With the next release, the NPI hand-off lead assigns you to the awards you will run, and you are told when they do.',
      },
      {
        title: 'What you don’t do',
        description: 'You read the quote and may comment on it. You cannot change anything on it.',
      },
    ],
  },
  NpiLead: {
    role: 'NpiLead',
    roleLabel: ROLE_LABELS.NpiLead,
    title: 'Awards to hand off',
    description:
      'The quotes customers have awarded, from the moment the award is recorded, ready for an NPI project engineer.',
    action: { label: 'Find an awarded quote', to: '/quotes', permission: 'quote.read' },
    cards: [
      {
        title: 'What you can see',
        description:
          'Every quote from the moment the customer’s award is recorded, with all its figures, files and offer letters. You do not see a quote before the award.',
      },
      {
        title: 'Coming next',
        description:
          'With the next release, you are told when an award is recorded, review it and assign the NPI project engineer (post-award) here.',
      },
      {
        title: 'What you don’t do',
        description:
          'Until then you read the quote and may comment on it. You cannot change anything on it.',
      },
    ],
  },
  CsrLead: {
    role: 'CsrLead',
    roleLabel: ROLE_LABELS.CsrLead,
    title: 'Awards for customer success',
    description:
      'The quotes customers have awarded, from the moment the award is recorded, so you get the first pass and the details first-hand.',
    action: { label: 'Find an awarded quote', to: '/quotes', permission: 'quote.read' },
    cards: [
      {
        title: 'What you can see',
        description:
          'Every quote from the moment the customer’s award is recorded, with all its figures, files and offer letters. You do not see a quote before the award.',
      },
      {
        title: 'Coming next',
        description:
          'With the next release, you are told when an award is recorded and assign the CSR (or a sales associate) here.',
      },
      {
        title: 'What you don’t do',
        description:
          'Until then you read the quote and may comment on it. You cannot change anything on it.',
      },
    ],
  },
  Csr: {
    role: 'Csr',
    roleLabel: ROLE_LABELS.Csr,
    title: 'Awarded quotes',
    description:
      'The quotes customers have awarded, from the moment the award is recorded, so you have the details first-hand, not from the sales rep.',
    action: { label: 'Find an awarded quote', to: '/quotes', permission: 'quote.read' },
    cards: [
      {
        title: 'What you can see',
        description:
          'Every quote from the moment the customer’s award is recorded, with all its figures, files and offer letters. You do not see a quote before the award.',
      },
      {
        title: 'Coming next',
        description:
          'With the next release, your CSR lead assigns you to the awards you will look after, and you are told when they do.',
      },
      {
        title: 'What you don’t do',
        description: 'You read the quote and may comment on it. You cannot change anything on it.',
      },
    ],
  },
  // FB-42 (N1204-14, provisional): the product engineer (post-award) reads a quote from the award on and
  // edits nothing. What else they do, and whether they are assigned or told of awards, waits on Bailey
  // Schmitt. No data dashboard: the action opens the Pipeline, which lists only the quotes they may read.
  ProductEngineer: {
    role: 'ProductEngineer',
    roleLabel: ROLE_LABELS.ProductEngineer,
    title: 'Awarded quotes',
    description:
      'The quotes customers have awarded, from the moment the award is recorded: what was agreed, the figures and the files.',
    action: { label: 'Find an awarded quote', to: '/quotes', permission: 'quote.read' },
    cards: [
      {
        title: 'What you can see',
        description:
          'Every quote from the moment the customer’s award is recorded, with all its figures, files and offer letters. You do not see a quote before the award.',
      },
      {
        title: 'What you don’t do',
        description: 'You read the quote and may comment on it. You cannot change anything on it.',
      },
    ],
  },
};

/**
 * The role's name on screen (the landing eyebrow, the role tabs, the account menu, the usage report).
 * FB-42 (N1204-13): one map for every screen, the domain's `ROLE_LABELS` ("Pricer" for `Pricing`).
 */
/**
 * FB-42 (N1204-11; provisional): with `finance_reads_costing_workbook` off, Finance does not open the
 * costing model, so its landing stops telling it to build from it (as the payback notice and the Quoting
 * step do). Every other role, and Finance with the setting on or not yet loaded, is unchanged.
 */
export const FINANCE_NO_COSTING_DESCRIPTION =
  'Quotes that need a payback model: read the request on the quote and upload the payback model.';
export const FINANCE_NO_COSTING_WHAT_YOU_DO =
  'On the Quoting tab, step 2 (Payback): read the request and its note, build the payback model on your template, then upload it. QuoteFlow shows a short summary of its headline figures, read from the workbook. A new upload replaces the current version; earlier versions stay in the history.';

export function landingWithSettings(
  landing: LandingDefinition,
  settings: Record<string, unknown> | undefined,
): LandingDefinition {
  if (landing.role !== 'Finance' || settings?.finance_reads_costing_workbook !== false) {
    return landing;
  }
  return {
    ...landing,
    description: FINANCE_NO_COSTING_DESCRIPTION,
    ...(landing.cards && {
      cards: landing.cards.map((card) =>
        card.title === 'What you do'
          ? { ...card, description: FINANCE_NO_COSTING_WHAT_YOU_DO }
          : card,
      ),
    }),
  };
}

export const roleLabel = (role: string): string => domainRoleLabel(role);

/**
 * Which landing a multi-role user sees first: the role with the most time-critical work.
 * A user with several roles can switch with the role tabs on the landing page.
 */
export const LANDING_PRECEDENCE: readonly LandingRole[] = [
  'Approver',
  'EngLead',
  'PricingLead',
  'Pricing',
  'Finance',
  'Engineer',
  'ProductionScheduler',
  'SalesLeader',
  'KAM',
  'Leadership',
  'Admin',
  // FB-35: the hand-off roles come last: their work starts after the award.
  'NpiLead',
  'CsrLead',
  'PostAward',
  'ProductEngineer',
  'Csr',
];

const isLandingRole = (role: string): role is LandingRole => role in LANDINGS;

/** The user's landing roles, in precedence order. */
export function landingRolesFor(roles: readonly string[]): LandingRole[] {
  const held = new Set(roles.filter(isLandingRole));
  return LANDING_PRECEDENCE.filter((r) => held.has(r));
}

/** The landing to show: the requested role if the user holds it, else the primary role. */
export function landingFor(roles: readonly string[], requested?: string): LandingDefinition | null {
  const held = landingRolesFor(roles);
  const role = held.find((r) => r === requested) ?? held[0];
  return role ? LANDINGS[role] : null;
}
