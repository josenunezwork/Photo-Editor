import { readSetMatchRequest } from '@/lib/automation/agent/creativePartner/setMatchWords';
import type { AskSetReviewCounts } from './askSetProgress';
import type { AskSetCloseReason } from './scope/askSetScope';
import { LAYERS_LEFT_OUT_MESSAGE } from '@/lib/project/layersLeftOut';
import { arrowText, countNoun, countText, dimensionText } from '@/lib/shell/copyFormat';
import { ASK_SET_GRID_COPY } from '@/ui/projects/askSetGridCopy';
import { photoNameList } from '@/ui/projects/photoNameList';
import { ASK_DOCUMENT_COPY } from './host/askDocumentCopy';
import { ASK_SET_COPY, ASK_SET_REVIEW_THREAD_COPY } from './askSetCopy';

/*
 * The set review's words. They load with the review (agent-ask-set), not with Ask: the few Ask's own thread says
 * are ASK_SET_REVIEW_THREAD_COPY in askSetCopy, spread in here so the review reads one object.
 */

function keepAllOutcome(count: number): string {
  return count ? `${countNoun(count, 'photo')} selected to keep.` : 'None are selected to keep.';
}

const outcomeLead = (counts: AskSetReviewCounts): readonly string[] => [countNoun(counts.drafts, 'draft'), `${countText(counts.eligible)} selected to keep`];

function outcomeCountParts(counts: AskSetReviewCounts, engineParts: readonly string[]): string {
  return [
    ...outcomeLead(counts),
    ...(counts.waitingOnAnswer ? [`${countText(counts.waitingOnAnswer)} waiting on your answer`] : []),
    ...engineParts,
    ...(counts.edgeChecks ? [countNoun(counts.edgeChecks, 'edge check')] : []),
    ...(counts.subjectChoices ? [`${countText(counts.subjectChoices)} need${counts.subjectChoices === 1 ? 's' : ''} a product choice`] : []),
    ...(counts.scenes ? [countNoun(counts.scenes, 'scene photo')] : []),
    ...(counts.skipped ? [`${countText(counts.skipped)} skipped`] : []),
    ...(counts.kept ? [`${countText(counts.kept)} kept`] : []),
    ...(counts.unchanged ? [`${countText(counts.unchanged)} unchanged`] : []),
    ...(counts.unavailable ? [`${countText(counts.unavailable)} unavailable`] : []),
  ].join(' · ');
}

/** Why a click on the product did not redo its cutout. The earlier draft stays in every case. */
export type PointFixMiss = 'person' | 'people-only' | 'not-found' | 'more-than-one' | 'part-only' | 'busy-scene' | 'cut-off' | 'edge-unclear' | 'interrupted' | 'failed';

export const POINT_FIX_MISS_COPY: Readonly<Record<PointFixMiss, string>> = {
  person: 'Not cut out: a person or pet may be in this photo. Skip it to leave it as is.',
  'people-only': 'Not cut out: you asked for photos of people only. Ask again for the products to include this one.',
  'not-found': 'No product was found where you clicked. Click the middle of it.',
  'more-than-one': 'Not cut out: the product touches another one there. Click a part that stands alone, or skip this photo.',
  'part-only': 'Only a part of the product was found there. Click the middle of it.',
  'busy-scene': 'The background is too busy to cut the product out. Skip this photo to leave it as is.',
  'cut-off': 'The product runs out of the photo, so it can’t be centered. Skip this photo, or ask again without centering.',
  'edge-unclear': 'The product was found, but its edge isn’t clear enough. Click another part of it, or skip this photo.',
  interrupted: 'The cutout was interrupted. Click the product again.',
  failed: 'The cutout couldn’t be redone just then. Click the product again.',
};

/** The check's own answer about the cutout, as the reason a person reads. */
export function pointFixMissFor(matteReason: string | null): PointFixMiss {
  switch (matteReason) {
    case 'person-or-pet': return 'person';
    case 'no-subject': return 'not-found';
    case 'more-than-one-product': return 'more-than-one';
    case 'incomplete-subject': return 'part-only';
    case 'busy-scene': return 'busy-scene';
    case 'cropped-at-source-frame': return 'cut-off';
    default: return 'edge-unclear';
  }
}

