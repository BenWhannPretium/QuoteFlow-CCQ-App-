import type { DbOrTx } from '@ccq/db';
import { getSetting } from '@ccq/db/repos';
import {
  FINANCE_READS_COSTING_WORKBOOK_SETTING,
  parseFinanceReadsCostingWorkbook,
  type AttachmentReadSettings,
} from '@ccq/domain';

/**
 * FB-42 (N1204-11): what decides which file kinds a reader may open (the domain's
 * `canReadAttachmentKind`): the app setting `finance_reads_costing_workbook` (seeded on, provisional).
 * Used by the attachment routes, the Quoting steps, Final Review and the payback request's words.
 */
export async function loadAttachmentReadSettings(db: DbOrTx): Promise<AttachmentReadSettings> {
  return {
    financeReadsCostingWorkbook: parseFinanceReadsCostingWorkbook(
      await getSetting(db, FINANCE_READS_COSTING_WORKBOOK_SETTING),
    ),
  };
}
