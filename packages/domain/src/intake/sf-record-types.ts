import { z } from 'zod';

/**
 * FB-39 (N1203-14; Bailey Schmitt, Danielle Leu; Oleg Yarovinski asked to limit the types): which
 * Salesforce Opportunity record types (`RecordType.Name`, e.g. "New Product Development" vs "Stock") the
 * intake offers when a KAM links a CCQ quote to an opportunity. The setting
 * `salesforce_opportunity_record_types` is seeded `[]`, provisional: an empty list offers every type and
 * changes nothing (the SOQL, the snapshot search and the picker are exactly as before FB-39).
 *
 * With names in the list, the Salesforce sync and the live search also read each opportunity's record
 * type, and both searches offer only those types. A snapshot row whose record type is not known yet (the
 * delta sync re-reads only changed records; a full sync fills every row) is still offered. An
 * opportunity already linked to a quote stays linked whatever its type: only the search filters. Read
 * only toward Salesforce. Pure: no I/O.
 */
export const SF_OPPORTUNITY_RECORD_TYPES_SETTING = 'salesforce_opportunity_record_types';

/** The seed: every type is offered. */
export const SF_OPPORTUNITY_RECORD_TYPES_SEED: readonly string[] = [];

/** What the Admin may store: a list of distinct, non-empty names (trimmed). */
export const sfOpportunityRecordTypesSchema = z
  .array(z.string().trim().min(1, 'A record type name cannot be empty').max(80))
  .max(50)
  .refine((names) => new Set(names.map((n) => n.toLowerCase())).size === names.length, {
    message: 'Each record type name once',
  });

/**
 * The setting as the searches use it: distinct non-empty names. Anything unreadable (missing, not a
 * list) is treated as empty, so a bad value never hides every opportunity.
 */
export function parseSfOpportunityRecordTypes(setting: unknown): string[] {
  if (!Array.isArray(setting)) return [];
  const out: string[] = [];
  for (const v of setting) {
    if (typeof v !== 'string') continue;
    const name = v.trim();
    if (name && !out.some((o) => o.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out;
}