/** Photo numbers as a person would write them: "#2, #4–#9", so a change to 60 photos never lists 60 numbers. */
export function photoNumbers(ordinals: readonly number[]): string {
  const runs: [number, number][] = [];
  for (const n of ordinals) {
    const last = runs.at(-1);
    if (last && n === last[1] + 1) last[1] = n; else runs.push([n, n]);
  }
  return runs.map(([from, to]) => to - from >= 3 ? `#${from}–#${to}` : Array.from({ length: to - from + 1 }, (_, i) => `#${from + i}`).join(', ')).join(', ');
}

export const ASK_SET_REVIEW_COPY = {
  ...ASK_SET_REVIEW_THREAD_COPY,
  title: 'Review',
  projectAskButton: 'Ask Set…',
  photoCount: (total: number) => countNoun(total, 'photo'),
  preparingProgress: ASK_SET_GRID_COPY.preparing,
  outcomeCounts: (counts: AskSetReviewCounts, engineBusy = false) =>
    outcomeCountParts(counts, counts.withEngine ? [`${counts.withEngine} ${engineBusy ? 'still with' : 'waiting for'} the image engine`] : []),
  /** True when a status line is the counts form above, the one the review header shortens. */
  isOutcomeCounts: (line: string, counts: AskSetReviewCounts) => line.startsWith(outcomeLead(counts).join(' · ')),
  /**
   * The review header's short status, in the band's and the column's order: "40 ready · 6 need you · 4 kept",
   * zero parts left out; the full line is its tip. Of the photos that need the person only edge checks are among
   * `drafts` (product choices, scene photos, answers, errors, stopped and not sent are not), so only they leave ready.
   */
  headerCounts: (counts: AskSetReviewCounts, stopped = 0, notSent = 0) => {
    const needYou = (counts.waitingOnAnswer ?? 0) + counts.edgeChecks + counts.subjectChoices + counts.scenes
      + counts.unavailable + stopped + notSent;
    const ready = Math.max(0, counts.drafts - (counts.edgeDrafts ?? counts.edgeChecks));
    const line = [
      ...(ready ? [`${ready} ready`] : []),
      ...(needYou ? [`${needYou} ${needYou === 1 ? 'needs' : 'need'} you`] : []),
      ...(counts.kept ? [`${counts.kept} kept`] : []),
    ].join(' · ');
    // With every photo skipped nothing above counts, and the line would be blank.
    return line || (counts.skipped ? `${counts.skipped} skipped` : '');
  },
  waitingOnAnswerStatus: (waitingOnAnswer: number, extra: { readonly stillRunning?: number; readonly kept?: number } = {}) => [
    `${waitingOnAnswer} waiting on your answer`,
    ...(extra.stillRunning ? [`${extra.stillRunning} still with the image engine`] : []),
    ...(extra.kept ? [`${extra.kept} kept`] : []),
  ].join(' · '),
  stoppedEngineCounts: (counts: AskSetReviewCounts, stoppedWithEngine: number, notSent: number, remainingEngine = 0, engineBusy = false) =>
    outcomeCountParts(counts, [
      ...(stoppedWithEngine ? [`${stoppedWithEngine} stopped`] : []),
      ...(notSent ? [`${notSent} not sent`] : []),
      ...(remainingEngine ? [`${remainingEngine} ${engineBusy ? 'still with' : 'waiting for'} the image engine`] : []),
    ]),
  projectTarget: (name: string | null) => name ?? ASK_SET_COPY.project,
  selectionTarget: (name: string | null) => name ? `Selected photos in ${name}` : ASK_SET_COPY.selection,
  unchangedBadge: 'Unchanged',
  /** The review grid's run headings, in drawing order. */
  runHeading: {
    need: (count: number) => `${count} ${count === 1 ? 'needs' : 'need'} you`,
    /** `waiting` photos of the run have no draft to keep yet: still preparing, or with the image engine. */
    ready: (count: number, waiting = 0) => [
      ...(count > waiting ? [`${count - waiting} ready`] : []),
      ...(waiting > 0 ? [`${waiting} not ready yet`] : []),
    ].join(' · '),
    done: (count: number) => `${count} done`,
  },
  /** Keep takes the ticked drafts, so the label says so, as the grid's bar does. */
  keepAll: (count: number) => count > 0 ? `Keep ${count} Selected` : 'Keep',
  /** Replaces the spent Keep once everything is kept and nothing waits; it closes the review like the X. */
  done: 'Done',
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
  inspectTop: 'Top Edge', inspectCenter: 'Center', inspectBottom: 'Bottom Edge',
  inspectRegions: 'Jump to region',
  inspectViewport: '100% photo view. Drag to pan; Left and Right browse photos.',
  inspectClose: 'Close',
  /** The 100% Keep is refused while Before shows, so its tip says how to get it back. */
  inspectKeepNeedsAfter: 'Turn off Before to keep this photo.',
  inspectHeading: (ordinal: number, total: number, name: string) => `#${ordinal} of ${total} · ${name}`,
  inspectLoading: 'Opening at 100%…',
  inspectDimensions: (width: number, height: number) => `${dimensionText(width, height)} at 100%`,
  beforeAfterLabel: arrowText('Before', 'After'),
  beforeTag: 'Before',
  afterTag: 'After',
  reviewOptions: 'Options',
  closeSurface: 'Close Review',
  closeGuardTitle: 'Close Review?',
  closeGuardCancel: 'Cancel',
  /** The guard's second button: closing here discards the unkept results, so it says so. The X keeps Close Review. */
  closeGuardConfirm: 'Discard and Close',
  /** Image engine words typed over live drafts: the same question, before they start a new set. */
  replaceGuardTitle: 'Discard Drafts?',
  replaceGuardBody: (drafts: number, kept: number) => `These words need the image engine, so they start a new set. Starting it discards ${countNoun(drafts, 'unkept draft')}.${kept > 0 ? ` ${countNoun(kept, 'already-kept photo')} ${kept === 1 ? 'stays' : 'stay'} saved.` : ''}`,
  replaceGuardConfirm: 'Discard and Continue',
  closeGuardBody: ({ sending, unkeptCount, draftCount = 0, keptCount }: { readonly sending: boolean; readonly unkeptCount: number; /** Every unkept draft, this device's included. */ readonly draftCount?: number; readonly keptCount: number }) => {
    const parts: string[] = [];
    if (sending && unkeptCount > 0) {
      parts.push(`Closing stops the running image engine work and discards ${countNoun(unkeptCount, 'unkept image engine result')}.`);
    } else if (sending) {
      parts.push('Closing stops the running image engine work and discards any in-progress results.');
    } else if (unkeptCount > 0) {
      parts.push(`Closing discards ${countNoun(unkeptCount, 'unkept image engine result')}.`);
    } else {
      parts.push(`Closing discards ${countNoun(draftCount, 'unkept draft')}.`);
    }
    if (keptCount > 0) {
      parts.push(`${countNoun(keptCount, 'already-kept photo')} ${keptCount === 1 ? 'stays' : 'stay'} saved.`);
    } else {
      parts.push('Already-kept photos stay saved.');
    }
    return parts.join(' ');
  },
  stopPreparing: 'Stop',
  needsCheckBadge: 'Check Edges',
  chooseProductBadge: 'Choose the Product',
  scenePhotoBadge: 'Scene Photo',
  chosenProductBadge: 'Chosen Product',
  noteChooseProduct: 'Point to the product to prepare its cutout.',
  noteChooseProductFace: 'This photo may show a person or pet. If it’s a product, point to it to prepare its cutout.',
  noteScenePhoto: 'The background is too busy to find the product. Skip this photo to leave it as is.',
  noteScenePerson: 'This photo may show a person or pet, so no product was cut out. Skip this photo to leave it as is.',
  noteFinderOffline: 'Finding the product needs to load once while you’re online. Connect, then ask again.',
  noteWithSubject: (note: string, subject: string | null) => subject ? `${note} · ${subject}` : note,
  replyNeedsSubject: (ordinals: readonly number[]) =>
    `${ordinals.map(n => `#${n}`).join(', ')} still need a draft before they can be included.`,
  keptBadge: 'Kept',
  skippedBadge: 'Skipped',
  undoneBadge: 'Undone',
  referenceBadge: 'Reference',
  includeCheckboxLabel: (ordinal: number, name: string) => `Include #${ordinal} ${name}`,
  notePreparing: 'Measuring photo…',
  replyMeasuredInstructed: (line: string) => `This project’s Instructions for Ask say “${line}”, so this fix was not started. Change that instruction to use it.`,
  noteMeasuredChanged: 'This photo changed after the check, so it was left as it is. Save any open changes, then check again.',
  noteMeasuredHeldBack: 'Corrected as far as its lightest and darkest parts allow',
  noteStoppedDraft: 'Stopped before this draft was finished. Try again to finish it.',
  noteStoppedNoRetry: 'Stopped before this photo was prepared.',
  noteBackgroundReplaced: (label: string) => `${label} background replaced`,
  noteMatteUncertain: 'Check the edges first.',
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
  noteKeptProject: 'Kept as a new version',
  noteKeptTab: 'Kept in its tab',
  noteKeptTabUnconfirmed: 'Kept in open tab. To undo it, use Edit > Undo in that tab.',
  noteUndone: 'Undone',
  noteKeepUnconfirmed: 'Keep could not be confirmed. Check the photo.',
  noteUndoneEngine: 'Undone. This result can’t be kept again.',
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
  noteCapacityFull: 'Version limit reached — existing versions preserved',
  noteLayersLeftOut: LAYERS_LEFT_OUT_MESSAGE,
  keepSmallerVersion: 'Keep Smaller Version',
  smallerVersionMeaning: (reason: string) => `${reason} Keep Smaller Version saves a copy that fits, as one picture: any layers in the file are merged. The full-size original stays available in Versions; Undo restores it.`,
  deviceSizeLimit: 'This photo is too large for this device. The original is unchanged.',
  noteSaveFailed: 'This version could not be saved. Check the photo in the project, then try again.',
  storageUnavailable: 'Could not check storage on this device. Nothing was kept. Try again.',
  storageBeforeKeep: (fits: number, total: number) => `Storage can safely fit an estimated ${fits} of ${countNoun(total, 'selected photo')}. Nothing was kept. Untick photos or free space in Projects, then try Keep again. Existing versions stay available.`,
  engineNotice: (words: string) => `“${words}” needs the image engine.`,
  engineSharing: 'Nothing leaves this device unless you send it.',
  /** Asked beside open photos, which a project's page is needed for and no engine. */
  matchedInProject: 'Photos are made to match on a project’s page, on this device. Open the project of these photos, or make one from them, and ask there: “make them all look the same”.',
  /** People, cables, reflections: a click or a stroke says which one is meant, so it is one photo's work and needs no engine. */
  takenOutOnePhoto: 'Things are taken out one photo at a time, on this device. Open a photo, ask there (“remove the person”), then click it or paint over it.',
  engineUnavailableInBuild: 'These changes need the image engine, which this build doesn’t include. Try a change the editor can make on this device (brighter, warmer, sharper, white background…)',
  engineCost: (totalPhotos: number, totalFormattedCost: string) =>
    `About ${totalFormattedCost} for ${countNoun(totalPhotos, 'photo')}.`,
  engineEstimateUnavailable: 'A cost estimate is unavailable. Review your spending limit before sending.',
  engineOverBudget: 'The estimated cost for the set is higher than your image engine spending limit for one photo. Choose Review and Send…, then raise it under Limits before sending.',
  openEngineButton: 'Review and Send…',
  runEngine: 'Review and Send…',
  /** Before the session's first send a set has no sharing or limits to reuse, so that send goes with one photo. */
  enginePhotoFirst: 'The first send goes with one photo. Choose it to see its send card. Nothing is sent until you press Send there.',
  enginePhotoLabel: 'Photo to send first',
  enginePhotoOpen: 'Open Photo',
  engineSetOverBudget: 'The estimate exceeds this set’s spending limit. The engine stops starting photos when the next one no longer fits.',
  confirmEngine: 'Send These Photos',
  cancelEngine: 'Cancel',
  engineConcurrency: 'Up to 4 photos at a time. Each step is reserved inside your spending limit before it is sent.',
  engineRecipient: (recipients: string) => `Goes to: ${recipients}.`,
  enginePreviewSharing: 'The model may get your words, photo sizes, the names, places and colors of things in each photo, and previews and close-ups of it.',
  engineNoPreviewSharing: 'The model may get your words, photo sizes and the names, places and colors of things in each photo. Photo previews will not be sent to it.',
  engineImageSharing: 'The image service may receive the photos or crops of them, sometimes with an outline of where to edit, and an instruction based on your words. For a removal, it can name the object and up to three things near it.',
  engineLimit: (amount: string) => `Spending limit: ${amount}.`,
  engineSpend: (reserved: string, spent: string, remaining: string) => `Reserved ${reserved} · Spent ${spent} · Remaining ${remaining}`,
  /** The same line while the engine is the replay stand-in, so its scripted money is never read as a real charge. */
  engineSpendStandIn: (reserved: string, spent: string, remaining: string) => `Stand-in engine, nothing is charged · Reserved ${reserved} · Spent ${spent} · Remaining ${remaining}`,
  engineSpendUnavailable: 'The engine spending status is unavailable.',
  engineAuthorizeWhole: 'Allow Editing This Whole Photo',
  engineAnswerLabel: 'Answer for this photo',
  engineSendAnswer: 'Send Answer',
  engineAllowanceExhausted: 'The remaining spending limit cannot cover the next photo.',
  /** The set's allowance is stopped for good; each line says what happened and what it did to the limit. */
  engineBlockedUnconfirmed: (photos: number, upTo: string) =>
    `${countNoun(Math.max(1, photos), 'photo')} got no clear answer from the image engine and may have cost up to ${upTo}, which counts against your limit. Nothing more was sent.`,
  engineBlockedLate: 'What one request cost was not known in time, so nothing more is sent on this spending limit.',
  engineBlockedOver: 'One request cost more than was set aside for it, so nothing more is sent on this spending limit.',
  engineBlockedLeft: (left: string) => `You can go on with the ${left} that is left. It becomes the new limit.`,
  engineBlockedShort: (left: string) => `The ${left} that is left cannot cover another photo. To send more, raise the image engine’s spending limit under Limits.`,
  engineBlockedRetryHint: 'To send a photo again, press Try Again on it. It may be charged again.',
  engineContinue: (photos: number) => `Continue with ${countNoun(photos, 'Photo')}…`,
  engineEarlierSpend: (upTo: string) => `Up to ${upTo} was counted before you continued.`,
  noteEngineOutcomeUnknown: 'The image engine gave no clear answer, so this photo may have been charged. Try Again sends it again.',
  noteEngineSourceUnreadable: 'This photo changed or couldn’t be read, so the image engine didn’t start on it.',
  noteEngineStartFailed: 'The image engine couldn’t start on this photo.',
  noteWaitingForEngine: 'Waiting for the image engine. Press Review and Send… above to send this photo.',
  noteWaitingWithOwnWords: 'Waiting for the image engine, with the words you changed for this photo.',
  noteEngineDraftReady: 'Made by the image engine. Look at it, then Keep.',
  /** A stopped group's tiles: short, because the group card above says what happened and offers the next step. */
  noteStoppedWithEngine: 'Stopped',
  noteGroupNotSent: 'Not sent',
  noteNotSentYet: 'Not sent to the image engine yet.',
  waitingTurnBadge: 'Waiting',
  noteWaitingTurn: 'Waiting its turn for the image engine. Stop the group to leave it out.',
  groupIncludeLocked: 'Stop the group to include it.',
  groupSkipLocked: 'Stop the group to leave it out.',
  engineIncludeLocked: 'Stop the image engine to include it.',
  retryOne: 'Try Again',
  retryLabel: (ordinal: number, name: string) => `Try #${ordinal} ${name} again with the image engine`,
  retryPrepLabel: (ordinal: number, name: string) => `Try #${ordinal} ${name} again`,
  sendToEngine: 'Send to Image Engine',
  sendToEngineLabel: (ordinal: number, name: string) => `Send #${ordinal} ${name} to the image engine`,
  engineBatchUnavailable: 'The image engine is unavailable for this set. Check its connection and try again.',
  /** Said once, in the conversation; the review's own status is the count below. */
  replyNeedsEngine: (count: number) => `${count === 1 ? 'This photo needs' : 'These photos need'} the image engine. Review the options in the set.`,
  waitingForEngine: (count: number) => `${count} waiting for the image engine`,
  enginePreparingDrafts: 'Preparing drafts with the image engine…',
  noDraft: 'No draft was made.',
  noReusableEdit: ASK_DOCUMENT_COPY.noEditToRepeat,
  replyNoSetCrop: 'Ask can’t turn or crop several photos that way yet. Open one photo to do that. These photos are unchanged.',
  /** A crop or straighten asked for along with a background, a match or an image engine change. */
  replySetCropAlone: 'Ask crops or straightens several photos as a request of its own. Ask for that first, then for the rest. These photos are unchanged.',
  /** A photo a crop or straighten leaves as it is. */
  noteAlreadyShape: 'Already this shape; there is no change to apply.',
  noteNoLine: 'I am not sure this photo is crooked. Open it to level it by hand.',
  /** A crop's place, after the draft's note. */
  noteCropPlacement: { product: 'Centered on the product', 'product-cut': 'The product is larger than this shape, so part of it is cut off', center: 'Centered; no product found for certain' },
  /** A photo whose crop cannot be kept: thrown by Keep and shown on its tile. */
  noteCropRefused: 'A set can’t crop this photo exactly as its draft shows. Open the photo to crop it.',
  replySetTooLarge: (total: number, limit: number, canUseProjectLook: boolean) => canUseProjectLook
    ? `Nothing was prepared: Ask prepares up to ${countNoun(limit, 'photo')} at a time, and this set has ${total}. Select up to ${limit}, or use a project look for all ${total}.`
    : `Nothing was prepared: Ask prepares up to ${countNoun(limit, 'photo')} at a time, and ${total} are open. Close photos until ${limit} or fewer are open.`,
  openProjectLookAction: 'Looks…',
  replyPreparationStopped: 'Draft preparation stopped.',
  replyKeptSet: (kept: number, total: number, leftOut?: readonly { readonly name: string; readonly ordinal?: number; readonly note: string }[]) => {
    const summary = `Kept ${kept} of ${countNoun(total, 'photo')}.`;
    if (kept >= total || !leftOut?.length) return summary;
    const nameCounts = new Map<string, number>();
    for (const photo of leftOut) nameCounts.set(photo.name, (nameCounts.get(photo.name) ?? 0) + 1);
    const byNote = new Map<string, string[]>();
    for (const photo of leftOut) {
      const note = photo.note.trim();
      const label = photo.ordinal !== undefined && (nameCounts.get(photo.name) ?? 0) > 1
        ? `${photo.name} (#${photo.ordinal})` : photo.name;
      const group = byNote.get(note);
      if (group) group.push(label);
      else byNote.set(note, [label]);
    }
    const MAX_REASONS = 3;
    const reasons: string[] = [];
    let hiddenPhotos = 0;
    for (const [note, titles] of byNote) {
      if (reasons.length >= MAX_REASONS) { hiddenPhotos += titles.length; continue; }
      const who = photoNameList(titles);
      const verb = titles.length === 1 ? 'was' : 'were';
      const detail = note ? (/[.?!]$/u.test(note) ? note : `${note}.`) : '';
      reasons.push(detail ? `${who} ${verb} not kept: ${detail}` : `${who} ${verb} not kept.`);
    }
    if (hiddenPhotos > 0) {
      reasons.push(`${countNoun(hiddenPhotos, 'more photo')} ${hiddenPhotos === 1 ? 'was' : 'were'} not kept.`);
    }
    return kept === 0 && total === 1 ? reasons.join(' ') : `${summary} ${reasons.join(' ')}`;
  },
  /** The request's answer once its set closed with drafts nobody kept. */
  replyDiscardedSet: (kept: number, unconfirmed = 0, engineUsed = false) => [
    kept > 0 ? `Kept ${countNoun(kept, 'photo')}. The other drafts were discarded.` : unconfirmed > 0 ? 'Drafts discarded.' : 'Drafts discarded. No photo changed.',
    // A Keep or Undo still being written, or one that never answered, may already be on the photo.
    ...(unconfirmed > 0 ? [`The last change to ${countNoun(unconfirmed, 'photo')} could not be confirmed. Check ${unconfirmed === 1 ? 'it' : 'them'}.`] : []),
    ...(engineUsed ? ['Any image engine cost so far still counts.'] : []),
  ].join(' '),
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
  replyEngineSetAdjustUnavailable: 'These photos are queued for the image engine. Skip or include photos here, or open one photo to adjust it.',
  replyAreaOnOnePhoto: 'Open a photo and mark an area to edit just that part. Your set drafts are still ready.',
  replyKeepUnavailable: 'Choose the ready drafts to keep in this review.',
  replyNewSetPreparing: 'The new set is being prepared. Send that again once it shows.',
  replyChangeInProgress: 'The change in progress has to finish first. Send that again once it’s done.',
  replyRepeatNoPhotos: 'None of those photos are in the project any more, so there’s nothing to try this on.',
  replyRepeatNotStarted: 'The other photos didn’t open. Try the offer again.',
  replyRepeatUnreadable: 'Those words can’t be tried on other photos. Open one and ask there.',
  replyNotUpdated: (ordinals: readonly number[]) =>
    `${photoNumbers(ordinals)} couldn’t be updated. Use Try Again on ${ordinals.length === 1 ? 'that photo' : 'those photos'} to try again.`,
  replyAdjustedTiles: (ordinals: readonly number[], words: string) =>
    `Updated ${photoNumbers(ordinals)} (${words}).`,
  replyKeptUnchanged: (ordinals: readonly number[]) =>
    `${ordinals.map(n => `#${n}`).join(', ')} stay${ordinals.length === 1 ? 's' : ''} as kept. Undo first to change ${ordinals.length === 1 ? 'it' : 'them'}.`,
  replySkippedTiles: (ordinals: readonly number[]) =>
    `Skipped ${photoNumbers(ordinals)}.`,
  replyIncludedTiles: (ordinals: readonly number[]) =>
    `Selected ${ordinals.map(n => `#${n}`).join(', ')} to keep.`,
  replyNothingToUndo: 'There was nothing to undo.',
  replyRequeuedTiles: (ordinals: readonly number[]) =>
    `${ordinals.map(n => `#${n}`).join(', ')} ${ordinals.length === 1 ? 'is' : 'are'} back in the engine queue. Press Review and Send… to send ${ordinals.length === 1 ? 'it' : 'them'}.`,
  replySkippedForEngine: (ordinals: readonly number[]) =>
    `${ordinals.map(n => `#${n}`).join(', ')} ${ordinals.length === 1 ? 'is' : 'are'} skipped and waiting for the image engine, so the words weren’t applied. Include ${ordinals.length === 1 ? 'it' : 'them'} to put ${ordinals.length === 1 ? 'it' : 'them'} back in the engine queue.`,
  replyUndoneTiles: (ordinals: readonly number[]) =>
    `Undid ${ordinals.map(n => `#${n}`).join(', ')} only.`,
  replyClarifyOnce: (phrase: string, candidates: readonly number[], total: number) => {
    const shown = candidates.length > 0 && candidates.length < total
      ? `candidates ${candidates.map(n => `#${n}`).join(', ')} (out of #1–#${total})`
      : `#1–#${total}`;
    return `Which photo do you mean by “${phrase}”? Reply with its number (${shown}).`;
  },
  replyNoneBlurry: (total: number) =>
    `None of the ${countNoun(total, 'photo')} look blurry on this device. Name a photo number (#1–#${total}) to skip one.`,
  replyNoneUncertain: 'Every cutout matte in this set passed edge checks.',
  replyNoPriorFocus: ASK_SET_GRID_COPY.undoByNumber,
  replyOutOfRange: (requested: number, total: number) =>
    `Photo #${requested} is not in this review (#1–#${total}).`,
  /**
   * The one line after a move closed a set that was working or held unkept image engine results. `running` says work
   * was stopped; otherwise only the unkept results went, and "Stopped" would claim a run that had already ended.
   */
  retiredByMove: (reason: AskSetCloseReason, keptCount: number, running: boolean) => {
    const why = reason === 'other-project-page' ? 'you opened another project'
      : reason === 'project-gone' ? 'the project is no longer in your library'
        : reason === 'seated-on-project' ? 'you opened Ask on a project'
          : 'you left this project';
    const base = running
      ? `Stopped the set run because ${why}.`
      : `Closed the set because ${why}. Its unkept image engine results were discarded.`;
    if (keptCount <= 0) return base;
    return `${base} ${countNoun(keptCount, 'kept photo')} ${keptCount === 1 ? 'stays' : 'stay'} saved.`;
  },
};

