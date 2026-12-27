/**
 * Plain words for the reasons a run stores when it fails, pauses or skips a photo.
 *
 * Contract: display only. The stored text is never rewritten, matched text is exact (a `*` stands for the one part the
 * writer fills in), and text no row names becomes a neutral sentence that keeps the original in `stored`, for Details.
 * `storedRunReason.contract.test.ts` reads the writers and fails when they can store a sentence no row names.
 *
 * Pointer: a sentence about sending or cost belongs in `AS_STORED`, which shows it word for word. A canceled run's plain
 * words never say photos were left unchanged: a cancel proves only that the run stopped.
 */

import { APP_SHORT_NAME } from '@/lib/brand';
import { LAYERS_LEFT_OUT_MESSAGE, TOO_LARGE_MESSAGE } from '@/lib/project/layersLeftOut';
import { exactTimeText } from '@/lib/shell/timeFormat';

/**
 * What the text was stored against: one skipped photo, a photo the ledger holds as uncertain, the whole run (or one
 * step of it), or a note in its history. The coordinator stores any throw after `beginItem` as uncertain, with the same
 * texts a skip can carry, because the text proves nothing there; so `uncertain-photo` never says "not changed".
 */
export type StoredRunReasonSubject = 'photo' | 'uncertain-photo' | 'run' | 'note';

export interface StoredRunReason {
  /** False when no row names this text, so `text` is the neutral sentence. */
  readonly known: boolean;
  readonly text: string;
  readonly stored: string;
}

/** Only what the code proves; see the comment on each group that claims `unchanged`. */
type PhotoClaim = 'unchanged' | 'unsure';
type RunClaim = 'none-this-time' | 'some-may-be-done';
type NextStep = 'run-again' | 'open-project' | null;

interface PlainReason {
  readonly stored: readonly string[];
  /** `*` takes the filled-in parts of the stored text, in order. */
  readonly says: string;
  readonly photo?: PhotoClaim;
  readonly run?: RunClaim;
  readonly next: NextStep;
}

const PHOTO_CLAIM: Record<PhotoClaim, string> = {
  unchanged: 'This photo was not changed.',
  unsure: 'This photo may or may not be finished.',
};
const RUN_CLAIM: Record<RunClaim, string> = {
  'none-this-time': 'No photos were changed this time.',
  'some-may-be-done': 'Some photos may already be done.',
};
const NEXT_STEP: Record<Exclude<NextStep, null>, string> = {
  'run-again': 'Run it again.',
  'open-project': 'Open the project to check.',
};

const UNKNOWN: Record<StoredRunReasonSubject, string> = {
  photo: 'Something stopped this photo. It may or may not be finished. Open the project to check.',
  'uncertain-photo': 'Something stopped this photo. It may or may not be finished. Open the project to check.',
  run: 'Something stopped this run. Some photos may already be done. Open the project to check.',
  note: 'Something was noted about this run.',
};

