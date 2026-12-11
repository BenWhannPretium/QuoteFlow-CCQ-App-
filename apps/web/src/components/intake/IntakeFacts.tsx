import type { QuoteIntakeFacts } from '@ccq/contracts';
import { neckSummary } from '@ccq/domain';

import type { KeyValueItem } from '@/components/KeyValueGrid';
import { calendarDate } from '@/lib/time';

import { commercialFactItems } from './CommercialInputs';
import { ConceptBadge } from './ConceptBadge';
import { factLabel, type Lists } from './factLabel';

export { factLabel };

/** FB-02 (F-010): "28 mm / 410 / Tamper Evident". */
export function neckText(lists: Lists, f: QuoteIntakeFacts): string | null {
  return (
    neckSummary({
      diameter: factLabel(lists, 'neck_diameter', f.neckDiameter, f.neckDiameterCustom),
      finish: factLabel(lists, 'neck_finish_type', f.neckFinishType, f.neckFinishTypeCustom),
      feature: factLabel(
        lists,
        'neck_special_feature',
        f.neckSpecialFeature,
        f.neckSpecialFeatureCustom,
      ),
    }) || null
  );
}

/**
 * FB-02: the intake's product facts as label/value rows, for every role that reads the quote
 * (Engineering and Pricing included, T-013). `legacyNeck` is the pre-FB-02 single neck finish.
 */
