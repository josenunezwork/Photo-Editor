import type { AskSetReviewCounts } from './askSetProgress';
import { arrowText, countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { ASK_DOCUMENT_COPY } from './host/askDocumentCopy';

export const ASK_SET_COPY = {
  action: 'Apply to other photos…', title: 'Apply to Other Photos',
  description: 'Preview this look on each photo. Keep applies it to the selected photos, with one Undo each. Everything stays on this device.',
  same: 'Same settings', sameMeaning: 'Every photo gets the same edits.',
  match: 'Match this photo', matchMeaning: 'Adjust each photo’s tone and color balance toward this one; creative effects stay.',
  add: 'Add photos…', stop: 'Stop', close: 'Done',
  empty: 'Open or add another photo to try this look.', unavailable: 'Keep an on-device, whole-photo look first.',
  unsupported: 'This look uses a selected area. Apply a whole-photo look to use it on a set.',
  changed: 'The photo changed after its preview. Open this sheet again to review it.',
  missing: 'This photo is no longer open.', locked: 'Unlock the photo and clear its selection first.',
  previewFailed: 'This device could not preview the photo. The original is unchanged. Try again.', loadFailed: 'This device could not load the photo.', publicationFailed: 'The photo could not be changed safely.',
  capacity: 'The photo could not be opened. The open-photo or device memory limit may have been reached.',
  stopped: 'Stopped before applying this photo.', noChange: 'Its tone already matches; there is no change to apply.',
  recipeMeaning: 'A recipe saves these settings so you can run them on other photos later.',
  recipeId: 'Recipe ID',
  recipe: 'Save as recipe', recipeName: 'Recipe name', recipeSaved: 'Recipe saved on this device.', recipeFailed: 'The recipe could not be saved on this device.',
  lookLabel: 'Look',
  targets: 'Photos to preview', tabs: 'Open photos', project: 'This project', selection: 'Selected photos',
  projectMeaning: 'Keep saves each changed photo as a version of its project item. Original files and existing versions stay available.',
  fidelity: 'Save project results as', editable: 'With layers', rendered: 'One layer',
  renderedMeaning: 'One-layer versions bake layers, masks and effects into the pixels; they are no longer separately editable.',
  saveFailed: 'The project version couldn’t be saved. Open this sheet again to retry.',
  savedSummary: (saved: number, changed: number, skipped: number) => `${countNoun(saved, 'version')} saved; ${countNoun(changed, 'photo')} kept in tabs; ${countNoun(skipped, 'photo')} skipped.`,
  preparing: 'Preparing previews…',
  reviewCount: (selected: number, total: number) => `${countNoun(selected, 'photo')} ready to keep · ${countNoun(total, 'photo')} in this group`,
  keepCount: (count: number) => `Keep look on ${countNoun(count, 'photo')}`,
  progress: (done: number, total: number, name?: string) => `${done} of ${total}${name ? `: ${name}` : ''}`,
  summary: (applied: number, skipped: number) => `${countNoun(applied, 'photo')} changed; ${countNoun(skipped, 'photo')} skipped.`,
  stopping: 'Stopping…',
  stoppingAfter: (name?: string) => name ? `Finishing ${name}, then stopping…` : 'Stopping…',
  stoppedSummary: (changed: number, notStarted: number) => `Stopped. ${countNoun(changed, 'photo')} changed; ${notStarted} not started.`,
  stoppedSavedSummary: (saved: number, changed: number, notStarted: number) =>
    `Stopped. ${countNoun(saved, 'version')} saved; ${countNoun(changed, 'photo')} kept in tabs; ${notStarted} not started.`,
};

/** Count first, then the project name; a blank name drops the separator instead of leaving a dangling dot. */
function withProject(count: string, projectName: string): string {
  const name = projectName.trim();
  return name ? `${count} · ${name}` : count;
}

/**
 * The Ask header's scope line for a set: count first, then the project, so the part that matters survives the
 * truncation at 1280 px. `title` is the hover line, which names the whole set as "your photos".
 */
export const ASK_SET_HEADER_COPY = {
  project: (projectName: string, count: number) => withProject(countNoun(count, 'photo'), projectName),
  selection: (projectName: string, count: number) => withProject(countNoun(count, 'selected photo'), projectName),
  openTabs: (count: number) => countNoun(count, 'open photo'),
  title: (scope: string) => `${scope.replace(/[.!?…]+$/u, '')}. Ask for an edit across your photos.`,
};

/** The request's label as the bar's title word: "warmer" reads "Warmer". */
function titleWord(label: string): string {
  const trimmed = label.trim();
  return trimmed ? trimmed.charAt(0).toLocaleUpperCase() + trimmed.slice(1) : trimmed;
}

/** A label that finishes "Made all 6 …" as a sentence: a comparative ("warmer", "more contrast", "less shine"). */
function readsAsChange(label: string): boolean {
  return /^(?:(?:a bit |slightly |much )?(?:more|less) \S|\S+er$)/iu.test(label.trim());
}

/** A project Ask result painted on the grid: the bar across the top of the grid and the panel's one line. */
export const ASK_SET_GRID_COPY = {
  region: 'Ask drafts',
  /** The bar's line: count first, then what was asked. */
  barLine: (drafts: number, label: string) => {
    const word = titleWord(label);
    return word ? `${countNoun(drafts, 'draft')} · ${word}` : countNoun(drafts, 'draft');
  },
  keptLine: (kept: number, label: string) => {
    const word = titleWord(label);
    return word ? `${kept} kept · ${word}` : `${kept} kept`;
  },
  preparing: (done: number, total: number) => `Making drafts: ${done} of ${total}…`,
  keepAll: 'Keep All',
  /** The filled button once some drafts are ticked: it keeps those, and says how many. */
  keepCount: (count: number) => `Keep ${count}`,
  keepAllMeaning: (count: number) => count > 0 ? `Keeps the ${countNoun(count, 'ticked photo')}, with one Undo each.` : 'Tick a photo to keep it.',
  /** Nothing ticked: Keep All means all of them. */
  keepEveryMeaning: (count: number) => count > 0 ? `Keeps all ${countNoun(count, 'draft')}, with one Undo each.` : 'No draft can be kept yet.',
  keeping: (done: number, total: number) => `Keeping ${done} of ${total}…`,
  discard: 'Discard',
  discardMeaning: 'Drops the drafts. No photo changes.',
  done: 'Done',
  stop: 'Stop',
  /** The panel's one line once the drafts are on the grid. */
  panelLine: (drafts: number, total: number, label: string) => {
    const change = label.trim().toLocaleLowerCase();
    if (drafts === 0) return 'No drafts were made. The photos are unchanged.';
    if (readsAsChange(change)) {
      return drafts === total ? `Made all ${drafts} ${change}. Check them on the grid.` : `Made ${drafts} of ${total} ${change}. Check them on the grid.`;
    }
    // Never the person's own words back at them ("Made 6 drafts: light grey background"): the bar on the grid names the change.
    return drafts === total ? `Made ${countNoun(drafts, 'draft')} on the grid.` : `Made ${drafts} of ${total} drafts on the grid.`;
  },
  /** The look proposal folded to its title row once a person asks for something. */
  showLook: 'Show',
};

function keepAllOutcome(count: number): string {
  return count ? `${countNoun(count, 'photo')} ticked for Keep All.` : 'None are ticked for Keep All.';
}

export const ASK_SET_REVIEW_COPY = {
  title: 'Drafts',
  projectAskButton: 'Ask Set…',
  projectScopeHint: (projectName: string, count: number) => `Ready for “${projectName}” (${countNoun(count, 'photo')}). Ask for an edit across the set.`,
  selectionScopeHint: (projectName: string, count: number) => `Ready for ${countNoun(count, 'selected photo')} in “${projectName}”. Ask for an edit across the selection.`,
  openTabsScopeHint: (count: number) => `Ready for ${countNoun(count, 'open photo')}.`,
  photoCount: (total: number) => countNoun(total, 'photo'),
  preparingProgress: (done: number, total: number) => `Preparing drafts: ${done} of ${total}…`,
  outcomeCounts: (counts: AskSetReviewCounts, engineBusy = false) => [
    countNoun(counts.drafts, 'draft'),
    `${counts.eligible} in Keep All`,
    ...(counts.withEngine ? [`${counts.withEngine} ${engineBusy ? 'still with' : 'waiting for'} the image engine`] : []),
    ...(counts.edgeChecks ? [countNoun(counts.edgeChecks, 'edge check')] : []),
    ...(counts.subjectChoices ? [`${counts.subjectChoices} need${counts.subjectChoices === 1 ? 's' : ''} a product choice`] : []),
    ...(counts.scenes ? [countNoun(counts.scenes, 'scene photo')] : []),
    ...(counts.skipped ? [`${counts.skipped} skipped`] : []),
    ...(counts.kept ? [`${counts.kept} kept`] : []),
    ...(counts.unchanged ? [`${counts.unchanged} unchanged`] : []),
    ...(counts.unavailable ? [`${counts.unavailable} unavailable`] : []),
  ].join(' · '),
  projectTarget: (name: string | null) => name ?? ASK_SET_COPY.project,
  selectionTarget: (name: string | null) => name ? `Selected photos in ${name}` : ASK_SET_COPY.selection,
  unchangedBadge: 'Unchanged',
  keepAll: (count: number) => count > 0 ? `Keep All (${count})` : 'Keep All',
  keepingAll: (done: number, total: number) => `Keeping ${done} of ${total}…`,
  keepOne: 'Keep',
  keepingOne: 'Keeping…',
  skipOne: 'Skip',
  includeOne: 'Include',
  undoOne: 'Undo',
  undoingOne: 'Undoing…',
  inspect100: '100%',
  inspectPhoto: (ordinal: number, name: string) => `Inspect #${ordinal} ${name} at 100%`,
  originalTag: 'Original',
  inspectPrevious: 'Previous Photo', inspectNext: 'Next Photo',
  inspectTop: 'Top Edge', inspectCenter: 'Center', inspectBottom: 'Bottom / Shadow',
  inspectViewport: '100% photo view. Drag to pan; Left and Right browse photos.',
  inspectClose: 'Close 100% View',
  inspectLoading: 'Rendering full-resolution 100% view…',
  inspectDimensions: (width: number, height: number) => `${dimensionText(width, height)} at 100%`,
  beforeAfterLabel: arrowText('Before', 'After'),
  beforeTag: 'Before',
  afterTag: 'After',
  closeSurface: 'Close Review',
  stopPreparing: 'Stop',
  needsCheckBadge: 'Check Edges',
  chooseProductBadge: 'Choose the Product',
  scenePhotoBadge: 'Scene Photo',
  chosenProductBadge: 'Chosen Product',
  noteChooseProduct: 'Point to the product to prepare its cutout.',
  noteChooseProductFace: 'This photo may show a person or pet. If it’s a product, point to it to prepare its cutout.',
  noteScenePhoto: 'No product was isolated. The original is shown. Skip this photo to leave it as-is.',
  keepChosenProduct: 'Keep Chosen Product',
  keepAfterEdgeCheck: 'Keep After Edge Check',
  noteWithSubject: (note: string, subject: string | null) => subject ? `${note} · ${subject}` : note,
  replyNeedsSubject: (ordinals: readonly number[]) =>
    `${ordinals.map(n => `#${n}`).join(', ')} still need a draft before they can be included.`,
  keptBadge: 'Kept',
  skippedBadge: 'Skipped',
  undoneBadge: 'Undone',
  referenceBadge: 'Reference',
  includeCheckboxLabel: (ordinal: number, name: string) => `Include #${ordinal} ${name} in Keep All`,
  notePreparing: 'Measuring photo…',
  noteStoppedDraft: 'Stopped before this draft was finished. Retry to finish it.',
  noteStoppedNoRetry: 'Stopped before this photo was prepared.',
  noteBackgroundReplaced: (label: string) => `${label} background replaced`,
  noteMatteUncertain: 'Check the edges against the original before keeping.',
  noteMoreThanOneProduct: 'Needs a check: more than one product',
  noteToneMatched: 'Tone matched to the set',
  noteProductToneMatched: 'Tone matched within this product group',
  noteBackdropToneMatched: 'Backdrop matched',
  toneMatchedCount: (photos: number) => `Tone matched on ${countNoun(photos, 'photo')}`,
  toneKeptNoPeersCount: (photos: number) => `Tone stayed as-is on ${countNoun(photos, 'photo')} with no comparable photos`,
  matchedProductGroups: (groups: number) => `matched within ${countNoun(groups, 'product group')}`,
  toneLayerName: { subject: 'Product Tone', backdrop: 'Backdrop Tone' },
  noteLookMatched: 'Matched to reference look',
  noteAdjusted: (summary: string) => summary,
  noteNoToneChange: 'Tone stayed as-is.',
  noteReferenceSource: 'Reference photo — unchanged',
  noteSkippedPortrait: 'Portrait — skipped for product request',
  noteSkippedNotPortrait: 'Portrait uncertain — skipped',
  noteSkippedBlurry: 'Skipped — blurry',
  noteSkippedManual: 'Skipped',
  noteKeptProject: 'Saved as new project version',
  noteKeptTab: 'Kept in open tab (1 History step)',
  noteKeptTabUnconfirmed: 'Kept in open tab. To undo it, use Edit > Undo in that tab.',
  noteUndone: 'Reverted to previous state',
  noteUndoRefused: 'Not undone: this photo changed after it was kept. Its versions are in the project.',
  noteUndoFailed: 'This photo could not be undone. Check its versions in the project, then try again.',
  noteUndoNoSlot: 'Not undone: this photo has no free version slot. Remove a version in the project first.',
  noteUndoUnavailable: 'Not undone: this kept photo has no Undo here. Its versions are in the project.',
  pointHint: 'Click the product',
  pointFixLabel: (ordinal: number, name: string) => `Redo the cutout of #${ordinal} ${name} from the product you click`,
  inspectShowBefore: 'Show Before',
  inspectPointHint: (showingBefore: boolean) => showingBefore
    ? 'Click the product to redo its cutout.'
    : 'Show Before, then click the product to redo its cutout.',
  noteFixingCutout: 'Redoing the cutout where you clicked…',
  notePointFixed: (note: string) => `${note} · cutout redone where you clicked`,
  notePointNotFixed: 'Couldn’t isolate the product. Try clicking inside it.',
  noteCapacityFull: 'Version limit reached — existing versions preserved',
  keepSmallerVersion: 'Keep Smaller Version',
  smallerVersionMeaning: (reason: string) => `${reason} Keep Smaller Version fits a rendered copy within that limit before applying the draft. The full-size original stays available in Versions; Undo restores it.`,
  deviceSizeLimit: 'This photo is too large for this device. The original is unchanged.',
  noteSaveFailed: 'This version could not be saved. Check the photo in the project, then try again.',
  storageUnavailable: 'Could not check storage on this device. Nothing was kept. Try again.',
  storageBeforeKeep: (fits: number, total: number) => `Storage can safely fit an estimated ${fits} of ${countNoun(total, 'selected photo')}. Nothing was kept. Untick photos or free space in Projects, then try Keep All again. Existing versions stay available.`,
  engineNotice: (words: string) => `“${words}” needs the optional image engine.`,
  engineSharing: 'Nothing leaves this device unless you send it.',
  engineUnavailableInBuild: 'These changes need the image engine, which this build doesn’t include. Try a change the editor can make on this device (brighter, warmer, crop, white background…)',
  engineCost: (totalPhotos: number, totalFormattedCost: string) =>
    `Estimated engine cost across ${countNoun(totalPhotos, 'photo')}: about ${totalFormattedCost} before sending.`,
  engineEstimateUnavailable: 'A cost estimate is unavailable. Review your spending limit before sending.',
  engineOverBudget: 'The estimated cost for the set is higher than your engine spending limit for one photo. Review Engine Options before sending.',
  openEngineButton: 'Review in Image Engine…',
  runEngine: 'Run with Image Engine…',
  engineSetOverBudget: 'The estimate exceeds this set’s spending limit. The engine stops starting photos when the next one no longer fits.',
  confirmEngine: 'Send These Photos',
  cancelEngine: 'Cancel',
  engineConcurrency: 'Up to 4 photos at a time. Each step is reserved inside your spending limit before it is sent.',
  engineRecipient: (recipients: string) => `Recipients: ${recipients}.`,
  enginePreviewSharing: 'Photo previews up to 512 px on the longest edge may be sent to the model.',
  engineNoPreviewSharing: 'Photo previews will not be sent to the model.',
  engineImageSharing: 'The image service may receive the photos for editing.',
  engineLimit: (amount: string) => `Spending limit: ${amount}.`,
  engineSpend: (reserved: string, spent: string, remaining: string) => `Reserved ${reserved} · Spent ${spent} · Remaining ${remaining}`,
  engineSpendUnavailable: 'The engine spending status is unavailable.',
  engineAuthorizeWhole: 'Allow Editing This Whole Photo',
  engineAnswerLabel: 'Answer for this photo',
  engineSendAnswer: 'Send Answer',
  engineAllowanceExhausted: 'The remaining allowance cannot cover the next photo.',
  noteEngineSourceUnreadable: 'This photo changed or couldn’t be read, so the engine didn’t start on it.',
  noteEngineStartFailed: 'The engine couldn’t start on this photo.',
  noteWaitingForEngine: 'Waiting for the image engine. Run it above to send this photo.',
  retryOne: 'Retry',
  retryLabel: (ordinal: number, name: string) => `Retry #${ordinal} ${name} with the image engine`,
  retryPrepLabel: (ordinal: number, name: string) => `Retry #${ordinal} ${name}`,
  sendToEngine: 'Send to Engine',
  sendToEngineLabel: (ordinal: number, name: string) => `Send #${ordinal} ${name} to the image engine`,
  engineBatchUnavailable: 'The image engine is unavailable for this set. Check its connection and try again.',
  replyNeedsEngine: 'These photos need the image engine. Review the options in the set.',
  enginePreparingDrafts: 'Preparing drafts with the image engine…',
  noDraft: 'No draft was made.',
  noReusableEdit: ASK_DOCUMENT_COPY.noEditToRepeat,
  legacyUndoHint: ' Undo is beside each kept photo.',
  savedPhotos: (count: number) => `Review ${countNoun(count, 'saved photo')}`,
  savedPhotoVersions: (name: string) => `View versions of ${name}`,
  savedPhotoUnavailable: 'Saved photo unavailable',
  savedPhotosMeaning: 'Open a saved photo to review its versions. Restore a version there to change it.',
  replyPreparationStopped: 'Draft preparation stopped.',
  replyKeptSet: (kept: number, total: number) => `Kept ${kept} of ${countNoun(total, 'photo')}.`,
  replyPreparedSet: (counts: AskSetReviewCounts, tone: string) => {
    const parts = [`Prepared ${countNoun(counts.drafts, 'draft')} for ${countNoun(counts.total, 'photo')}.`];
    if (counts.edgeChecks) parts.push(`${countNoun(counts.edgeChecks, 'photo')} needed an edge check.`);
    if (counts.subjectChoices) parts.push(`${countNoun(counts.subjectChoices, 'photo')} needed a product choice.`);
    if (counts.scenes) parts.push(`${countNoun(counts.scenes, 'scene photo')} showed their original images.`);
    if (counts.skipped) parts.push(`Skipped ${countNoun(counts.skipped, 'photo')}.`);
    if (counts.kept) parts.push(`${countNoun(counts.kept, 'photo')} already kept.`);
    if (counts.unchanged) parts.push(`${countNoun(counts.unchanged, 'photo')} stayed unchanged.`);
    if (counts.unavailable) parts.push(`${countNoun(counts.unavailable, 'photo')} couldn’t be prepared.`);
    if (tone) parts.push(`${tone}.`);
    if (counts.drafts) parts.push(keepAllOutcome(counts.eligible));
    return parts.join(' ');
  },
  replyNoAdjustments: 'That request made no changes to the drafts.',
  replyAreaOnOnePhoto: 'Open a photo and mark an area to edit just that part. Your set drafts are still ready.',
  replyRepeatSet: 'The set already has its own drafts. Use the photo checkboxes to choose which edits to keep.',
  replyKeepUnavailable: 'Choose the ready drafts to keep in the set review.',
  replyNewSetPreparing: 'The new set is being prepared. Send that again once it shows.',
  replyChangeInProgress: 'The change in progress has to finish first. Send that again once it’s done.',
  replyNotUpdated: (ordinals: readonly number[]) =>
    `${ordinals.map(n => `#${n}`).join(', ')} couldn’t be updated. Use Retry on ${ordinals.length === 1 ? 'that photo' : 'those photos'} to try again.`,
  replyAdjustedTiles: (ordinals: readonly number[], words: string) =>
    `Updated ${ordinals.map(n => `#${n}`).join(', ')} (${words}).`,
  replyKeptUnchanged: (ordinals: readonly number[]) =>
    `${ordinals.map(n => `#${n}`).join(', ')} stay${ordinals.length === 1 ? 's' : ''} as kept. Undo first to change ${ordinals.length === 1 ? 'it' : 'them'}.`,
  replySkippedTiles: (ordinals: readonly number[]) =>
    `Skipped ${ordinals.map(n => `#${n}`).join(', ')}.`,
  replyIncludedTiles: (ordinals: readonly number[]) =>
    `Included ${ordinals.map(n => `#${n}`).join(', ')} in Keep All.`,
  replyNothingToUndo: 'There was nothing to undo.',
  replyRequeuedTiles: (ordinals: readonly number[]) =>
    `${ordinals.map(n => `#${n}`).join(', ')} ${ordinals.length === 1 ? 'is' : 'are'} back in the engine queue. Run the image engine to send ${ordinals.length === 1 ? 'it' : 'them'}.`,
  replySkippedForEngine: (ordinals: readonly number[]) =>
    `${ordinals.map(n => `#${n}`).join(', ')} ${ordinals.length === 1 ? 'is' : 'are'} skipped and waiting for the image engine, so the words weren’t applied. Include ${ordinals.length === 1 ? 'it' : 'them'} to put ${ordinals.length === 1 ? 'it' : 'them'} back in the engine queue.`,
  replyUndoneTiles: (ordinals: readonly number[]) =>
    `Reverted ${ordinals.map(n => `#${n}`).join(', ')} only.`,
  replyClarifyOnce: (phrase: string, candidates: readonly number[], total: number) => {
    const shown = candidates.length > 0 && candidates.length < total
      ? `candidates ${candidates.map(n => `#${n}`).join(', ')} (out of #1–#${total})`
      : `tiles #1–#${total}`;
    return `Which photo do you mean by “${phrase}”? Reply with a tile number (${shown}).`;
  },
  replyNoneBlurry: (total: number) =>
    `None of the ${countNoun(total, 'photo')} look blurry on this device. Name a tile number (#1–#${total}) to skip one.`,
  replyNoneUncertain: 'Every cutout matte in this set passed edge checks.',
  replyNoPriorFocus: (total: number) =>
    `Name which tile number to undo (#1–#${total}), for example “undo #3”.`,
  replyOutOfRange: (requested: number, total: number) =>
    `Tile #${requested} is outside this review (#1–#${total}).`,
};

const percent = (share: number) => `${Math.round(share * 100)}%`;

export const ASK_SET_COMPARE_COPY = {
  modeLabel: 'Review layout',
  results: 'Results',
  compare: 'Compare',
  loading: 'Measuring the set…',
  loadFailed: 'This device could not open the comparison. Results still shows every draft.',
  measuring: (done: number, total: number) => `Measuring ${done} of ${countNoun(total, 'draft')}…`,
  consistent: (count: number) => `Product size and brightness look consistent across ${countNoun(count, 'draft')}.`,
  differs: (count: number, compared: number) => `${countNoun(count, 'draft')} of ${compared} differ${count === 1 ? 's' : ''} from the rest of the set. Select a badge to inspect it at 100%.`,
  tooFew: 'Compare needs at least three drafts with a result.',
  sizeSkipped: (count: number) => ` Product size is compared on plain backdrops only; ${countNoun(count, 'draft')} left out.`,
  noneReadable: 'None of these drafts could be read for comparison.',
  unreadable: (count: number) => ` ${countNoun(count, 'draft')} couldn't be read.`,
  informationOnly: 'Badges are information only; nothing changes until you Keep.',
  badge: {
    smaller: 'Smaller product',
    larger: 'Larger product',
    darker: 'Darker',
    brighter: 'Brighter',
  },
  badgeDetail: {
    smaller: (value: number, set: number) => `Product fills ${percent(value)} of the frame; the set's middle is ${percent(set)}.`,
    larger: (value: number, set: number) => `Product fills ${percent(value)} of the frame; the set's middle is ${percent(set)}.`,
    darker: (value: number, set: number) => `Lightness ${Math.round(value)}; the set's middle is ${Math.round(set)} (of 100).`,
    brighter: (value: number, set: number) => `Lightness ${Math.round(value)}; the set's middle is ${Math.round(set)} (of 100).`,
  },
  badgeLabel: (badge: string, ordinal: number, name: string, detail: string) => `${badge}: inspect #${ordinal} ${name} at 100%. ${detail}`,
  notCompared: 'Not compared',
  couldntRead: "Couldn't be read",
} as const;

/** Ask opened on a set, before any request: the photos it covers and its starting points. */
export const ASK_SET_START_COPY = {
  photos: 'Photos in this set',
  morePhotos: (count: number) => `+${count.toString()}`,
  morePhotosLabel: (count: number) => `and ${countNoun(count, 'more photo')}`,
  consistentMinimum: 'Select at least three photos to try a look on samples before applying it to the set.',
};

/** Project Ask rest state: one status sentence and at most three next steps from the band's stage. */
export const ASK_PROJECT_REST_COPY = {
  empty: 'No photos in this project yet.',
  selectionScope: (count: number) => countNoun(count, 'selected photo'),
  noLookStatus: (count: number) => `${countNoun(count, 'photo')} · no look yet`,
  noLookSuggested: (count: number) => `Suggested look for ${countNoun(count, 'photo')}`,
  running: (done: number, total: number, held: number) => held > 0
    ? `${done} of ${total} done, ${held} ${held === 1 ? 'needs' : 'need'} you so far`
    : `${done} of ${total} done`,
  resultsWaiting: (ready: number, held: number) => {
    if (ready > 0 && held > 0) return `${ready} ready, ${held} ${held === 1 ? 'needs' : 'need'} you`;
    if (ready > 0) return `${ready} ready`;
    return `${held} ${held === 1 ? 'needs' : 'need'} you`;
  },
  kept: (count: number) => `${countNoun(count, 'photo')} ${count === 1 ? 'has' : 'have'} this look`,
  keepReady: (count: number) => `Keep ${count}`,
  showHeld: (count: number) => count === 1 ? 'Show the photo' : `Show the ${count}`,
  exportCount: (count: number) => `Export ${count}`,
  exportChanged: (count: number) => `Export ${count} changed`,
  applyLookToNew: (count: number) => `Use the look on ${count} new`,
  changeLook: 'Change the look…',
  lookRowLabel: 'Look on the page',
  lookChangesLabel: 'Changes to this look',
  nextStepsLabel: 'Next steps',
  lookChangeLightGrey: 'Light grey instead',
  lookChangeWhite: 'White instead',
  lookChangeMoreRoom: 'More room',
  lookChangeLessRoom: 'Less room',
  lookChangeSoftShadow: 'Add a soft shadow',
  lookChangeNoShadow: 'No soft shadow',
  lookChangeSquare2000: 'Square 2000',
} as const;

/**
 * The words the set engine runs on: the set's engine step, or, for photos the person sent to the engine one
 * by one, the whole request. Null when nothing is waiting for the engine and the request has no engine step.
 */
export function askSetEngineWords(
  intent: { readonly engineStepWords: string | null; readonly originalText: string },
  tiles: readonly { readonly status: string; readonly skipped: boolean; readonly engineTaskOpen?: boolean }[],
): string | null {
  if (intent.engineStepWords) return intent.engineStepWords;
  // A photo whose task an earlier run left open is not waiting for a new run.
  return tiles.some(tile => tile.status === 'needs-engine' && !tile.skipped && !tile.engineTaskOpen) ? intent.originalText.trim() || null : null;
}

/**
 * A photo pointing cannot fix (no product isolated on a busy background) that the person may send to the engine.
 * A photo flagged as showing a person is never offered: the set left it out for that reason.
 */
export function isSendableToEngine(tile: {
  readonly status: string;
  readonly subjectReview?: string | null;
  readonly pointRepairable?: boolean;
  readonly isReferenceSource: boolean;
  readonly hasFace: boolean;
}): boolean {
  return tile.status === 'ready' && tile.subjectReview === 'scene-photo' && !tile.pointRepairable
    && !tile.isReferenceSource && !tile.hasFace;
}