/** Shown word for word: sentences already written for the person. */
export const AS_STORED: readonly string[] = [
  // Already plain: looks.
  'This photo changed after the run started. Its result was not saved. Run the look again on it.',
  'The source photo changed. Run the method again on this photo.',
  'This photo could not be read on the device.',
  'This photo needs a check before it can continue.',
  'Logos could not be checked for this run.',
  'The result for this photo could not be saved. This photo is unchanged. Run the look again on it.',
  'Not enough room for prepared results on this device.',
  'Not enough room for prepared results on this device. Results from other runs are using *.',
  'This run stopped because it could not save its progress. Photos not yet kept are unchanged. Run the look again.',
  'This run can no longer continue in this tab. Photos not yet kept are unchanged. Open the project in one tab only, then check the run there.',
  'This look was made with an earlier version of the editor. Try it on samples again to keep using it.',
  'This run was made with an earlier version of the editor. Run the look again.',
  'The selected photos could not be added to this run.',
  'None of the selected photos could be read on this device.',
  'Prepared result removed to free space. Run the look again to prepare this photo.',
  // Already plain: steps, saving and storage.
  LAYERS_LEFT_OUT_MESSAGE,
  TOO_LARGE_MESSAGE,
  'The selected layer in this photo is locked or can’t take these steps.',
  'This photo already has one of these changes, so it was left alone.',
  'These steps changed nothing in this photo, so it was left alone.',
  'Content-Aware Fill, Match Color To Below and Extract Palette need a choice made on each photo, so steps with them can’t run on many photos. Choose other steps.',
  // Both spellings: runs stored before the respelling keep theirs.
  'Needs a check: no confident subject cutout was found. No catalog exports were made for this photo.',
  'Needs a check: no confident subject cutout was found. No catalogue exports were made for this photo.',
  'Needs a check: a product was found, but its edge isn’t clear enough to cut out. No catalog exports were made for this photo.',
  'Needs a check: more than one product was found. Select the intended product before making catalog exports.',
  'Needs a check: more than one product was found. Select the intended product before making catalogue exports.',
  'Needs a check: this photo includes a person. Review the intended product before making catalog exports.',
  'Needs a check: this photo includes a person. Review the intended product before making catalogue exports.',
  'Needs a check: subject isolation requires one unlocked, full-frame pixel layer without an existing mask.',
  'Needs a check: the local subject cutout is unavailable. No catalog exports were made for this photo.',
  'Needs a check: the local subject cutout is unavailable. No catalogue exports were made for this photo.',
  'Needs a check: subject cutout is unavailable on this device.',
  'This photo changed in another tab.',
  'This photo changed in the project since you opened it.',
  'This photo has no free version slots. Existing versions were kept.',
  'This photo already has five saved versions, so it was skipped. Delete one to include it next time.',
  'This photo is no longer in the project.',
  'Storage is full, so *. Your photo is unchanged. *.',
  '* is *. This device supports up to * px per side. The original is unchanged. Try a smaller copy.',
  'Continued after the tab closed.',
];

