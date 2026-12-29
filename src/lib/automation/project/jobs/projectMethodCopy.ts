import { byteSizeText } from '@/lib/shell/byteFormat';
import { STALE_PROJECT_LOOK_MESSAGE, STALE_PROJECT_RUN_MESSAGE } from './projectMethodStaleResult';

const STORAGE_LIMIT_LEAD = 'Not enough room for prepared results on this device.';

/** The app's own prepared-results limit was reached; the photo and its original are fine. */
function storageLimit(heldByOtherJobs: number): string {
  if (!(heldByOtherJobs > 0)) return STORAGE_LIMIT_LEAD;
  return `${STORAGE_LIMIT_LEAD} Results from other runs are using ${byteSizeText(heldByOtherJobs)}.`;
}

/** The recorded reason carries a size, so rows are recognised by its fixed opening sentence. */
export function isProjectMethodStorageLimitReason(reason: string | null | undefined): boolean {
  return typeof reason === 'string' && reason.startsWith(STORAGE_LIMIT_LEAD);
}

/**
 * Skip reasons are stored with run rows and matched by equality, so rows saved before the reasons were reworded keep
 * the earlier sentences. Match through the helpers below, never against `PROJECT_METHOD_COPY` alone.
 */
export const PROJECT_METHOD_LEGACY_REASONS = Object.freeze({
  staleSource: 'The source photo changed. Run the method again on this photo.',
  storageRefused: 'The candidate could not be safely stored. This photo needs a check.',
});

export const PROJECT_METHOD_COPY = Object.freeze({
  staleSource: 'This photo changed after the run started. Its result was not saved. Run the look again on it.',
  originalTooLarge: 'This original photo is too large to save an editable result on this device.',
  unavailableSource: 'This photo could not be read on the device.',
  fullSizeCheckFailed: 'The full-size result needs a check. This photo is unchanged.',
  failedChecks: 'This photo needs a check before it can continue.',
  markCheckFailed: 'Logos could not be checked for this run.',
  storageRefused: 'The result for this photo could not be saved. This photo is unchanged. Run the look again on it.',
  storageLimit,
  uncertainStorage: 'Candidate storage was interrupted. Review its receipts before continuing.',
  reportName: 'Project Method Results',
  keep: 'Keep Method Result',
  unlock: 'Unlock the photo and clear its selection first.',
  invalidResources: 'The saved candidate cannot be opened safely.',
  retiredResources: 'This edit is no longer available in History.',
  pixelsUnverified: 'The photo pixels could not be verified.',
  shadowUnverified: 'The contact shadow could not be verified.',
  background: 'Background', subject: 'Subject', shadow: 'Contact shadow', logo: 'Logo',
  cloudBackup: 'This result can’t be kept until Cloud backup is confirmed off for this project. This photo is unchanged. Turn off Cloud backup for this project, then keep the result again.',
  keepRefused: 'Keep could not finish. Check the photo before continuing.',
  captureRefused: 'The editable result could not be saved safely.',
  publicationStorage: 'This result could not be kept. This photo is unchanged. Keep the result again.',
  changedDuringKeep: 'The photo changed before Keep finished.',
  uncertainPublication: 'Keep was interrupted. Check the saved result before continuing.',
  checkpointRefused: 'This run stopped because it could not save its progress. Photos not yet kept are unchanged. Run the look again.',
  leaseUnavailable: 'This run can no longer continue in this tab. Photos not yet kept are unchanged. Open the project in one tab only, then check the run there.',
  ledgerCheck: 'Check the saved run results before continuing.',
  summaryUnavailable: 'The run progress could not be read safely.',
  invalidJob: 'This saved method run cannot be opened safely.',
  staleProof: 'The sample proof no longer matches this method version.',
  staleLook: STALE_PROJECT_LOOK_MESSAGE,
  staleRun: STALE_PROJECT_RUN_MESSAGE,
  snapshotRequired: 'Save this photo to the project before running a method.',
  notLocal: 'This method cannot run on the device.',
  invalidSelection: 'The selected photos could not be added to this run.',
  noReadablePhotos: 'None of the selected photos could be read on this device.',
  prepareLabel: 'Prepare Method Results', recordLabel: 'Record Results',
  cancelled: 'Canceled at a method target boundary.',
  redoPending: 'This photo is open with steps you can redo. Redo or make an edit there before Keep, so those steps are not lost.',
  versionSlotsFull: 'This photo has no room for another saved version. Manage its versions before Keep.',
});

/** The photo changed after the run recorded it; also true for rows saved with the earlier sentence. */
export function isProjectMethodStaleSourceReason(reason: string | null | undefined): boolean {
  return reason === PROJECT_METHOD_COPY.staleSource || reason === PROJECT_METHOD_LEGACY_REASONS.staleSource;
}

/** The prepared result could not be saved; also true for rows saved with the earlier sentence. */
export function isProjectMethodStorageRefusedReason(reason: string | null | undefined): boolean {
  return reason === PROJECT_METHOD_COPY.storageRefused || reason === PROJECT_METHOD_LEGACY_REASONS.storageRefused;
}
