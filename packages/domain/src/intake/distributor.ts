import { z } from 'zod';

/**
 * FB-49 (N1209-05; Lawrence Monroe, agreed by Bailey Schmitt; provisional): before Pretium quotes a
 * distributor it must know the end user, so it does not quote its own direct business, or another
 * distributor's, through a distributor. A standard rule for every distributor: while the customer is a
 * distributor, "End user" is required at submit (`MISSING_FIELD:end_user_name`). Otherwise nothing changes.
 *
 * How QuoteFlow knows a customer is a distributor: the Salesforce account read carries no account type
 * (`ACCOUNT_FIELDS` is id, name and ship-to), so the source is an Admin list of Salesforce account ids,
 * `intake_distributor_account_ids` (seeded empty, provisional, waits on Lawrence Monroe and Bailey Schmitt;
 * later this may come from Salesforce), plus the KAM's own box "The customer is a distributor". An account
 * on the list is a distributor whatever the box says (the KAM cannot untick it). Pure: no I/O.
 */
export const INTAKE_DISTRIBUTOR_ACCOUNT_IDS_SETTING = 'intake_distributor_account_ids';

/** The seed: no account is listed, so only the KAM's box marks a distributor. */
export const INTAKE_DISTRIBUTOR_ACCOUNT_IDS_SEED: readonly string[] = [];

/** A Salesforce record id: 15 (case-sensitive) or 18 (case-safe) letters and digits. */
const SF_ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;

/** The 15-character form two ids are compared on (an 18-character id is the 15 plus a checksum). */
const id15 = (id: string) => id.trim().slice(0, 15);

/** What the Admin may store: distinct Salesforce account ids (trimmed). */
export const intakeDistributorAccountIdsSchema = z
  .array(z.string().trim().regex(SF_ID, 'A Salesforce account id has 15 or 18 letters and digits'))
  .max(1000)
  .refine((ids) => new Set(ids.map(id15)).size === ids.length, {
    message: 'Each account id once',
  });

/**
 * The setting as the rule uses it: the well-formed ids in their 15-character form. Anything unreadable
 * (missing, not a list, a malformed entry) is skipped, so a bad value never marks every customer.
 */
export function parseIntakeDistributorAccountIds(setting: unknown): string[] {
  if (!Array.isArray(setting)) return [];
  const out: string[] = [];
  for (const v of setting) {
    if (typeof v !== 'string' || !SF_ID.test(v.trim())) continue;
    const id = id15(v);
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

/** True when the Salesforce account is on the distributor list (15 or 18 characters, either side). */
export function isListedDistributor(sfAccountId: unknown, listedIds: readonly string[]): boolean {
  if (typeof sfAccountId !== 'string' || !SF_ID.test(sfAccountId.trim())) return false;
  const id = id15(sfAccountId);
  return listedIds.some((listed) => id15(listed) === id);
}

/** The intake values the rule reads (snake case, as `intakeValues` gives them). */
interface DistributorValues {
  customer_is_distributor?: unknown;
  customer?: unknown;
  end_user_name?: unknown;
}

const accountIdOf = (values: DistributorValues): unknown =>
  values.customer && typeof values.customer === 'object'
    ? (values.customer as { sf_account_id?: unknown }).sf_account_id
    : undefined;

/** The customer is a distributor: the KAM ticked the box, or the account is on the list. */
export function customerIsDistributor(
  values: DistributorValues,
  config: { distributorAccountIds: readonly string[] },
): boolean {
  return (
    values.customer_is_distributor === true ||
    isListedDistributor(accountIdOf(values), config.distributorAccountIds)
  );
}

/** The account is on the list, so the box is ticked and the KAM cannot untick it. */
export function distributorForcedByList(
  values: DistributorValues,
  config: { distributorAccountIds: readonly string[] },
): boolean {
  return isListedDistributor(accountIdOf(values), config.distributorAccountIds);
}

/** While the customer is a distributor the end user is required (blank or spaces only blocks). */
export function distributorIssues(
  values: DistributorValues,
  config: { distributorAccountIds: readonly string[] },
): { code: 'MISSING_FIELD'; field: 'end_user_name'; message: string }[] {
  if (!customerIsDistributor(values, config)) return [];
  const endUser = values.end_user_name;
  if (typeof endUser === 'string' && endUser.trim() !== '') return [];
  return [
    {
      code: 'MISSING_FIELD',
      field: 'end_user_name',
      message:
        'The customer is a distributor: give the end user, so we do not quote our own direct business through a distributor',
    },
  ];
}