/** Internal words, and what they mean for the person. First match wins, so exact text sits above text with a `*`. */
export const IN_PLAIN_WORDS: readonly PlainReason[] = [
  // ── Canceled ──────────────────────────────────────────────────────────────
  // Above "The automation job could not *.", which the first row would also match.
  { stored: ['The automation job could not cancel the batch.', 'The automation job could not cancel the uncertain batch.'],
    says: 'Canceling this run could not be saved on this device.', photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },
  // Both spellings: runs stored before the respelling keep theirs. The method boundary sentence is also stored when a
  // cancel beats a failure or a pause, so this row never says the run was nearly finished.
  { stored: ['The automation job was canceled.', 'The automation job was cancelled.', 'Canceled by *.', 'Cancelled by *.',
    'Canceled before the next target.', 'Cancelled before the next target.', 'Canceled at a confirmed target boundary.',
    'Cancelled at a confirmed target boundary.', 'Canceled at a completed target boundary.',
    'Cancelled at a completed target boundary.', 'Canceled at a completed target boundary while the worker lease expired.',
    'Cancelled at a completed target boundary while the worker lease expired.', 'Canceled at a method target boundary.',
    'Cancelled at a method target boundary.', 'Canceled before automation completion was committed.',
    'Cancelled before automation completion was committed.'],
    says: 'This run was canceled.', photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['Canceled at the final target boundary.', 'Cancelled at the final target boundary.'],
    says: 'This run was canceled just before it was recorded as finished.', photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['Canceled while the worker lease expired; any running effects are not confirmed.',
    'Cancelled while the worker lease expired; any running effects are not confirmed.'],
    says: 'This run was canceled, but the step it was on could not be confirmed.', photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['Canceled after lease expiry, but the checkpoint ledger is corrupt; counts are unavailable.',
    'Cancelled after lease expiry, but the checkpoint ledger is corrupt; counts are unavailable.'],
    says: 'This run was canceled, but the record of which photos are done could not be read.',
    photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['Cancellation was requested while target completion remained uncertain.'],
    says: 'The run was canceled while it was working on a photo.', photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['* was canceled before it committed.', '* was cancelled before it committed.'],
    says: '* was canceled before it finished.', photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['The project batch cancellation ledger contains corrupt targets.', 'The project batch cancellation report could not be built.',
    'The corrupt project batch cancellation report could not be built.', 'The project batch cancellation ledger is unavailable.',
    'The project batch cancellation time is invalid.',
    'The project batch cancellation ledger target count does not match the approved plan.',
    'The project batch cancellation ledger does not match the approved target order.',
    'The project batch cancellation ledger still has an active target.',
    'The project batch cancellation totals do not match the durable target ledger.',
    'The project batch cancellation ledger terminal prefix is not contiguous.',
    'The project batch cancellation report cannot be retained.'],
    says: 'The report on canceling this run could not be made.', photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },

  // ── Pauses ────────────────────────────────────────────────────────────────
  { stored: ['Paused by request.'], says: 'This run was paused when asked.', next: null },
  { stored: ['Paused while a step was running.', 'The automation job was paused.'],
    says: 'This run was paused partway through.', run: 'some-may-be-done', next: null },

  // ── The run stopped, and how far it got is not known ──────────────────────
  { stored: ['Automation job failed.', 'The approved canary source is unavailable.',
    'The automation job step could not advance.'],
    says: 'Something went wrong and the run stopped.', photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['The automation job lease was lost.', 'Claimed automation job is missing its active lease.',
    'The automation job lease could not be renewed.', 'Lease duration must be positive.',
    'Worker event rejected because its lease or fencing token is no longer current.'],
    says: 'This tab lost its hold on the run, so the run stopped.', photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['Lease expired; running work may have produced an external side effect.', 'Lease expired; target completion is uncertain.'],
    says: 'The run went quiet and was stopped. The tab may have closed or the computer may have slept.',
    photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['Running step completion is uncertain.'],
    says: 'The run stopped partway through a step.', photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['The batch checkpoint ledger is unavailable.', 'The batch checkpoint ledger contains corrupt targets.',
    'The batch checkpoint ledger target count does not match the approved plan.',
    'The batch checkpoint ledger does not match the approved target order.',
    'The batch checkpoint ledger has more than one active target.',
    'The batch checkpoint ledger has more than one uncertain target.',
    'The batch checkpoint totals do not match the confirmed target ledger.',
    'The batch checkpoint active target does not match the target ledger.',
    'The batch checkpoint ledger is not safely resumable.',
    'The batch checkpoint uncertainty does not match the target ledger.',
    'The batch checkpoint ledger terminal prefix is not contiguous.',
    'The batch checkpoint ledger has a target without a confirmed terminal result.',
    'Check the saved run results before continuing.', 'The run progress could not be read safely.',
    'The staged candidate storage total is invalid.', 'Could not read staged candidate storage.'],
    says: 'The saved record of which photos are done could not be trusted, so the run stopped.',
    photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['The automation job could not *.', 'Automation jobs database request failed.', '* exceeds its *-byte limit.',
    'Refusing to persist an invalid automation job record.', 'Refusing to persist an oversized automation job plan.',
    'Refusing to persist an automation job over its record limits.', 'Automation job artifact metadata exceeds 32 KiB.',
    'IndexedDB is unavailable; automation jobs cannot be persisted.', 'Failed to open automation jobs database.',
    'Automation jobs database upgrade blocked by another open connection.', 'Timed out opening automation jobs database.',
    'Automation jobs transaction aborted.', 'Automation jobs transaction failed.',
    'Automation job artifact is invalid or contains forbidden content.', 'Item export count must be non-negative.',
    'Automation job critic receipt is invalid.', 'Automation job library version receipt is invalid.',
    'A rollout target settles as succeeded only with a committed Library version.',
    'Automation job saved project result is invalid.', 'Adaptive resolved decision is invalid.',
    'Adaptive verification receipt is invalid.',
    'Automation job export artifact is invalid or contains forbidden content.',
    'Worker event type requires the worker event API.', 'Cannot append an event to a missing automation job.',
    'Cannot append an event to a corrupt automation job.', 'Automation job already has the maximum * events.',
    'Automation job event is invalid.', 'Automation job event exceeds * bytes.',
    'The automation job report could not be recorded.',
    'The mandatory project batch report exceeds its bounded summary limit.',
    'Candidate storage was interrupted. Review its receipts before continuing.'],
    says: 'The run could not save its progress on this device.', photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['Project batch export source is not in the durable job plan.', 'The automation job export metadata could not be recorded.'],
    says: 'The run could not record a file it exported.', photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['Project batch result attribution was lost.', 'Project batch source attribution was lost.',
    'This rollout target ended without a Library commit receipt.',
    'The Library commit receipt does not match this target’s prepared version.'],
    says: 'The run could not confirm which result belongs to this photo.', photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['The photo or project changed. Review it and try again.', 'Treatment mutation changed the active document.'],
    says: 'The photo or project changed while the run was working.', photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['Recovery review is required before starting a new interactive run.'],
    says: 'An earlier run needs a look before a new one can start.', next: 'open-project' },

  // ── The run stopped before it reached a photo ─────────────────────────────
  // `unchanged`/`none-this-time`: prepareProjectBatchExecution and projectBatchRetentionPreimage throw these before the
  // coordinator opens a photo. An earlier try may have finished some, so the run claims only this one.
  { stored: ['This automation job has an invalid project-batch plan.'],
    says: 'The saved steps for this run could not be read.', photo: 'unchanged', run: 'none-this-time', next: null },
  { stored: ['This project was deleted before automation could begin.'],
    says: 'The project was deleted before the run could start.', photo: 'unchanged', run: 'none-this-time', next: null },
  { stored: ['This project changed after the automation run was queued.',
    'The selected project documents changed or are out of order after the automation run was queued.'],
    says: 'The project changed while this run was waiting.', photo: 'unchanged', run: 'none-this-time', next: 'run-again' },
  { stored: ['A saved recipe result changed. Review the project before continuing.', 'This project changed after the recipe saved its results.'],
    says: 'The project changed after this run saved some results.', photo: 'unsure', run: 'none-this-time', next: 'open-project' },
  // Not proven for the run: these can also surface once photos are under way.
  { stored: ['This look rollout job has an invalid durable plan.', 'This coordinator only runs project-batch jobs.',
    'This saved method run cannot be opened safely.', 'Resolved automation recipe is invalid: *',
    'Approved AI treatment recipe is invalid: *', 'Adaptive Batch Treatment requires a valid reviewed local goal envelope.',
    'The reviewed Adaptive Goal Envelope changed. Review it again before queueing.', 'Invalid adaptive goal envelope.',
    'The method worker has no job.', 'The method worker target is invalid.', 'The method pool has no active job.'],
    says: 'The saved steps for this run could not be used.', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['Look preset “*” is unavailable. Review the automation recipe before queueing it.',
    'Captured look preset “*” is missing from this automation run.'],
    says: 'The look “*” is missing from this run.', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['The sample proof no longer matches this method version.'],
    says: 'The samples for this look no longer match it. Try the look on samples again.', run: 'some-may-be-done', next: null },
  { stored: ['This method cannot run on the device.', 'Local method execution is unavailable.'],
    says: 'This look can’t run on this device.', run: 'some-may-be-done', next: null },
  { stored: ['Save this photo to the project before running a method.'],
    says: 'Save this photo to the project before running a look on it.', run: 'some-may-be-done', next: null },
  { stored: ['The method run has stopped.'],
    says: 'The run was stopped.', run: 'some-may-be-done', next: 'open-project' },

  // ── One photo could not be opened ─────────────────────────────────────────
  // `unchanged`: materializeProjectDocuments fails before any step runs; nothing has opened the photo to change it.
  { stored: ['Project source was unavailable.', 'This project document is no longer available for the durable batch target.',
    'The transient document was unavailable.'],
    says: 'This photo could not be opened.', photo: 'unchanged', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['Could not open "*".', 'Could not reconstruct the saved snapshot for "*".'],
    says: '“*” could not be opened.', photo: 'unchanged', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['Read permission was denied for "*".'],
    says: `${APP_SHORT_NAME} does not have permission to read “*”.`, photo: 'unchanged', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['The original file changed after this automation was reviewed and was skipped.'],
    says: 'The original file changed after you checked this run.',
    photo: 'unchanged', run: 'some-may-be-done', next: 'run-again' },
  { stored: ['This project has no documents to run a batch over.', 'Choose batch source images before running a batch.'],
    says: 'There were no photos to run on.', photo: 'unchanged', run: 'none-this-time', next: null },

  // ── A step failed on one photo ────────────────────────────────────────────
  // `unchanged`: recipe/runtime.ts runs every step on an isolated copy and calls retainResult only after the last one,
  // so a step that throws leaves the project's photo as it was. executeAdaptiveProjectBatchTarget discards its copy too.
  { stored: ['Canvas actions are not ready.', 'Photo action is not ready: *', 'Automation batch lifecycle is not ready.',
    'Automation transient mutation authority is unavailable.', 'Automation runtime session is no longer active.',
    'Automation runtime sessions must be created by withAutomationRuntimeSession.',
    'The editor is not ready to run this automation job.', 'Open or create a document before running export steps.',
    'Open or create a document before running an automation recipe.',
    'Open or create a document before replaying a minted agent-run step.'],
    says: 'The editor was not ready.', photo: 'unchanged', run: 'some-may-be-done', next: 'run-again' },
  { stored: ['The canvas size couldn’t be changed, so the recipe stopped.'],
    says: 'The photo’s canvas size could not be changed.', photo: 'unchanged', run: 'some-may-be-done', next: 'run-again' },
  { stored: ['Adaptive Batch Treatment is unavailable in this local editor.', 'Saving recipe results to the project is unavailable.',
    'This automation runtime cannot apply the captured look preset definition.', 'Unsupported photo action: *'],
    says: 'This version of the editor can’t do one of the steps.', photo: 'unchanged', run: 'some-may-be-done', next: null },
  { stored: ['Adaptive Batch Treatment is missing its reviewed envelope fingerprint.',
    'Adaptive Batch Treatment requires a reviewed export-only recipe so its local change has a durable output.',
    'Recorded look snapshot no longer matches its semantic digest.',
    'Minted agent-run steps require the * mint provenance tag to replay.',
    '* was refused: the minted step no longer matches the closed reviewed-edit grammar.'],
    says: 'The saved steps no longer match what was checked.', photo: 'unchanged', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['Adaptive Batch Treatment could not measure the active local layer.', 'Missing or invalid local measurement “*”.',
    'Adaptive postcondition “*” has no local observation.'],
    says: 'This photo could not be measured.', photo: 'unchanged', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['Adaptive Batch Treatment local mutation was rejected.', 'Adaptive Batch Treatment postcondition receipt is unavailable.',
    'Adaptive Batch Treatment after-state does not match the resolved opacity.',
    'Adaptive Batch Treatment after-state does not match the resolved visibility.',
    'Adaptive Batch Treatment postcondition failed.', 'Adaptive Batch Treatment produced no durable output.',
    '* failed to commit (*).'],
    says: 'A step did not give the expected result.', photo: 'unchanged', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['* was refused: the target layer is locked, missing, or incompatible.'],
    says: 'A step needs a layer that is locked, missing or of another kind in this photo.',
    photo: 'unchanged', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['* was refused: the document changed before the reviewed values could replay.'],
    says: 'The photo changed before a step could run.', photo: 'unchanged', run: 'some-may-be-done', next: 'run-again' },
  { stored: ['* did not change the editor.', '* did not change the editor before export.',
    'Automation did not produce a changed document revision before export.',
    'This rollout target produced no changed document revision, so no Library version was installed.'],
    says: 'A step made no difference to this photo.', photo: 'unchanged', run: 'some-may-be-done', next: null },

  // ── A look run over saved photos skipped one ──────────────────────────────
  // `unchanged`: executeProjectLookRolloutTargetV1 answers `skipped` only when nothing was installed, the
  // coordinator's own skips happen before the photo is opened, runtime.ts throws these before its commit, and a commit
  // refusal changes nothing (projectLookCommitSentenceV1).
  { stored: ['This look rollout could not be recorded as a durable local run.'],
    says: 'This run could not be saved on this device.', photo: 'unchanged', run: 'some-may-be-done', next: 'run-again' },
  { stored: ['This project changed after the rollout was queued, so this photo was not run.',
    'This photo changed after the rollout was queued, so it was skipped.'],
    says: 'The project changed while this run was waiting, so this photo was skipped.',
    photo: 'unchanged', run: 'some-may-be-done', next: 'run-again' },
  { stored: ['This photo changed while the rollout was working on it, so its result was not installed.'],
    says: 'This photo changed while the run was working on it.',
    photo: 'unchanged', run: 'some-may-be-done', next: 'run-again' },
  { stored: ['This rollout permission ended before this photo ran.',
    'This series approval ended or its reviewed evidence changed.'],
    says: 'The approval for this run ended before this photo’s turn.', photo: 'unchanged', run: 'some-may-be-done', next: 'run-again' },
  { stored: ['This photo is not a saved Library snapshot, so it was skipped.', 'This local editor cannot open a Library snapshot for exact editing.',
    'This rollout target could not be captured as an editable Library snapshot.'],
    says: 'This photo has no editable copy saved in the project.',
    photo: 'unchanged', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['This photo already has the maximum number of saved versions, so it was skipped.'],
    says: 'This photo has no room for another saved version, so it was skipped. Delete one to include it next time.',
    photo: 'unchanged', run: 'some-may-be-done', next: null },
  { stored: ['There is not enough local storage for an editable version of this photo, so it was skipped.'],
    says: 'There is not enough space on this device for another version of this photo, so it was skipped.',
    photo: 'unchanged', run: 'some-may-be-done', next: null },
  { stored: ['A Library version could not be saved for this photo, so it was skipped.'],
    says: 'A new version of this photo could not be saved, so it was skipped.',
    photo: 'unchanged', run: 'some-may-be-done', next: 'run-again' },
  { stored: ['The saved version this photo was going to fall back to is gone, so its result was not installed.',
    'This photo’s result could not be installed as its Library head.', 'This rollout target does not match its prepared Library version.',
    'This rollout lost its leased document before the Library version was installed.'],
    says: 'The result for this photo could not be saved.', photo: 'unchanged', run: 'some-may-be-done', next: 'open-project' },

  // ── Reviewed series ───────────────────────────────────────────────────────
  { stored: ['The original series document changed.'],
    says: 'The photo this series started from changed.', photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['The series output dimensions changed.', 'The series output differs from the reviewed full-size result.',
    'The reviewed series capture or restore binding changed.'],
    says: 'The result no longer matches the one you checked.', photo: 'unsure', run: 'some-may-be-done', next: 'open-project' },
  { stored: ['This photo was skipped. Review a fresh plan before running the remaining photos.'],
    says: 'This photo was skipped. Check a new plan before running the other photos.', next: null },

  // ── Looks: preparing one photo on this device ─────────────────────────────
  // `unchanged`: a look run only prepares a result beside the photo; the photo itself changes on Keep.
  { stored: ['The candidate could not be safely stored. This photo needs a check.', 'Could not compress a prepared result.'],
    says: 'The result for this photo could not be saved.', photo: 'unchanged', run: 'some-may-be-done', next: 'run-again' },
  { stored: ['Marks changed after resume.'],
    says: 'The logos found for this run changed after it was continued.', photo: 'unchanged', run: 'some-may-be-done', next: 'run-again' },
  { stored: ['A local method worker took too long on one photo.'],
    says: 'Preparing a photo took too long.', photo: 'unchanged', run: 'some-may-be-done', next: 'run-again' },
  { stored: ['Local object segmentation is unavailable.', 'The local SAM session is unavailable.',
    'The proven capability session is unavailable.', 'The local method worker pool is at capacity.',
    'A local method worker stopped responding.', 'This method worker task does not have a service port.',
    'The local method service failed.', 'The method worker returned the wrong response.',
    'This photo has finished with the shared services.'],
    says: 'Something this look needs stopped working on this device.', photo: 'unchanged', run: 'some-may-be-done', next: 'run-again' },

  // ── Notes in the run's history ────────────────────────────────────────────
  { stored: ['Completed target * of *.'], says: 'Finished with photo * of *.', next: null },
  { stored: ['Skipped * project document* during materialization.'], says: 'Photos skipped because they could not be opened: *.', next: null },
  { stored: ['Photo * needed another worker.'], says: 'Photo * was started again.', next: null },
  { stored: ['Not continued after the tab closed: *'], says: 'This run was not continued after the tab closed.', next: 'open-project' },
];

