import { countNoun } from '@/lib/shell/copyFormat';
import type { CohortIntakeFailure } from './cohortAssetIntake';

export const COHORT_COPY = Object.freeze({
  entry: 'Edit a Set', entryMeaning: 'Check a compatible paired worker to edit a small set with a saved method, starting with a review of the first result.',
  title: 'Edit a Set', back: 'Back to Single Photo', project: 'Project', noProject: 'Choose a project',
  method: 'Saved Method', noMethod: 'Choose a saved method', noMethods: 'No eligible saved methods. Create and save a method in a single-photo task first.',
  loadMethods: 'Load Saved Methods', files: 'Photos', filesMeaning: 'Choose up to 12 PNG, JPEG, or WebP photos, each up to 2 megapixels and 12 megapixels total. Some PNG variants and transparent WebP need conversion first.',
  photosSelected: (count: number) => countNoun(count, 'photo'), goal: 'Common Visual Result',
  pairing: 'Pairing address', checkWorker: 'Check Paired Worker', checking: 'Checking…', workerMissing: 'Check a compatible paired worker before starting.',
  visualSharing: 'Share each photo and result with the model provider for review', imageSharing: 'Allow the image service to receive each photo and its instruction',
  recipients: (provider: string, critic: string, expert: string, image: string | null) => `First photo review: ${provider} / ${expert}; later photo review: ${critic}, with ${expert} for uncertain results.${image ? ` Image service: ${image}.` : ''}`,
  modelBudget: 'Model allowance (USD)', imageBudget: 'Image-service allowance (USD)', totalBudget: 'Total allowance (USD)',
  costMeaning: 'These limits cover the whole set, including expert review of the first photo and review of each later photo. Actual provider charges may differ.',
  reserved: (model: string, image: string, total: string) => `Reserved or used: model ${model} · image service ${image} · total ${total}. Reservations are not an invoice.`,
  scope: 'Open an accepted result as a new, single-layer raster document. Original files stay unchanged. No files are exported automatically.',
  parameters: 'Method Settings', perPhoto: (name: string) => `Settings for “${name}”`,
  representativeDecision: 'Representative Photo Selection',
  representativeReview: 'Trial Photo Review',
  representative: 'Choose a representative photo automatically',
  representativeMeaning: 'After you submit, representative selection adds one model call to view a contact sheet and choose the trial photo. This uses the same model and total allowances. The remaining photos still need their own checks and review.',
  representativeUnavailable: 'Representative selection needs visual sharing, a ready selection service, and allowances covering selection plus the trial photo. Your allowances stay as entered.',
  representativeTest: 'Test a Representative Photo',
  representativeChosen: (name: string) => `Chosen trial photo: “${name}”`,
  representativeFallback: (name: string) => `First-photo fallback: “${name}”`,
  representativeFallbackMeaning: 'The selection did not produce a confirmed choice. The first photo is used under the recorded fallback policy.',
  representativeHints: 'Advisory Photo Hints',
  representativeGroups: 'Advisory Groups',
  representativeAdvisory: 'These hints come from previews. Every photo stays in this set with its original settings and still needs its own checks and review.',
  representativeSuitability: { suitable: 'May fit', uncertain: 'Uncertain fit', unsuitable: 'May need a different approach' },
  representativeBlocked: 'Representative selection did not finish conclusively. No trial photo is being run from this selection.',
  test: 'Test First Photo', continue: 'Continue With This Method', stop: 'Stop',
  localizationUnavailable: 'This method needs its matching localization model on the paired worker. Check the worker before testing.',
  localizationCanary: 'Review the located editing area as well as the result. Each remaining photo will locate its own target and receive a separate result review.',
  support: 'Located Editing Area',
  enlargeSupport: 'Enlarge Located Editing Area',
  supportUnavailable: 'The located editing area is unavailable for inspection.',
  canarySupportUnavailable: 'The located editing area is unavailable for inspection. This set cannot continue from this preview.',
  supportSize: 'Saved localization preview; its resolution may be smaller than the original photo.',
  preparationDetails: 'Localization Details',
  canary: 'First Photo Review', canaryMeaning: 'Compare this result before continuing with the rest of the set.', original: 'Original', result: 'Result', enlargeOriginal: 'Enlarge Original', enlargeResult: 'Enlarge Result', nativeSize: 'Shown at full pixel size; scroll to inspect details.',
  historicalPolicy: 'OpenAI history; adapter revision unrecorded',
  filters: 'Filter Photos', filterNames: { attention: 'Needs Attention', ready: 'Ready', notRun: 'Not Run', all: 'All' },
  filterCount: (label: string, count: number) => `${label} (${countNoun(count, 'photo')})`,
  inspect: (name: string) => `Inspect “${name}”`, selectOriginal: (name: string) => `Select original “${name}”`,
  comparison: 'Photo Inspection', unavailablePreview: 'This photo is no longer available for inspection. Open the set again to refresh its state.',
  noFilteredPhotos: 'No photos match this filter.', retainedFailure: 'Only the original photo is retained for this outcome.',
  requirements: 'Common Requirements', exactParameters: 'Exact Method Settings', methodIdentity: (name: string, version: number) => `${name} · version ${version}`,
  createSelected: 'Create Set From Selected Photos', subsetMeaning: 'Selected originals become a new draft. Choose a method and review sharing and allowances before testing its first photo.',
  subsetFailed: 'The selected originals could not be prepared. Open the set again and check the selected photos.',
  subsetSettingsReset: 'This method has different content. Its settings start from their defaults; the previous method’s settings have not been applied.',
  subsetDraft: 'These retained originals are a fresh draft. Choose a method, check the worker, and review sharing and allowances.',
  queue: 'Set Results', states: { queued: 'Queued', working: 'Working', ready: 'Ready', 'needs-repair': 'Needs repair', unresolved: 'Unresolved' },
  repairReady: 'The original photo is open as a new document. Review the task and check the worker before starting.',
  repair: (name: string) => `Repair Individually: “${name}”`, repairOpenFailed: 'The original photo could not be opened. It may have changed or been removed.', repairOpenedWithoutCapture: 'The original photo opened as a new document, but could not be prepared for an individual task. Your document remains open.', repairStale: 'The opened photo has changed or is no longer current. Capture the current photo again before starting.',
  details: 'Details', freshStart: 'To edit a photo individually, open it in the editor, then choose “Back to Single Photo” and “Use Current Photo” to set up a new task. You can also choose “Start Another Set”.',
  itemReason: (reason: string) => reason === 'stopped' ? 'Work on this photo stopped.' : reason === 'owner-released' ? 'Work on this photo was interrupted.' : reason,
  open: (name: string) => `Open Result for “${name}”`, opened: 'Opened as a new document.', openFailed: 'The result could not be opened. It may have changed or been removed.', openedUnrecorded: 'The result opened, but its opening could not be recorded in this set.',
  deleteSet: 'Delete Set', confirmDelete: 'Delete this set and its local results?', confirm: 'Delete Set', cancel: 'Cancel', deleted: 'The set was deleted.',
  prepareFailed: 'The selected photos or method could not be prepared. Check the file types, size, settings, and project.',
  setLimit: 'This project already has two sets. Open and delete an older set before starting another.',
  intakeError: (reason: CohortIntakeFailure, name: string | null) => {
    const photo = name ? `“${name}”` : 'A photo';
    switch (reason) {
      case 'count': return 'Select between 1 and 12 photos.';
      case 'type': return `${photo} is not a supported PNG, JPEG, or WebP photo.`;
      case 'file-size': return `${photo} must be no larger than 32 MiB.`;
      case 'dimensions': return `${photo} must be no larger than 2 megapixels.`;
      case 'total-pixels': return 'The selected photos exceed 12 megapixels in total.';
      case 'unsupported-alpha': return `${photo} cannot be decoded without changing its pixels. Convert it to a standard PNG or JPEG.`;
      case 'duplicate': return `${photo} has the same pixels as another selected photo. Remove the duplicate.`;
      case 'decode': return `${photo} could not be decoded. Check the file or choose a different photo.`;
    }
  },
  unavailable: 'The set could not be started. Check the paired worker and allowances.',
  chooseFiles: 'Choose at least one photo.', chooseGoal: 'Describe the common visual result.', goalTooLong: 'Shorten the common visual result to 300 characters or fewer.',
  consentNeeded: 'Confirm visual review sharing to start.', imageConsentNeeded: 'Confirm image-service sharing to use this method.', imageUnavailable: 'The paired worker has no image service for this method.',
  loading: 'Preparing…', projectMethodsUnavailable: 'Saved methods could not be loaded for this project.',
  previousSet: (goal: string) => `Open Previous Set: ${goal}`, newSet: 'Start Another Set',
  activeElsewhere: 'This set may be active in another tab. Results are read-only here.',
  phase: { selecting: 'Choosing a representative photo', idle: 'Ready', starting: 'Starting set', canary: 'Testing trial photo', held: 'First result ready for review', running: 'Working through the set', complete: 'Set complete', stopped: 'Stopped', failed: 'Needs attention' },
});
