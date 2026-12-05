import { STALE_PROJECT_LOOK_MESSAGE, STALE_PROJECT_RUN_MESSAGE } from './projectMethodStaleResult';

const STORAGE_LIMIT_LEAD = 'Not enough room for prepared results on this device.';

/** The app's own prepared-results limit was reached; the photo and its original are fine. */
function storageLimit(heldByOtherJobs: number): string {
  if (!(heldByOtherJobs > 0)) return STORAGE_LIMIT_LEAD;
  const gigabytes = heldByOtherJobs / 1024 ** 3;
  const size = gigabytes >= 0.1 ? `${gigabytes.toFixed(1)} GB` : `${Math.max(1, Math.round(heldByOtherJobs / 1024 ** 2))} MB`;
  return `${STORAGE_LIMIT_LEAD} Results from other runs are using ${size}.`;
}

/** The recorded reason carries a size, so rows are recognised by its fixed opening sentence. */
export function isProjectMethodStorageLimitReason(reason: string | null | undefined): boolean {
  return typeof reason === 'string' && reason.startsWith(STORAGE_LIMIT_LEAD);
}

export const PROJECT_METHOD_COPY = Object.freeze({
  staleSource: 'The source photo changed. Run the method again on this photo.',
  unavailableSource: 'This photo could not be read on the device.',
  fullSizeCheckFailed: 'The full-size result needs a check. This photo is unchanged.',
  failedChecks: 'This photo needs a check before it can continue.',
  markCheckFailed: 'Logos could not be checked for this run.',
  storageRefused: 'The candidate could not be safely stored. This photo needs a check.',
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
  cloudBackup: 'Local method Keep is unavailable while Cloud backup is enabled.',
  keepRefused: 'Keep could not finish. Check the photo before continuing.',
  captureRefused: 'The editable result could not be saved safely.',
  publicationStorage: 'The Keep receipt could not be stored safely.',
  changedDuringKeep: 'The photo changed before Keep finished.',
  uncertainPublication: 'Keep was interrupted. Check the saved result before continuing.',
  checkpointRefused: 'The job could not save its progress.',
  leaseUnavailable: 'The job can no longer continue in this tab.',
  ledgerCheck: 'Check the saved job results before continuing.',
  summaryUnavailable: 'The job progress could not be read safely.',
  invalidJob: 'This saved method job cannot be opened safely.',
  staleProof: 'The sample proof no longer matches this method version.',
  staleLook: STALE_PROJECT_LOOK_MESSAGE,
  staleRun: STALE_PROJECT_RUN_MESSAGE,
  snapshotRequired: 'Save this photo to the project before running a method.',
  notLocal: 'This method cannot run on the device.',
  invalidSelection: 'The selected photos could not be added to this job.',
  noReadablePhotos: 'None of the selected photos could be read on this device.',
  prepareLabel: 'Prepare Method Results', recordLabel: 'Record Results',
  cancelled: 'Cancelled at a method target boundary.',
  redoPending: 'This photo is open with steps you can redo. Redo or make an edit there before Keep, so those steps are not lost.',
  versionSlotsFull: 'This photo has no room for another saved version. Manage its versions before Keep.',
});