interface CompiledRow {
  readonly texts: readonly string[];
  readonly matches: readonly RegExp[];
  readonly row: PlainReason | null;
}

/** Matches the whole text, with each `*` captured. */
const wholeText = (text: string): RegExp =>
  new RegExp(`^${text.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('([\\s\\S]*?)')}$`, 'u');
const compile = (texts: readonly string[], row: PlainReason | null): CompiledRow => ({
  texts, row,
  matches: texts.map(wholeText),
});
const ROWS: readonly CompiledRow[] = [compile(AS_STORED, null), ...IN_PLAIN_WORDS.map(row => compile(row.stored, row))];

function sentence(row: PlainReason, subject: StoredRunReasonSubject, filled: readonly string[]): string {
  let part = 0;
  const says = row.says.replace(/\*/gu, () => filled[part++] ?? '');
  // A note only says what was noted; the run's own reason carries the rest.
  if (subject === 'note') return says;
  if (subject === 'uncertain-photo') return [says, PHOTO_CLAIM.unsure, NEXT_STEP['open-project']].join(' ');
  const claim = subject === 'photo' ? row.photo && PHOTO_CLAIM[row.photo] : row.run && RUN_CLAIM[row.run];
  return [says, claim, row.next && NEXT_STEP[row.next]].filter(Boolean).join(' ');
}