const MATCH_THE_REST_RE = /^(?:please )?match (?:(?:all )?(?:the )?(?:others?|other photos|rest) (?:to|with) (?:this|it)\b|(?:the )?(?:light|colou?rs?|backgrounds?|sizes?) (?:of|in|on|across) all\b)/iu;
/** Photos that should look like one set: a project's page does it on this device. */
export const isWishForOneSet = (asked: string): boolean => readSetMatchRequest(asked) !== null || MATCH_THE_REST_RE.test(asked.trim());

const TAKE_OUT_RE = /^(?:(?:please|can you|could you) )*(?:(?:remove|erase|delete|get rid of|take (?:out|away)|clean up|clear) \S|take .+ (?:out|away)\b)/iu;
const OTHER_WORK_RE = /\b(?:backgrounds?|backdrops?|replace|put|add|make|change|turn|instead|then)\b/iu;
/** Only taking things out of the photos, with no other work beside it. */
const isWishToTakeOut = (asked: string): boolean => TAKE_OUT_RE.test(asked.trim()) && !OTHER_WORK_RE.test(asked);

/** What to do about a wish that no draft on this device answers, where it needs no engine either; null for the engine's own work. */
export const wayWithoutEngine = (asked: string): string | null =>
  isWishForOneSet(asked) ? ASK_SET_REVIEW_COPY.matchedInProject : isWishToTakeOut(asked) ? ASK_SET_REVIEW_COPY.takenOutOnePhoto : null;

