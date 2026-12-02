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
] as const;

/**
 * FB-35 (N1201-13, provisional): the hand-off roles. Their data scope is the stage: row-level security
 * shows them every quote from the award on (`app_quote_visible`, the FB-35 migration fb35_handoff_roles), whatever their
 * `user_scope`, so `can()` checks their grants against the stage and not against the owner, region or
 * account scope. Not the roles that see every quote (`app_sees_all_quotes`).
 */
export const HANDOFF_ROLES: readonly Role[] = ['PostAward', 'NpiLead', 'CsrLead', 'Csr'];

/** FB-35: the stages the hand-off roles read: Commit & Hand Off and Closed – Won. Provisional. */
export const HANDOFF_READ_STAGE_KEYS: readonly string[] = ['COMMIT_HANDOFF', 'AWARDED'];

export type Role = (typeof ROLES)[number];

export const isRole = (value: string): value is Role =>
  (ROLES as readonly string[]).includes(value);
