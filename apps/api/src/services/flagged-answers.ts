import type { FlaggedAnswerView } from '@ccq/contracts';
import type { DbOrTx, ValueListKey } from '@ccq/db';
import { getSetting, listQuoteItems, listValueList, type Quote } from '@ccq/db/repos';
import {
  canSeeCommercialFields,
  FLAGGED_ANSWERS_ENABLED_SETTING,
  FLAGGED_ANSWERS_SETTING,
  flaggedAnswersEnabled,
  flaggedAnswersFor,
  parseFlaggedAnswers,
  type Actor,
} from '@ccq/domain';

/**
 * FB-58 (N1210-21, provisional, switched off): the answers on a quote that raise a flag, with each answer's
 * label, for the quote page, Final Review and the offer-letter card. While `flagged_answers_enabled` is off
 * this reads one setting and returns [] (nothing else is queried). Viewing a flag writes nothing; the quote
 * view itself is audited as before.
 */
export async function flaggedAnswersView(
  db: DbOrTx,
  actor: Actor,
  q: Pick<
    Quote,
    | 'id'
    | 'priceBasis'
    | 'freightType'
    | 'requestedPaymentTerms'
    | 'toolingFundingModel'
    | 'returnableDunnage'
    | 'stockHoldRequested'
  >,
): Promise<FlaggedAnswerView[]> {
  if (!flaggedAnswersEnabled(await getSetting(db, FLAGGED_ANSWERS_ENABLED_SETTING))) return [];
  const [rules, items] = await Promise.all([
    getSetting(db, FLAGGED_ANSWERS_SETTING).then(parseFlaggedAnswers),
    listQuoteItems(db, q.id),
  ]);
  const flags = flaggedAnswersFor(
    {
      priceBasis: q.priceBasis,
      freightType: q.freightType,
      requestedPaymentTerms: q.requestedPaymentTerms,
      toolingFundingModel: q.toolingFundingModel,
      returnableDunnage: q.returnableDunnage,
      stockHoldRequested: q.stockHoldRequested,
      items: items.map((i) => ({
        itemNo: i.itemNo,
        packagingType: i.packagingType,
        colorType: i.colorType,
      })),
    },
    { enabled: true, rules, readsCommercialFields: canSeeCommercialFields(actor) },
  );
  if (flags.length === 0) return [];
  const listKeys = [...new Set(flags.map((f) => f.listKey).filter((k): k is string => !!k))];
  const lists = new Map(
    await Promise.all(
      listKeys.map(
        async (k) =>
          [k, await listValueList(db, k as ValueListKey, { activeOnly: false })] as const,
      ),
    ),
  );
  return flags.map((f) => ({
    id: f.id,
    field: f.field,
    fieldLabel: f.fieldLabel,
    answer: f.answer,
    answerLabel:
      f.listKey === null
        ? f.answer === 'true'
          ? 'Yes'
          : 'No'
        : (lists.get(f.listKey)?.find((v) => v.code === f.answer)?.label ?? f.answer),
    itemNo: f.itemNo,
    label: f.label,
    help: f.help,
    severity: f.severity,
    showOn: f.showOn,
  }));
}