/**
 * The words the set engine runs on: the set's engine step, or, for photos the person sent to the engine one
 * by one, the whole request. Null when nothing is waiting for the engine and the request has no engine step.
 */
export function askSetEngineWords(
  intent: { readonly engineStepWords: string | null; readonly originalText: string; readonly photoOperations?: object },
  tiles: readonly { readonly status: string; readonly skipped: boolean; readonly engineTaskOpen?: boolean }[],
): string | null {
  // Corrections measured here have no words for an engine: null keeps every Run, Retry and Send of such a set from starting.
  if (intent.photoOperations) return null;
  if (intent.engineStepWords) return intent.engineStepWords;
  // A photo whose task an earlier run left open is not waiting for a new run.
  return tiles.some(tile => tile.status === 'needs-engine' && !tile.skipped && !tile.engineTaskOpen) ? intent.originalText.trim() || null : null;
}

/** The longest request, corrections included, the engine takes (`GENERAL_IMAGE_LIMITS.maxGoalCharacters`); a longer one is refused there without a word. */
export const ASK_SET_ENGINE_WORDS_LIMIT = 4000;

/** The request with the person's correction after it, as the engine's own task joins them, so the words shown are the words sent. */
export function askSetCorrectedWords(words: string, correction: string): string {
  return [words.trim(), correction.trim()].filter(Boolean).join('\n');
}

/**
 * What a task that was given `told` still has to be given to hold exactly `words`; '' when it holds them already. Null
 * when it cannot: a task forgets nothing, so words the person took back are gone only once the photo is sent again.
 */
export function askSetWordsAfter(told: string, words: string): string | null {
  const [had, now] = [told.trim(), words.trim()];
  if (now === had) return '';
  return had !== '' && now.startsWith(`${had}\n`) ? now.slice(had.length + 1).trim() : null;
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