export function intakeFactItems(
  lists: Lists,
  f: QuoteIntakeFacts,
  legacyNeck?: string | null,
  standardPaymentTerms: readonly string[] = [],
): KeyValueItem[] {
  const items: KeyValueItem[] = [
    // FB-24 (N17-03): a concept quote's assumptions come first, marked Concept.
    ...(f.conceptAssumptions
      ? [
          {
            id: 'concept-assumptions',
            label: 'Concept assumptions',
            value: (
              <span className="whitespace-pre-line" data-testid="fact-concept-assumptions">
                <ConceptBadge className="mr-2" />
                {f.conceptAssumptions}
              </span>
            ),
          },
        ]
      : []),
    {
      id: 'neck',
      label: 'Neck',
      value:
        neckText(lists, f) ?? (legacyNeck ? factLabel(lists, 'neck_finish', legacyNeck) : null),
    },
    {
      id: 'resin-grade',
      label: 'Customer-specified resin',
      // FB-09: the grade is also kept when the resin is "Other" (the customer-specified resin / grade).
      value:
        f.resinCustomerSpecified || f.resinGrade ? (
          <span data-testid="fact-resin-grade">{f.resinGrade ?? 'Yes'}</span>
        ) : (
          'No'
        ),
    },
    {
      id: 'pcr',
      label: 'PCR %',
      value: factLabel(lists, 'pcr_level', f.pcrLevel, f.pcrLevelOther),
    },
    // FB-48 (N1209-01): "No" only when no colour is held (an older quote that keeps one was never asked).
    ...(f.colorAdded || !f.colorType
      ? [
          {
            id: 'color-added',
            label: 'Colour added to the resin',
            value: f.colorAdded ? 'Yes' : 'No',
          },
        ]
      : []),
    {
      id: 'color',
      label: 'Colour',
      value: factLabel(lists, 'color_type', f.colorType, f.colorDescription),
    },
    // FB-48 (N1209-03): the KAM's like item.
    {
      id: 'like-item',
      label: 'Like item (from the KAM)',
      value: f.likeItemRef ? <span data-testid="fact-like-item">{f.likeItemRef}</span> : null,
    },
    {
      id: 'additives',
      label: 'Additives',
      // FB-09: the pick, plus the note (the customer-specified additive when the pick is Other).
      value:
        [
          ...new Set(
            [factLabel(lists, 'additive', f.additive, f.additives), f.additives].filter(Boolean),
          ),
        ].join(' · ') || null,
    },
  ];
  // FB-15 (W13-03): what an "Other" product family or component is.
  if (f.productFamilyOther) {
    items.push({
      id: 'product-family-other',
      label: 'Product family (Other)',
      value: <span data-testid="fact-product-family-other">{f.productFamilyOther}</span>,
    });
  }
  if (f.componentOther) {
    items.push({
      id: 'component-other',
      label: 'Other component',
      value: <span data-testid="fact-component-other">{f.componentOther}</span>,
    });
  }
  if (f.linerSpec) items.push({ id: 'liner', label: 'Liner spec', value: f.linerSpec });
  if (f.labelsPurchasedBy) {
    items.push({
      id: 'labels',
      label: 'Labels purchased by',
      value: factLabel(lists, 'labels_purchased_by', f.labelsPurchasedBy),
    });
  }
  // FB-24 (N17-02): every decoration type picked ("Other" shows its description).
  if (f.decorationTypes.length > 0) {
    items.push({
      id: 'decoration',
      label: 'Decoration',
      value: [
        ...f.decorationTypes.map((code) =>
          factLabel(lists, 'decoration_type', code, f.decorationTypeOther),
        ),
        f.decorationPrintColors != null
          ? `${f.decorationPrintColors} color${f.decorationPrintColors === 1 ? '' : 's'}`
          : null,
      ]
        .filter(Boolean)
        .join(', '),
    });
  }
  const dims = [
    f.heightMm != null ? `H ${f.heightMm} mm` : null,
    f.widthOrDiameterMm != null ? `W/Ø ${f.widthOrDiameterMm} mm` : null,
    f.depthMm != null ? `D ${f.depthMm} mm` : null,
    f.gramWeightG != null ? `${f.gramWeightG} g` : null,
  ].filter(Boolean);
  items.push(
    { id: 'dimensions', label: 'Dimensions', value: dims.join(' · ') || null },
    {
      id: 'mold',
      label: 'Modify an existing mold',
      value: f.modifyExistingMold ? (
        <span data-testid="fact-mold">
          {[f.existingMoldRef, f.moldChangeDescription].filter(Boolean).join(': ') || 'Yes'}
        </span>
      ) : (
        'No'
      ),
    },
    {
      id: 'rfp',
      label: 'Customer RFP / portal',
      value: f.rfpLink ? (
        <a
          href={f.rfpLink}
          target="_blank"
          rel="noopener noreferrer"
          className="text-emphasis break-all underline underline-offset-4"
          data-testid="fact-rfp-link"
        >
          {f.rfpLink}
        </a>
      ) : null,
    },
    {
      id: 'quote-needed-by',
      label: 'Quote needed by',
      value: calendarDate(f.quoteNeededBy) || null,
    },
    {
      id: 'product-needed-by',
      label: 'Product needed by',
      value: calendarDate(f.productNeededBy) || null,
    },
    {
      id: 'variants',
      label: 'Quote variants requested',
      value: f.quoteVariantsNote ? (
        <span className="whitespace-pre-line" data-testid="fact-variants">
          {f.quoteVariantsNote}
        </span>
      ) : null,
    },
    // FB-49 (N1209-05): shown only for a distributor customer (the end user is then required).
    ...(f.customerIsDistributor
      ? [
          {
            id: 'customer-is-distributor',
            label: 'Distributor',
            value: <span data-testid="fact-customer-is-distributor">Yes</span>,
          },
        ]
      : []),
    // FB-34 (N1201-02): who the product is for, and the distributor or filler (optional free text).
    {
      id: 'end-user',
      label: 'End user',
      value: f.endUserName ? <span data-testid="fact-end-user">{f.endUserName}</span> : null,
    },
    // FB-55 (N1210-10): who the offer is addressed to.
    {
      id: 'customer-contact',
      label: 'Customer contact',
      value: f.customerContactName ? (
        <span data-testid="fact-customer-contact">{f.customerContactName}</span>
      ) : null,
    },
    {
      id: 'distributor-or-filler',
      label: 'Distributor or filler',
      value: f.distributorOrFillerName ? (
        <span data-testid="fact-distributor-or-filler">{f.distributorOrFillerName}</span>
      ) : null,
    },
    // FB-34 (N1201-04): only while the check is on and an item has an answer (the server sends none otherwise).
    ...(f.channelConflictChecks.length > 0
      ? [
          {
            id: 'channel-conflict',
            label: 'No channel conflict confirmed',
            value: (
              <span data-testid="fact-channel-conflict">
                {f.channelConflictChecks.length === 1
                  ? f.channelConflictChecks[0]!.confirmed
                    ? 'Yes'
                    : 'No'
                  : f.channelConflictChecks
                      .map((c) => `${c.name}: ${c.confirmed ? 'Yes' : 'No'}`)
                      .join(' · ')}
              </span>
            ),
          },
        ]
      : []),
    // FB-11 (D-032, F-085): payment terms, customer funding, dunnage, delivery and freight, bid reference.
    ...commercialFactItems(lists, f, standardPaymentTerms),
  );
  return items;
}

