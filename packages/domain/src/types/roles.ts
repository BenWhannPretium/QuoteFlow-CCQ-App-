/** Entra app roles (architecture §3.1), without the `CCQ.` prefix. */
export const ROLES = [
  'KAM',
  'SalesLeader',
  'EngLead',
  'Engineer',
  // FB-16 (W13-15, D-008 open, provisional): the Production Scheduler (Faron Ipox's job title) works the
  // capacity part of a quote in Engineering alongside the engineer: the capacity rows and the capacity
  // sign-off, on the quotes the engineering lead assigns them. Entra app role CCQ.ProductionScheduler.
  'ProductionScheduler',
  'Pricing',
  // B-26: the pricing lead (Hema's role) triages the pricing queue, like EngLead does engineering.
  'PricingLead',
  // FB-07 (F-083, D-001): Finance builds the ROI from the costing model and uploads it. An input, not an
  // approver: reads quotes and uploads the ROI model, nothing else. Entra app role CCQ.Finance (A-032).
  'Finance',
  'Approver',
  'Leadership',
  'Admin',
  // The NPI project engineer (post-award) (FB-35, N1201-13): reads quotes from the award on (Commit &
  // Hand Off and Closed – Won). The key and the Entra app role CCQ.PostAward keep their old name.
  'PostAward',
  // FB-35 (N1201-13, provisional): the NPI hand-off lead reviews a customer's award and assigns the NPI
  // project engineer (post-award). Reads quotes from the award on; the assignment is FB-36. Entra app
  // role CCQ.NpiLead.
  'NpiLead',
  // FB-35 (N1201-13, provisional): a CSR lead (the customer success managers and the sales associate
  // manager) gets the first pass on an award and assigns the CSR. Reads quotes from the award on; the
  // assignment is FB-36. Entra app role CCQ.CsrLead.
  'CsrLead',
  // FB-35 (N1201-13, provisional): a CSR (customer success rep) sees the quotes from the award on, to
  // pick up the customer after the award. Entra app role CCQ.Csr.
  'Csr',
  // FB-42 (N1204-14, provisional): a product engineer (post-award). Reads quotes from the award on, as
  // PostAward does, and edits nothing. What they do beyond reading, whether the NPI hand-off lead may
  // assign one (`handoff_npi_assignee_roles`) and whether they are told of awards wait on Bailey Schmitt.
  // Entra app role CCQ.ProductEngineer (06-azure-entra-setup.md A4e, an IT action).
  'ProductEngineer',
] as const;

/**
 * FB-35 (N1201-13, provisional): the hand-off roles. Their data scope is the stage: row-level security
 * shows them every quote from the award on (`app_quote_visible`, the FB-35 migration fb35_handoff_roles), whatever their
 * `user_scope`, so `can()` checks their grants against the stage and not against the owner, region or
 * account scope. Not the roles that see every quote (`app_sees_all_quotes`).
 */
export const HANDOFF_ROLES: readonly Role[] = [
  'PostAward',
  'NpiLead',
  'CsrLead',
  'Csr',
  // FB-42 (N1204-14): post-award, read-only.
  'ProductEngineer',
];

/** FB-35: the stages the hand-off roles read: Commit & Hand Off and Closed – Won. Provisional. */
export const HANDOFF_READ_STAGE_KEYS: readonly string[] = ['COMMIT_HANDOFF', 'AWARDED'];

export type Role = (typeof ROLES)[number];

export const isRole = (value: string): value is Role =>
  (ROLES as readonly string[]).includes(value);

/**
 * FB-42 (N1204-13): a role's name on screen, wherever a person reads it (role chips, the account menu,
 * the Admin users page, the usage report, the landing pages, the dev persona switcher). The key and the
 * Entra value stay as they are: `Pricing` is shown as "Pricer" (Bailey Schmitt could not tell whether
 * "Pricing" meant the pricer). Screen text, not a business rule.
 */
export const ROLE_LABELS: Readonly<Record<Role, string>> = {
  KAM: 'Key account manager',
  SalesLeader: 'Sales leader',
  EngLead: 'Engineering lead',
  Engineer: 'Engineer',
  ProductionScheduler: 'Production scheduler',
  Pricing: 'Pricer',
  PricingLead: 'Pricing lead',
  Finance: 'Finance',
  Approver: 'Approver',
  Leadership: 'Leadership',
  Admin: 'Admin',
  PostAward: 'NPI project engineer (post-award)',
  NpiLead: 'NPI hand-off lead',
  CsrLead: 'CSR lead',
  Csr: 'CSR',
  ProductEngineer: 'Product engineer (post-award)',
};

/** The role's name on screen; an unknown key is shown as it is. */
export const roleLabel = (role: string): string => (isRole(role) ? ROLE_LABELS[role] : role);