/** What to show for one stored reason. `stored` is always the untouched text. */
export function storedRunReason(stored: string, subject: StoredRunReasonSubject): StoredRunReason {
  for (const { matches, row } of ROWS) {
    for (const match of matches) {
      const found = match.exec(stored);
      if (found) return { known: true, stored, text: row ? sentence(row, subject, found.slice(1)) : stored };
    }
  }
  return { known: false, stored, text: UNKNOWN[subject] };
}

/** A report keeps only the start of a long reason; it is named when one row alone starts that way. */
function shortenedReason(stored: string, subject: StoredRunReasonSubject): string {
  const whole = storedRunReason(stored, subject);
  if (whole.known || !stored.endsWith('…')) return whole.text;
  const start = stored.slice(0, -1).trimEnd();
  const candidates = ROWS.flatMap(({ texts, row }) => texts.flatMap(text => {
    // A text with a filled-in part cannot be named from its start, but it can make the start ambiguous.
    const fixed = text.split('*')[0]!;
    if (fixed !== text) return fixed && (fixed.startsWith(start) || start.startsWith(fixed)) ? [whole.text] : [];
    return text.startsWith(start) ? [row ? sentence(row, subject, []) : text] : [];
  }));
  return new Set(candidates).size === 1 ? candidates[0]! : whole.text;
}