/**
 * FB-38 (N1203-10): the intake summary's rows a reviewer may flag, by row id (or label, for a row with
 * none), to the wizard's field key (`FLAGGABLE_INTAKE_FIELDS` in the domain). Derived and Salesforce-read
 * rows (customer, opportunity, close date, stage) have no wizard field to fix, so they are not here.
 */
export const INTAKE_FACT_FLAG_KEYS: Readonly<Record<string, string>> = {
  // The summary's own rows.
  'Request class': 'request_class',
  Market: 'market',
  'Product family': 'product_family',
  Resin: 'resin',
  Components: 'components',
  'Annual volume': 'est_annual_volume',
  'Annual revenue': 'est_annual_revenue',
  Drawing: 'drawing_status',
  Packaging: 'packaging_type',
  'ship-to': 'ship_to',
  desc: 'description',
  'Comments for Engineering': 'comments_for_engineering',
  // `intakeFactItems`.
  'concept-assumptions': 'concept_assumptions',
  neck: 'neck',
  'resin-grade': 'resin_grade',
  pcr: 'pcr_level',
  color: 'color_type',
  'color-added': 'color_added',
  'like-item': 'like_item_ref',
  additives: 'additive',
  'product-family-other': 'product_family_other',
  'component-other': 'component_other',
  liner: 'liner_spec',
  labels: 'labels_purchased_by',
  decoration: 'decoration_types',
  dimensions: 'dimensions',
  mold: 'modify_existing_mold',
  rfp: 'rfp_link',
  'quote-needed-by': 'quote_needed_by',
  'product-needed-by': 'product_needed_by',
  variants: 'quote_variants_note',
  'customer-is-distributor': 'customer_is_distributor',
  'end-user': 'end_user_name',
  'distributor-or-filler': 'distributor_or_filler_name',
  'channel-conflict': 'no_channel_conflict_confirmed',
  // `commercialFactItems`.
  'bid-reference': 'bid_reference',
  'requested-payment-terms': 'requested_payment_terms',
  'customer-funding': 'tooling_funding_model',
  'customer-share': 'customer_share_pct',
  dunnage: 'returnable_dunnage',
  'tooling-commitment': 'tooling_commitment',
  'stock-hold': 'stock_hold_requested',
  'price-basis': 'price_basis',
  'freight-type': 'freight_type',
};

/** FB-02 (F-015, T-012): the "Mold modification" chip on queues and headers. */
export function MoldModificationChip({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <span
      data-testid="mold-modification-chip"
      className="rounded-pill bg-secondary text-secondary-foreground inline-flex w-fit items-center px-2 py-0.5 text-xs font-semibold whitespace-nowrap"
    >
      Mold modification
    </span>
  );
}

/**
 * FB-02: what Engineering needs first from intake, above the review: the ship / fill destination
 * (F-017, D-012) and a mold modification (F-015). The product facts (resin, neck, PCR, colour, additives,
 * variants) are in the Engineering review's product-facts header, built by the server (F-023).
 */
export function IntakeFactsHeader({
  facts,
  shipTo,
}: {
  facts: QuoteIntakeFacts;
  shipTo: { city?: string | null | undefined; state?: string | null | undefined } | null;
}) {
  const destination = [shipTo?.city, shipTo?.state].filter(Boolean).join(', ');
  return (
    <section
      aria-label="From intake"
      data-testid="intake-facts-header"
      className="bg-card rounded-card grid gap-2 border p-4 text-sm"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">Ship / fill destination:</span>
        <span className="font-semibold" data-testid="header-destination">
          {destination || '–'}
        </span>
        <MoldModificationChip show={facts.modifyExistingMold} />
        {facts.bidReference && (
          <>
            <span className="text-muted-foreground">Bid / program:</span>
            <span className="font-semibold" data-testid="header-bid-reference">
              {facts.bidReference}
            </span>
          </>
        )}
      </div>
      {facts.modifyExistingMold && (
        <p>
          <span className="text-muted-foreground">Mold change: </span>
          {[facts.existingMoldRef, facts.moldChangeDescription].filter(Boolean).join(': ')}
        </p>
      )}
    </section>
  );
}
