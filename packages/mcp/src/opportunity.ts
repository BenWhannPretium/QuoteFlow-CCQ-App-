import type { IntakeDraftData, SfOpportunityDetail } from '@ccq/contracts';

/**
 * What a draft takes from the picked opportunity without any business rule: the link to it (rule 6), the
 * customer (always the opportunity's Salesforce Account; `existing` until the person says otherwise, as
 * the wizard starts it), the amount as the estimated revenue (unless Salesforce's amount is flagged as a
 * placeholder), and Salesforce's own words kept for display. Pass it to `start_intake_draft` as is.
 *
 * The wizard's fuller pre-fill (which ship-to source to use, product specifications mapped to list codes)
 * runs in the web app with domain rules this package may not import; the opportunity's ship-to and
 * product specifications are returned beside this as source material instead.
 */
export function prefillFromOpportunity(detail: SfOpportunityDetail): IntakeDraftData {
  const o = detail.opportunity;
  const amount = o.amount !== null && !o.dataQuality.includes('amount_suspect') ? o.amount : null;
  const shipToLocations = o.shipToLocations?.trim() ? o.shipToLocations.trim() : null;
  return {
    sfOpportunityId: o.id,
    sfOpportunityName: o.name,
    customer: {
      status: 'existing',
      sfAccountId: detail.account?.id ?? o.accountId ?? null,
      name: detail.account?.name ?? o.accountName ?? null,
    },
    estAnnualRevenue: amount,
    estAnnualRevenueSf: o.amount,
    sfShipToLocations: shipToLocations,
    sfProductSpecs: detail.productSpecs.slice(0, 50),
    sfProductSpecsStatus: detail.productSpecsStatus,
  };
}