/**
 * True for text that names a folder on this computer. Details shows a withheld line instead: a raw exception can carry a
 * path, and Activity has kept those off screen since it stopped printing exceptions. Keys, tokens and image data need no
 * check here, since `assertTextSafe` in jobs/database.ts refuses to store them.
 */
export function storedTextNamesFolder(stored: string): boolean {
  return /\bfile:\/\/|(?:^|[^\w.-])(?:Users|home|Volumes)[\\/]\S|~[\\/]|\b[a-z]:[\\/]\S|\\\\\w/iu.test(stored);
}

export const STORED_TEXT_WITHHELD = 'The saved text names a folder on this computer, so it is not shown here.';

/** The saved text as Details may show it: exact, or withheld whole. Never an edited version of it. */
export const storedTextForDetails = (stored: string): string => storedTextNamesFolder(stored) ? STORED_TEXT_WITHHELD : stored;

/** projectMethodExecutor.ts adds the logo check's raw exception to its report in brackets. */
const REPORT_LOGO_ERROR = /(Logos could not be checked for this run\.) \(.+\)$/u;
const REPORT_REASONS = /^(Failed|Skipped reasons|Uncertain reasons): (.+)$/u;
/** Written by projectBatchReport.ts in place of a reason, and already plain. */
const REPORT_PLACEHOLDERS = new Set(['Reason unavailable', 'Failure reason unavailable', 'Additional reasons omitted.']);

