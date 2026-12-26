import { createStoredZip as createSharedStoredZip, type StoredZipSink } from '@/lib/export/storedZip';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';

/** fflate supplies incremental CRCs. Writing the ZIP records here allows ZIP64 and entry rollback. */
export function createStoredZip(sink: StoredZipSink) {
  return createSharedStoredZip(sink, {
    writeFailed: COPY.zipWriteFailed,
    fileNameTooLong: COPY.zipFileNameTooLong,
  });
}