/**
 * Report lines projectBatchReport.ts and the coordinator write, for the screen. Each claims what its stored line does and
 * no more: a download was requested, not saved; a photo left over may have been started before; an uncertain one stays so.
 * In `stored`, `#` is a whole number and `*` any text. `says` answers null for a filled-in part it cannot read, and the
 * line then shows as saved: a later version may have meant something else by it.
 */
export const REPORT_LINES: readonly { readonly stored: string; readonly says: (...filled: string[]) => string | null }[] = [
  // The name may hold brackets of its own; only the last pair is the id.
  { stored: 'Project: * (*)', says: (name, rest) => `Project: ${`${name!} (${rest!})`.replace(/ \([^()]*\)$/u, '')}` },
  ...['Canceled', 'Cancelled'].flatMap(word => [
    { stored: `${word} outcome: # processed; # skipped; # remaining; # uncertain; browser download requests initiated: #.`,
      says: (processed?: string, skipped?: string, remaining?: string, uncertain?: string, downloads?: string) => `When this run was canceled: ${[`${processed!} processed`,
        `${skipped!} skipped`, `${remaining!} left`, ...(uncertain === '0' ? [] : [`${uncertain!} that may or may not be finished`])].join(', ')}. Downloads requested: ${downloads!}.` },
    { stored: `${word} outcome: processed, skipped, remaining, uncertain, and browser download request counts are unavailable *.`,
      says: (cause?: string) => withCause('This run was canceled. Its photo and download counts are not available', cause!) },
    { stored: `${word}: *`, says: (time?: string) => withTime('Canceled', time!) },
  ]),
  { stored: 'Skipped and uncertain reasons are unavailable *.',
    says: cause => withCause('Why photos were skipped or may not be finished is not available', cause!) },
  { stored: 'Processed: #; skipped: #; browser download requests initiated: #.',
    says: (processed, skipped, downloads) => `${processed!} processed, ${skipped!} skipped. Downloads requested: ${downloads!}.` },
  ...['target', 'targets'].map(noun => ({ stored: `Partial outcome: # completed ${noun}; skipped: unknown; browser download requests initiated: #.`,
    says: (completed?: string, downloads?: string) => `Before this run stopped: ${completed!} processed. How many were skipped is not known. Downloads requested: ${downloads!}.` })),
  { stored: 'Completed: *', says: time => withTime('Ended', time!) },
  { stored: 'Outputs are not retained; this record cannot confirm local filesystem persistence.',
    says: () => 'Exported files are not kept here, and this report cannot confirm that they were saved on this computer.' },
  { stored: 'Outputs are not retained; this record cannot confirm local filesystem persistence. Review this uncertain attempt before retrying.',
    says: () => 'Exported files are not kept here, and this report cannot confirm that they were saved on this computer. Check what this run did before trying again.' },
  { stored: 'This record cannot confirm local filesystem persistence.', says: () => 'This report cannot confirm that files were saved on this computer.' },
];
/** The two causes projectBatchReport.ts writes. */
function withCause(says: string, cause: string): string | null {
  if (cause === 'because the checkpoint ledger is corrupt') return `${says} because its saved record is damaged.`;
  return cause === 'for this legacy record' ? `${says} because it was saved by an earlier version of the editor.` : null;
}
/** Only the ISO time the writers store: `Date.parse` alone also reads a bare number or a day with no zone as a time. */
function withTime(label: string, stored: string): string | null {
  const at = /^(?:\d{4}|[+-]\d{6})-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(stored) ? Date.parse(stored) : Number.NaN;
  return Number.isNaN(at) ? null : `${label}: ${exactTimeText(at)}`;
}

// Longest first: "Canceled: *" and the short persistence line would otherwise take lines that say more.
const REPORT_ROWS = [...REPORT_LINES].sort((a, b) => b.stored.length - a.stored.length)
  .map(({ stored, says }) => ({ match: new RegExp(wholeText(stored).source.replaceAll('#', '([0-9]+)'), 'u'), says }));

/** What a saved report is called on screen; any other name as stored. */
export const REPORT_NAMES: Readonly<Record<string, string>> = {
  'Project Batch Report': 'Run report',
  'Project Batch Partial Outcome': 'Report of a run that did not finish',
  'Project Batch Cancellation Report': 'Canceled run report',
};
export const storedRunReportName = (name: string): string => Object.hasOwn(REPORT_NAMES, name) ? REPORT_NAMES[name]! : name;

function reportLine(line: string): string {
  for (const { match, says } of REPORT_ROWS) {
    const found = match.exec(line);
    if (found) return says(...found.slice(1)) ?? line;
  }
  return line.replace(REPORT_LOGO_ERROR, '$1');
}

/** A saved report on screen: its lines and reasons in plain words, any other line as saved. Copies and downloads keep the record. */
export function storedRunReportText(summary: string): string {
  return summary.split('\n').map(line => {
    const found = REPORT_REASONS.exec(line);
    if (!found) return reportLine(line);
    const subject = found[1] === 'Failed' ? 'run' : found[1] === 'Uncertain reasons' ? 'uncertain-photo' : 'photo';
    const reasons = subject === 'run' ? [found[2]!] : found[2]!.split(' | ');
    const shown = reasons.map(reason => REPORT_PLACEHOLDERS.has(reason) ? reason : shortenedReason(reason, subject));
    return `${found[1]}: ${[...new Set(shown)].join(' | ')}`;
  }).join('\n');
}
