import type { CreativePartnerSourceRefusalDetailV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import type { CreativeAssignmentAssessmentV1, CreativeAssignmentDecisionKindV1, CreativeAssignmentInvolvementV1, CreativeAssignmentRefusalV1, CreativeAssignmentSupportV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { countNoun } from '@/lib/shell/copyFormat';
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { describeImageEngineFallback } from '@/lib/automation/agent/creativePartner/imageEngineFallbackCopy';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { CreativeAssignmentPropertyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import type { AskRequestDraftRefusal } from './askPresentationTypes';
import type { LayerFromAreaRefusalV1 } from '@/ui/canvas/agent/creativePartnerLayerFromArea';

/** Ask controls are 28 px with an 8 px radius at a fine pointer; touch keeps the 44 px floor. */
export const ASK_CONTROL_CLASS = 'focus-ring inline-flex min-h-7 min-w-7 items-center justify-center rounded border border-border bg-panel px-3 py-1 text-[12px] leading-4 text-primary transition-colors duration-150 hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11';
/**
 * ASKTOUR: a row in More Options. Menu-style (left-aligned, no border until hover) so a list of launchers reads as a
 * menu, one height, instead of a stack of same-weight buttons; 28 px at a fine pointer, 44 px at a coarse one.
 */
export const ASK_MENU_ROW_CLASS = 'focus-ring flex min-h-7 w-full items-center justify-start rounded-[8px] border border-transparent bg-transparent px-2 py-1 text-left text-[12px] leading-4 text-primary transition-colors duration-150 hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 [@media(pointer:coarse)]:min-h-11';
/** A row's reason or meaning, attached directly under its label. */
export const ASK_MENU_ROW_NOTE_CLASS = 'px-2 text-[11px] leading-4 text-secondary';
export const ASK_PRIMARY_CLASS = 'focus-ring ask-focus-ring inline-flex min-h-7 min-w-7 items-center justify-center rounded border border-ask-action bg-ask-action px-3 py-1 text-[12px] font-medium leading-4 text-on-ask-action transition-colors duration-150 hover:bg-ask-action-hover disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11';

const formatEngineRequest = (request: string): string => request.trim().replace(/\s+/g, ' ');

/** “text”, “lettering” and plurals take no article; a countable mark takes “a” or “an”. */
function withArticle(noun: string): string {
  if (/^(?:text|lettering|writing|words)$|s$/u.test(noun)) return noun;
  return `${/^[aeiou]/u.test(noun) ? 'an' : 'a'} ${noun}`;
}

export const ASK_COPY = Object.freeze({
  /** Chip title for engine starters while the image route is open: the engine may finish them without an image call. */
  starterMayUsePaid: 'May use paid image generation',
  /** Chip title for starters that always use the image service. */
  starterUsesPaid: 'Uses paid image generation',
  photoEditsOnly: 'I can help with photo edits.',
  requestNotApplied: (reason: string) => `I didn’t apply that. ${reason} The draft you see is still ready to keep; try another request to change it.`,
  previousDraftStillReady: 'I couldn’t show the latest change. Your earlier draft is still on the photo and ready to keep.',
  discarded: 'Discarded',
  engineDisconnected: 'Connect the optional image engine to try this change.',
  enginePromptForRequest: (request: string) => {
    const fallback = describeImageEngineFallback(request);
    const words = formatEngineRequest(request);
    const next = 'The image engine will take a few minutes, and nothing is sent until you choose.';
    if (fallback) return `${words ? `“${words}”. ` : ''}${fallback} ${next}`;
    return words
      ? `The optional image engine can try “${words}”. ${next}`
      : `The optional image engine can try this change. ${next}`;
  },
  engineOneLineLink: (request: string) => {
    const words = formatEngineRequest(request);
    return words
      ? `Try “${words}” with the image engine…`
      : 'Try this with the image engine…';
  },
  connectEngine: 'Set Up Image Engine… (needs Docker)',
  onDeviceVersion: (draft: string | null) => draft ? `On-device version: ${draft.charAt(0).toLowerCase()}${draft.slice(1)}` : 'This is the on-device version.',
  extended: 'Extended on this device: the new space is filled from the photo’s own edges. Undo takes it back.',
  extendUnavailable: 'Ask could not extend this photo here. Canvas Size can enlarge it by hand.',
  clickSpot: 'Click each spot you want to heal, then choose Keep.',
  spotsMarked: (count: number) => countNoun(count, 'spot') + ' marked.',
  spotLimitReached: (count: number) => countNoun(count, 'spot') + ' marked. Keep this draft or remove the last mark.',
  spotsRefused: (count: number) => 'I couldn’t heal ' + countNoun(count, 'spot') + '. Remove the last mark or start over.',
  spotPreviewUnavailable: 'The repair preview is unavailable. Try again in the full photo view.',
  spotsUnchanged: 'No visible repair to keep. Try moving the mark or adjusting the brush size.',
  spotsRepaired: (count: number) => countNoun(count, 'spot') + ' repaired.',
  removeLastSpot: 'Remove Last Mark',
  spotCanvas: {
    repairName: 'Heal Spots',
    spotName: (n: number) => 'Spot ' + n.toString(),
    presentation: {
      visualLabel: 'Spot heal draft',
      announceShown: 'Spot heal draft on the photo.',
      announceCleared: '',
    },
  },
  editorTools: 'You do this one by hand with the editor’s tool.',
  editorToolsAlternative: 'Or use the editor’s tool',
  editorToolApplied: (title: string) => `${title} applied.`,
  title: 'Ask', conversation: 'Conversation', context: 'Context', activity: 'Activity', series: 'Series',
  bodyNavigation: 'Ask views', returnToConversation: 'Back to Conversation',
  /** One name for an area however it was marked (selection, Point, Brush, reviewed area): the chip says "This area". */
  selectedArea: 'This Area',
  keepToSelectedArea: 'Keep It to This Area',
  wholePhoto: 'This Photo', reviewedArea: 'This Area', noPhoto: 'No Photo Yet',
  useWholePhoto: 'Use Whole Photo',
  /** A request refused with an area marked: never "mark the area" again. The chips after it work in the area. */
  areaCannot: 'I can’t do that in this area yet. These work here:', areaRefusalStarters: 'Works in this area',
  showPanels: 'Show Panels', hidePanels: 'Hide Panels',
  source: 'Photo', showEditorPanels: 'Show Editor Panels', openAsk: 'Open Ask',
  viewPhoto: 'View Photo', close: 'Close Ask',
  moreOptions: 'More Options',
  optionGroups: { request: 'This request', reuse: 'Reuse', engine: 'How Ask runs' },
  dropPhoto: 'Open or drop a photo. Ask previews a draft; Keep applies it.',
  starters: 'Starting points', moreMoods: 'More Starting Points',
  firstScreen: 'Describe a change, or pick one below. Nothing changes until you Keep.',
  areaStarters: 'What should change here? Nothing changes until you Keep.',
  subjectBackground: 'Subject and background', withEngine: 'With the image engine',
  followUpHint: 'Try: more · less · undo that · with grain',
  quickEditsCan: 'Try a starting point, or describe another change.',
  // UX14 A: the photo, not the request, is what the quick edits refused, and the answer is what to do to the photo.
  quickEditsNeedOpaque: 'This photo has transparent areas. Add a filled background, choose Flatten Image, then ask again.',
  sendToEngine: 'Send to the Engine', engineCanMeaning: 'The engine edits the photo as you see it.',
  engineReply: 'The image engine can try this change from your words.',
  openInEngine: 'Open in the Engine',
  help: 'What Ask can do here', photoPreviewAlt: (name: string) => `Your photo: ${name}`, trySample: 'Try a Sample',
  markArea: 'Mark Area',
  brushAreaOnPhoto: 'Brush on Photo',
  brushOverLettering: 'Brush Over Lettering',
  pointSubjectOnPhoto: 'Click Subject on Photo',
  pointSubjectPrompt: 'Click the subject you want to protect.',
  pointAtLightingArea: 'Point to Area',
  pointAtLightingAreaHint: 'Click a neutral surface under the light you want to correct.',
  retouchTools: (target: string, engine: boolean) => engine
    ? `To remove the ${target}, use Healing Brush or Clone, or try the optional image engine.`
    : `To remove the ${target}, use Healing Brush or Clone.`,
  areaRetouchTools: (engine: boolean) => engine
    ? 'Try Healing Brush or Clone, or the optional image engine.'
    : 'Try Healing Brush or Clone.',
  markRemovalDeclined: (target: string) => `I couldn’t isolate the ${target} on a plain background.`,
  markedAreaRemovalDeclined: 'Couldn’t separate this area from what’s around it, so nothing changed.',
  markRemovalScope: (target: string) => `I can remove ${withArticle(target)} on this device when it’s separate from the subject on a plain background.`,
  markRemovalUnavailable: (target: string) => `I can’t prepare a removal for the ${target} in this photo on this device.`,
  matchNoPeers: (project: string | null) => project
    ? `I couldn’t find comparable photos in “${project}”. This photo stayed as it was.`
    : 'I couldn’t find comparable photos among the open photos. This photo stayed as it was.',
  matchPeerGroup: (group: string, project: string | null) => project
    ? `the “${group}” photos in “${project}”` : `the other open “${group}” photos`,
  matchAlready: (peers: string) => `No adjustment was needed to match ${peers}.`,
  matchLimited: (peers: string) => `I couldn’t make a safe adjustment to match ${peers}. This photo stayed as it was.`,
  matchDraft: (axes: readonly string[], peers: string) =>
    `Adjusted ${axes.length > 2 ? `${axes.slice(0, -1).join(', ')} and ${axes.at(-1)}` : axes.join(' and ')} to match ${peers}.`,
  initialLabel: 'Describe a change…', correctionLabel: 'What would you change next?',
  submit: 'Show Me', submitEngine: 'Send to Engine', steer: 'Change Direction', answer: 'Reply',
  writeReply: 'Write a Reply',
  /** Under a failed request: send the same words again, or put them back in the box to reword. */
  tryAgain: 'Try Again', editWords: 'Edit Words',
  answersWaitForWords: 'Send or clear your words to use these answers.',
  useAsDraft: 'Use as Draft', reviewReplacement: 'Review Replacement…',
  reviewReplacementMeaning: 'Review this request before replacing your unsent words.',
  clearUnsentWords: 'Clear Unsent Words', latestRequest: 'Latest Request',
  tryRevision: 'Try This Revision',
  revisionDetail: 'Try the unfinished part again. This result stays here.',
  shortcut: 'Shift+Enter for a new line',
  writeRequest: 'Describe a change before sending',
  noSource: 'Open or create a document to preview an edit', openPhoto: 'Open Photo…', createDocument: 'New Canvas',
  noSourceDraft: 'Open a photo, then send these words.',
  /** The open photo is being read for a request already sent; never said as "no photo". */
  checkingPhoto: 'Checking this photo…',
  /** The quiet key line over the draft bar while the keyboard is on it; `hold` goes before the Before key. */
  draftKeysHold: 'hold', draftKeysEscape: 'Esc',
  readyToAdmit: 'Send your request to start on this photo.',
  interpretation: 'What I Understood', assistant: 'Ask',
  remaining: 'Still to Address', partial: 'Partial Draft', keepPartial: 'Keep Supported Changes',
  withdraw: 'Remove',
  draftPreview: 'Draft Preview',
  fullSizeDraft: 'Full-Size Draft', checkingDraft: 'Checking the draft…', readyNext: 'What next?',
  progressiveShown: 'Your draft is showing while it is checked.',
  export: 'Export…', exportPng: 'Export PNG…', exportUnavailable: `Export could not open. Try File → ${EXPORT_IMAGE_COPY.title}.`,
  kept: 'Kept', keptPartial: 'Kept Supported Changes', keptReceipt: 'Kept.', undoKeep: 'Undo',
  keep: 'Keep',
  noDraftToKeep: 'Make a draft first, then keep the result you want.',
  keepPartialDetail: 'Keep applies these edits in one step. Unfinished parts stay listed.',
  keeping: 'Keeping this draft…', keepQueued: 'Keeping this edit. Your next direction is ready.',
  successorBlocked: 'Your next words are saved. Resolve this issue to continue.',
  stop: 'Stop', stopping: 'Stopping…', resume: 'Continue',
  sourceChanged: 'The photo changed. Your words are kept.',
  reconcile: 'Continue From This Photo', recovery: 'The last change could not be confirmed. Review the known outcome before continuing.',
  sourceUnavailable: 'Return to this photo or choose another one.',
  contextUnavailable: 'No project details yet.',
  activityUnavailable: 'No activity yet.',
  seriesUnavailable: 'No series yet.',
  decisionUnavailable: 'Your request and draft are saved. This review is not ready.',
  clarification: (words: string, onDraft = false) => !words ? 'What change would you like to make to this photo?'
    : onDraft ? `How would you like to revise “${words}”?`
    : `What change did you have in mind for “${words}”?`,
  constraintQuestion: (words: readonly string[]) => words.length > 0
    ? `Which direction should this draft follow? ${words.map(text => `“${text}”`).join(' or ')}`
    : 'Which requirement should this draft follow?',
  partsQuestion: (parts: readonly string[], starters: readonly string[]) => `This asks for ${parts.length.toString()} changes: ${parts.map(part => `“${part}”`).join(', ')}. ${starters.length === 0
    ? 'Say each one in a few words, one at a time.'
    : starters.length === parts.length ? `Quick edits can make them as ${starters.join(' and ')}.` : `Quick edits can make ${starters.join(' and ')}; say the rest in a few words.`}`,
  partsBoth: (count: number) => count === 2 ? 'Do Both' : `Do All ${count.toString()}`,
  temperatureQuestion: 'Would you like the photo warmer or cooler?',
  warmerAnswer: { label: 'Warmer', words: 'Make it warmer' },
  coolerAnswer: { label: 'Cooler', words: 'Make it cooler' },
  brightnessQuestion: 'Would you like the photo brighter or darker?',
  brighterAnswer: { label: 'Brighter', words: 'Make it brighter' },
  darkerAnswer: { label: 'Darker', words: 'Make it darker' },
  setRequestAside: 'Set It Aside',
  requestSetAside: 'Set aside.',
  discardQuestionedDraft: 'Discard Draft',
  answerInAsk: 'Answer in Ask',
  noChange: 'This request needs no change. Your photo stays as it is.',
  noChangeAction: 'Use Current Photo',
  pendingMode: 'Applies after this step', involvement: 'How Ask Works With You',
  finishMeaning: 'Prepares a draft; Keep applies it.',
  failedAction: 'Your words are saved. Check the photo, then try again.',
  staleDraft: 'These words refer to an earlier view. Review it before sending.',
  useCurrentDraft: 'Use on Current Draft',
  // MAGIC1 A1: the bar over the photo, and Ask's own line in the conversation.
  draftSteps: 'Draft Steps',
  protectBeforeDraft: (request: string) => `I need to know how to protect this part before drafting: “${request}”.`,
  compoundEngineReason: 'These edits need the image engine. Review what to send before starting.',
  compoundKeepFirst: 'Keep the draft to include these changes in the photo you send.',
  compoundUpscale: 'Open On-Device Upscale…',
  compoundUpscaleReason: 'Upscale runs separately on the photo you have kept.',
  draftMoreParts: (count: number) => `…and ${count.toString()} more`,
  seamLoupe: 'Inspect Edges at 1:1',
  seamLoupeShort: '1:1',
  seamLoupeTip: 'Zoom 1:1',
  seamLoupeRegion: '1:1 Before and After loupe',
  seamLoupeLoading: 'Finding edges to inspect…',
  seamLoupeEmpty: 'No edge change to inspect.',
  seamLoupeBefore: 'Original edge at 1:1',
  seamLoupeAfter: 'Draft edge at 1:1',
  seamLoupeBeforeTab: 'Before',
  seamLoupeAfterTab: 'After',
  seamLoupeClose: 'Close 1:1 loupe',
  draftVersionGroup: 'Draft version',
  zeroOutsideBadge: '0 pixels changed outside',
  draftBar: 'Draft on your photo', before: 'Before', holdBefore: 'Hold to See Before', discard: 'Discard', checking: 'Checking…',
  keys: 'Keys',
  beforeHeld: 'Showing the photo before this draft. Release to keep it.', beforeShown: 'The photo before this draft',
  replyUndone: 'Undone. The photo is back to how it was.',
  // MAGIC1 A2: strength on the bar, and the likely next words after a draft.
  strength: 'Strength', strengthDown: 'Less Strength', strengthUp: 'More Strength',
  strengthOf: (look: string) => `Strength: ${look}`,
  strengthValue: (percent: number) => `${percent.toString()}%`,
  straightenAngle: 'Straighten Angle',
  straightenLess: 'Less Angle',
  straightenMore: 'More Angle',
  cropDraftFrame: (aw: number, ah: number, x: number, y: number) => aw > 0 && ah > 0
    ? `Draft ${aw.toString()}:${ah.toString()} crop frame at ${x.toString()}, ${y.toString()} — drag or use Arrow keys to reposition`
    : `Draft crop frame at ${x.toString()}, ${y.toString()} — drag or use Arrow keys to reposition`,
  cropDraftDragHint: 'Drag to reposition crop before Keep',
  samePhoto: 'Your photo is back to how it was. Nothing to keep.', followUps: 'Next words',
});

export const ASK_REQUEST_DRAFT_REFUSAL_COPY: Readonly<Record<AskRequestDraftRefusal, string>> = {
  'unsent-words': 'Send or clear your words before using an earlier request.',
  'checking-source': 'Wait for the photo check, then use an earlier request.',
  'pending-ingress': 'Use the waiting draft before choosing an earlier request.',
  composing: 'Finish typing, then try again',
  unavailable: 'This request can’t be used as a draft here.',
};

export function askRequestLabel(ordinal: number): string {
  return `Request ${ordinal.toString()}`;
}

export function askUseRequestLabel(ordinal: number): string {
  return `${ASK_COPY.useAsDraft}: ${askRequestLabel(ordinal)}`;
}

export function askReviewRequestReplacementLabel(ordinal: number): string {
  return `${ASK_COPY.reviewReplacement}: ${askRequestLabel(ordinal)}`;
}

export const ASK_MODE_COPY: Readonly<Record<CreativeAssignmentInvolvementV1, Readonly<{ label: string; description: string }>>> = {
  guide: { label: 'Guide Me', description: 'Help me make the important decisions.' },
  collaborate: { label: 'Work With Me', description: 'Do the work and ask me at key choices.' },
  'finish-draft': { label: 'Finish for Me', description: 'Prepare your best editable result for me to keep.' },
};

/** Why “lift this” / “duplicate this” was refused before its draft, and what to do instead (ADR 0231). */
export const ASK_LAYER_FROM_AREA_REFUSAL_COPY: Readonly<Record<LayerFromAreaRefusalV1, string>> = {
  'photo-layer': 'I can only put an area on its own layer from a plain photo layer at the bottom of Layers; use Flatten Image first, then ask again.',
  'photo-effects': 'The photo layer has an effect that blurs or sharpens across pixels, so a copied area would not look the same; use Flatten Image first, then ask again.',
  'clipped-above': 'The layer above the photo is clipped to it, so a new layer in between would change the picture; turn off its clipping or use Flatten Image first.',
  'see-through-copy': 'This area is partly see-through, so a copy over it would look more solid; ask to lift it instead.',
};

export const ASK_REFUSAL_COPY: Readonly<Record<CreativeAssignmentRefusalV1, string>> = {
  'invalid-input': 'Review your request before sending it.',
  unsupported: 'Ask can’t make part of this change yet. Try a starting point.',
  'mark-removal-not-isolated': 'I couldn’t isolate the mark on a plain background.',
  'mask-hides-photo': 'The mask on this photo hides part of it, so Ask can only change its look, crop it or turn it. Choose Apply Layer Mask, then ask again.',
  'turn-hides-backdrop': 'Ask can’t turn a photo with a see-through background and add a vignette, grain or pixel pattern in one step. Turn it and Keep, then ask for the look.',
  'needs-source': ASK_COPY.noSource,
  'needs-target': 'Choose and review an area for this part of your request.',
  'needs-clarification': 'A detail in your request needs your answer.',
  'stale-source': ASK_COPY.sourceChanged,
  'stale-attempt': 'The work changed. Review this draft before continuing.',
  'stale-frame': 'The displayed draft is no longer current. Review the current draft before keeping it.',
  'stale-region': 'Review this area again on the current photo.',
  'stale-context': 'The saved context this draft used changed, so the draft was withdrawn. Your words are kept.',
  'ownership-changed': 'Your photo changed. Continue from the photo you see now.',
  'proof-unavailable': 'The full-size draft is still being checked. Keep is ready when that finishes.',
  capacity: 'This draft already holds as many separate adjustments as one preview can carry. Keep this draft first, then ask for the next change.',
  // The clause budget is a per-request limit on simultaneous changes, distinct from the draft adjustment ceiling.
  'clause-budget': 'This asks for more changes than one request can carry. Send the rest in a follow-up.',
  cancelled: 'Cancelled. Your request is saved.',
  busy: 'Still working. You can go on when this step finishes.',
  'permission-required': 'Review what will be shared before using a model.',
  'allowance-exhausted': 'This sharing agreement’s limits have been used. Review the retained result before continuing.',
  'provider-unavailable': 'The model Ask uses isn’t responding. Your request and draft are saved; try again in a moment.',
  'recovery-required': ASK_COPY.recovery,
  'publication-refused': 'This draft could not be kept. Review the current photo before continuing.',
  'invalid-plan': 'I couldn’t turn this request into an edit I can check. Try saying it another way.',
  'internal-failure': 'Something went wrong while preparing this edit. Try again.',
};

/** A request refused on an open draft names a reason a person can act on after saying the earlier draft is still there. */
export const askPreviousDraftLine = (reason: CreativeAssignmentRefusalV1 | null | undefined): string => reason === 'mask-hides-photo' || reason === 'turn-hides-backdrop'
  ? `${ASK_COPY.previousDraftStillReady} ${ASK_REFUSAL_COPY[reason]}` : ASK_COPY.previousDraftStillReady;

export const ASK_DECISION_COPY: Readonly<Record<CreativeAssignmentDecisionKindV1, string>> = {
  'revision-choice': 'Try Another Revision',
  demonstration: 'Review This Edit',
  'meaningful-local': 'Choose a Direction', taste: 'Choose a Direction', clarification: 'One Detail to Resolve',
  permission: 'Review Sharing', target: 'Review the Area', constraint: 'Choose One',
  'keep-review': 'Review This Draft', partial: ASK_COPY.partial, 'no-change': 'No Change Recommended', recovery: 'Review Required',
};

export const ASK_SUPPORT_COPY: Readonly<Record<CreativeAssignmentSupportV1, string>> = {
  executable: 'Supported change', 'needs-target': 'Needs a reviewed area', 'needs-clarification': 'Needs your answer',
  guided: 'Needs another editing workflow', unsupported: 'Not supported here yet', 'already-satisfied': 'Already satisfied',
};
export const ASK_ASSESSMENT_COPY: Readonly<Record<CreativeAssignmentAssessmentV1, string>> = {
  unattempted: 'Not checked yet', 'mechanically-verified': 'Edit verified', 'visually-supported': 'The previews of your photo support this',
  'human-confirmed': 'Confirmed by you',
  'needs-human-judgment': 'Needs your judgment', contradicted: 'This requirement was not met', unserved: 'Not completed',
};

export const ASK_ANNOUNCEMENT_COPY: Readonly<Record<NonNullable<CreativeAssignmentViewV1['announcement']>['code'], string>> = {
  idle: 'Ready for your request.', working: 'Working on your draft.', 'draft-ready': 'The full-size draft is ready to review.',
  'choice-required': 'Your choice is needed.', paused: 'Work paused.', stopped: 'Work stopped. Review any edit already kept.',
  committed: 'The edit was kept. You can undo it in History.', partial: 'A partial draft is ready. Some parts of your request remain unmet.',
  'clause-withdrawn': 'That part of your request was withdrawn. Everything else is unchanged.',
  'source-changed': ASK_COPY.sourceChanged, 'recovery-required': ASK_COPY.recovery,
};

export function askStageCopy(view: CreativeAssignmentViewV1): string {
  if (view.publication === 'uncertain') return ASK_COPY.recovery;
  if (view.publication === 'committing') return view.successor ? ASK_COPY.keepQueued : ASK_COPY.keeping;
  if (view.sourceStatus === 'changed') return ASK_COPY.sourceChanged;
  if (!view.source) return ASK_COPY.noSource;
  if (view.sourceStatus === 'unavailable') return ASK_COPY.sourceUnavailable;
  const phases: Readonly<Record<CreativeAssignmentViewV1['execution'], string>> = {
    idle: view.presentation === 'progressive-draft' ? ASK_COPY.draftPreview : view.presentation === 'exact-draft' ? ASK_COPY.fullSizeDraft : ASK_COPY.readyNext,
    interpreting: 'Reading your request…', proposing: 'Choosing a direction…', rendering: 'Making your draft…',
    evaluating: ASK_COPY.checkingDraft, 'awaiting-choice': 'Your choice is needed below.', 'pause-requested': 'Pausing after this step…',
    paused: `Paused. Choose ${ASK_COPY.resume} to carry on.`, stopping: ASK_COPY.stopping, stopped: `Stopped. Type a new request, or choose ${ASK_COPY.resume} to pick up where you left off.`,
  };
  return phases[view.execution];
}

/**
 * Why Ask refused. Stop reports itself as the refusal `cancelled`, and Keep is refused with the same word until Continue,
 * so while stopped the reason is the stage line, which says what can be done next.
 */
export function askRefusalLine(view: CreativeAssignmentViewV1, reason: CreativeAssignmentRefusalV1): string {
  return reason === 'cancelled' && askIsStopped(view) ? askStageCopy(view) : ASK_REFUSAL_COPY[reason];
}

export function askIsStopped(view: CreativeAssignmentViewV1): boolean {
  return view.execution === 'stopping' || view.execution === 'stopped';
}

export function askUnavailableFollowUpHint(view: CreativeAssignmentViewV1): string | null {
  const reply = view.reply;
  if (view.refusal !== 'needs-clarification' || reply?.kind !== 'hint') return null;
  return reply.reason === 'nothing-to-undo' || reply.reason === 'already-kept' || reply.reason === 'no-last-change'
    ? reply.text : null;
}

/**
 * The canvas strip's one sentence, which differs from the column's only in what
 * the strip can know. `askStageCopy` answers `ASK_COPY.noSource` for any view
 * without a bound source — correct when nothing is open, an untruth while the
 * person is looking at their photo, because what is missing then is an Ask
 * source, not a document. The column already ships the honest alternative
 * behind its richer `unboundAdmission` rule, which also weighs the composer and
 * Submit; the strip has neither, so an open photo Ask has not captured yet is
 * simply ready to be checked. A runtime refusal still outranks both: it is the
 * runtime's own statement about this exact request.
 */
export function askCanvasStatusLine(view: CreativeAssignmentViewV1, canAdmitCurrentPhoto: boolean): string {
  if (view.decision?.kind === 'constraint') {
    const ids = view.decision.clauseIds;
    return ASK_COPY.constraintQuestion(view.brief?.clauses.filter(clause => ids.includes(clause.clauseId)).map(clause => clause.wording) ?? []);
  }
  if (view.refusal === 'needs-clarification' || view.decision?.kind === 'clarification') {
    const followUpHint = askUnavailableFollowUpHint(view);
    if (followUpHint !== null && view.decision?.kind !== 'clarification') return followUpHint;
    return ASK_COPY.clarification(view.brief?.clauses.find(clause => clause.support === 'needs-clarification')?.wording ?? view.brief?.originalText ?? '',
      view.currentDraft !== null);
  }
  if (view.refusal) return askRefusalLine(view, view.refusal);
  if (!view.source && canAdmitCurrentPhoto) return ASK_COPY.readyToAdmit;
  return askStageCopy(view);
}

/**
 * CP1 §8 / R70: whether the *kept* result is Partial. "Partial Draft" is the disposition the
 * runtime reported for one request, never a count of the clauses on screen — a clause carried in
 * from an earlier submission stays listed without making this result partial.
 *
 * Before Keep the runtime states that disposition in `view.decision`. Keep clears the decision, so
 * the kept receipt reads the runtime's own settled announcement instead: `publication-settled`
 * computes it from the brief and already excludes carried clauses. The UI cannot honestly
 * re-derive it, because it cannot tell a carried clause from a current one.
 */
export function askKeptPartial(view: CreativeAssignmentViewV1): boolean {
  return view.publication === 'committed' && view.announcement?.code === 'partial';
}

/**
 * CP1 §5: the accessible name of a Withdraw control names the clause it drops, so a person
 * choosing between several of them is never asked to withdraw an unidentified "part". It opens
 * with the visible label, so the visible name stays a prefix of the accessible one.
 */
export function askWithdrawLabel(wording: string): string {
  return `${ASK_COPY.withdraw}: ${wording}`;
}

export function askCharacterCount(length: number, limit: number): string {
  return `${length.toString()} / ${limit.toString()}`;
}

/** The send button's tooltip carries the keyboard hint, so the composer needs no hint line of its own. */
export function askSendTooltip(keyTitle: string): string {
  return `${keyTitle}. ${ASK_COPY.shortcut}`;
}

/**
 * The composer field's name, in one place.
 *
 * `AskComposer` renders it twice — as the visible `<label>` and as the
 * textarea's own `aria-label` — so the field keeps a name no matter what the
 * chrome does with the visible line, and rule 12's identifier comparison sees
 * one constant with two readers rather than two strings that can drift.
 */
export function askComposerLabel(continuation: boolean): string {
  return continuation ? ASK_COPY.correctionLabel : ASK_COPY.initialLabel;
}

/** First-request wording; local chips draft on click and engine chips open a send card. */
export type AskStarter = Readonly<{ id: string; label: string; text: string; group?: 'fixes' | 'moods' | 'finishing' | 'background'; property?: CreativeAssignmentPropertyV1; look?: string; paid?: true }>;

/**
 * Requests Ask's own on-device edits serve, word for word. A starter must never lead to a refusal, so the policy test
 * runs each one through the on-device interpreter.
 */
export const ASK_STARTERS: readonly AskStarter[] = Object.freeze([
  { id: 'enhance', label: 'Enhance', text: 'enhance', group: 'fixes' },
  { id: 'brighter', label: 'Brighter', text: 'Make it brighter', group: 'fixes', property: 'exposure' },
  { id: 'warmer', label: 'Warmer', text: 'Make it warmer', group: 'fixes', property: 'temperature' },
  { id: 'contrast', label: 'More contrast', text: 'Increase contrast', group: 'fixes', property: 'contrast' },
  { id: 'golden-hour', label: 'Golden hour', text: 'golden hour', group: 'moods', property: 'goldenHour' },
  { id: 'noir', label: 'Noir', text: 'noir', group: 'moods', property: 'noir' },
  { id: 'cinematic', label: 'Cinematic', text: 'cinematic', group: 'moods', property: 'cinematic' },
  { id: 'pastel', label: 'Pastel', text: 'pastel', group: 'moods', property: 'pastel' },
  { id: 'vignette', label: 'Vignette', text: 'vignette', group: 'finishing', property: 'vignette' },
  { id: 'grain', label: 'Grain', text: 'grain', group: 'finishing', property: 'grain' },
  { id: 'glow', label: 'Glow', text: 'glow', group: 'finishing', property: 'glow' },
  { id: 'sepia', label: 'Sepia', text: 'sepia', group: 'finishing', property: 'sepia' },
]);

const ASK_SET_STARTER_IDS: readonly string[] = ['warmer', 'brighter', 'contrast', 'golden-hour', 'cinematic', 'noir'];

/** A starter whose words end open ("Remove ", "Recolor the product to ") is written into the box, never sent as it stands. */
export const isOpenEndedStarter = (text: string): boolean => /(?:…|\.\.\.|\s)$/u.test(text)
  || /\b(?:to|with|of|from|in|on|at|into|for|by|onto|under|over)$/iu.test(text.trim());

/** Marks engine chips so they read apart from on-device ones; the paid badge is separate. */
export const ASK_ENGINE_GLYPH = '✦';

/**
 * Starting points offered when Ask covers a set of project photos and no single photo. Each one's words compile to
 * on-device work for every photo in the set: a white background from each photo's own cutout, the others as direct
 * adjustments. `enhance` is left out because a set reads it as an image-engine step. The first three are shown as
 * picture tiles; the rest as a row of words.
 */
export const ASK_SET_STARTERS: readonly AskStarter[] = Object.freeze([
  Object.freeze({ id: 'set-white-background', label: 'White background', text: 'Put them on a white background', group: 'background' as const }),
  ...ASK_SET_STARTER_IDS.map(id => ASK_STARTERS.find(starter => starter.id === id)!),
]);
export const ASK_SET_TILE_STARTER_COUNT = 3;

/**
 * Shop-relevant starting points for sets of plain-background product photos.
 * Each starter compiles to an on-device draft without the image engine; "Straighten" is omitted
 * because set-wide straightening has no on-device tilt solver in the default build.
 */
export const ASK_SHOP_SET_STARTERS: readonly AskStarter[] = Object.freeze([
  Object.freeze({ id: 'set-white-background', label: 'White background', text: 'Put them on a white background', group: 'background' as const }),
  Object.freeze({ id: 'set-even-lighting', label: 'Even out the lighting', text: 'Even out the lighting', group: 'fixes' as const }),
  Object.freeze({ id: 'set-sharper', label: 'Sharper', text: 'Make them sharper', group: 'fixes' as const, property: 'sharpen' as const }),
]);

export const ASK_SUBJECT_STARTERS: readonly AskStarter[] = Object.freeze([
  { id: 'subject-white-background', label: 'White background', text: 'make the background pure white', group: 'background' },
  { id: 'blur-background', label: 'Blur background', text: 'Blur the background', group: 'background' },
  { id: 'darken-background', label: 'Darken background', text: 'Darken the background', group: 'background' },
  { id: 'colour-pop', label: 'Colour pop', text: 'Colour pop', group: 'background' },
]);

export const ASK_MORE_MOODS: readonly AskStarter[] = Object.freeze([
  { id: 'vintage', label: 'Vintage', text: 'vintage', property: 'vintage' },
  { id: 'night', label: 'Night look', text: 'night look', property: 'night' },
  { id: 'high-key', label: 'High key', text: 'high key', property: 'highKey' },
  { id: 'low-key', label: 'Low key', text: 'low key', property: 'lowKey' },
  { id: 'winter', label: 'Winter', text: 'winter', property: 'winter' },
  { id: 'autumn', label: 'Autumn', text: 'autumn', property: 'autumn' },
  { id: 'moody', label: 'Moody', text: 'moody', property: 'moody' },
  { id: 'matte-fade', label: 'Matte Fade', text: 'matte fade', look: 'matte fade' },
]);

/**
 * MAGIC1 A2: the likely next words after a draft. A chip sends its words through the box's own path, so what it does is
 * exactly what typing them does (the language lane's follow-up reader decides).
 */
export const ASK_FOLLOW_UPS: readonly AskStarter[] = Object.freeze([
  Object.freeze({ id: 'more', label: 'A bit more', text: 'A bit more' }),
  Object.freeze({ id: 'less', label: 'A bit less', text: 'A bit less' }),
  Object.freeze({ id: 'undo', label: 'Undo that', text: 'Undo that' }),
]);

export const ASK_CROP_FOLLOW_UPS: readonly AskStarter[] = Object.freeze([
  Object.freeze({ id: 'tighter', label: 'A bit tighter', text: 'A bit tighter' }),
  Object.freeze({ id: 'wider', label: 'Wider', text: 'Wider' }),
  Object.freeze({ id: 'landscape', label: 'Make it landscape', text: 'Make it landscape' }),
  Object.freeze({ id: 'undo', label: 'Undo that', text: 'Undo that' }),
]);

/** Requests for the image engine; offered only while it is connected, because the on-device edits cannot serve them. */
export const ASK_ENGINE_STARTERS: readonly AskStarter[] = Object.freeze([
  Object.freeze({ id: 'white-background', label: 'Centered on White', text: 'Put the product on a pure white background, centered, filling most of the frame.' }),
  Object.freeze({ id: 'contact-shadow', label: 'Add a Shadow', text: 'Add a soft, natural contact shadow under the product.' }),
  Object.freeze({ id: 'recolor', label: 'Recolor…', text: 'Recolor the product to ' }),
]);

/**
 * Requests only the image service can serve (GIA-ASK decision 3): offered beside the engine's own starters only while
 * the engine is connected and says the image route is available. Each leaves the cursor where the person names the
 * thing to remove. Place in a Scene is not offered: scene staging was shelved on 2026-12-02 and a typed scene
 * request is refused at admission (SCENE_STAGING_COPY).
 */
export const ASK_IMAGE_STARTERS: readonly AskStarter[] = Object.freeze([
  Object.freeze({ id: 'remove', label: 'Remove…', text: 'Remove ', paid: true as const }),
]);

/**
 * The answer to a held photo with text or marks on it. Its words are a "Remove " request, so it takes Remove's own
 * route, paid badge and consent; it ends open so the words are written into the box and the person sends them.
 */
export const ASK_CLEAN_UP_TEXT_STARTER: AskStarter = Object.freeze({ id: 'clean-up-text', label: 'Clean up text', text: 'Remove the text or marks ', paid: true as const });

/**
 * One line in place of the image-service starting points when the engine is paired but that route is closed. It
 * names what is missing and offers no button: nothing here can be started until the cause changes.
 */
export const ASK_IMAGE_ROUTE_BLOCKED_COPY = Object.freeze({
  'consent-off': 'Remove uses paid image generation. Turn it on in Preferences.',
  'consent-declined': 'Remove uses paid image generation, which your last request turned off. Type a request to allow it again.',
  'service-unavailable': 'This engine has no image service, so Remove is not offered.',
  'provider-error': 'The image service is refusing requests, so Remove is not offered.',
  'no-headroom': 'The image allowance is too small for Remove. Raise it when you send a request.',
  'scope-refused': null,
  unknown: null,
} as const);


const ASK_LAYER_REASON_COPY = {
  'layer-count': 'more layers than quick edits can handle',
  'layer-topology': 'a layer structure quick edits cannot handle',
  geometry: 'a layer transform quick edits cannot handle',
  'base-coverage': 'a base layer that does not cover the photo',
  'effect-count': 'more effects than quick edits can handle',
  'effect-type': 'an effect quick edits cannot handle',
  'effect-parameters': 'effect settings quick edits cannot handle',
} as const;

/** Admission names the unsupported part; layer count alone never refuses a request. */
export function askSourceRefusalCopy(result: { reason: CreativeAssignmentRefusalV1 } & Partial<CreativePartnerSourceRefusalDetailV1>): string {
  if (result.source === 'translucent') return ASK_COPY.quickEditsNeedOpaque;
  if (result.reason === 'capacity' && !result.source) return 'This photo is too large for quick edits on this device.';
  if (result.source !== 'layered') return ASK_REFUSAL_COPY[result.reason];
  const reason = result.layerReason ? ASK_LAYER_REASON_COPY[result.layerReason] : 'a layer structure quick edits cannot handle';
  const count = result.layers === undefined ? '' : ` with ${countNoun(result.layers, 'layer')}`;
  const editable = result.editableLayers ? ` Its ${countNoun(result.editableLayers, 'editable layer')} would lose editability if flattened.` : '';
  return `This document${count} has ${reason}.${editable}`;
}

/**
 * Thread-truth wording: what Ask says, in its own voice, when the on-device edits cannot serve a request. One sentence,
 * real tool names, and the chips under it say the same thing as controls.
 */
export const ASK_THREAD_COPY = Object.freeze({
  removeCannot: (target: string, engine: boolean) => engine
    ? `I can’t remove the ${target} on this device. Paint it out with the Healing Brush, or send it to the image engine.`
    : `I can’t remove the ${target} on this device. Paint it out with the Healing Brush.`,
  pointCannot: 'I can’t tell which part you mean yet. Point at it on the photo, or start from one of these.',
  cannot: 'I can’t make that change with on-device edits yet.',
  healingBrush: 'Healing Brush',
  point: 'Point',
  engineAbsentSummary: 'Engine not in this build',
  showFullReply: 'Show the whole reply',
});

/**
 * Head words that name a tone, a colour, a whole-photo quality or a document part rather than an object in the photo: "remove
 * the shadows" or "delete the layer" is not a Healing Brush job, so those requests get the plain sentence instead.
 */
const ASK_REMOVE_NOT_OBJECT_RE = /(?:^|\s)(?:shadows?|highlights?|noise|grain|cast|tint|hue|saturation|contrast|exposure|brightness|darkness|warmth|yellowness|redness|blueness|greenness|blur|haze|fog|vignette|glow|sharpness|skin|layers?|background|backdrop|filters?|effects?|edits?|changes?|looks?|photo|image|colou?rs?|red\s+eyes?)$/iu;

const ASK_REMOVE_VERB_RE = /^(?:please\s+)?(?:can you\s+)?(?:remove|erase|delete|get\s+rid\s+of|take\s+(?:out|away|off)|wipe\s+out|clean\s+up)\s+/iu;

/**
 * The thing a plain removal names ("remove the cable" → "cable"), for Ask's own sentence about it. Null for anything that
 * is not one short removal, so the generic sentence is used instead.
 */
export function askRemovalTarget(words: string): string | null {
  const spoken = words.trim().replace(/[.!?]+$/u, '');
  if (!ASK_REMOVE_VERB_RE.test(spoken) || /[,;]|\b(?:and|then|also|but|while)\b/iu.test(spoken)) return null;
  const object = spoken.replace(ASK_REMOVE_VERB_RE, '').split(/\s+\b(?:in|from|on|at|near|over|across|behind|above|below)\b/iu, 1)[0] ?? '';
  const target = object.replace(/^(?:the|a|an|my|that|those|all(?:\s+the)?)\s+/iu, '').trim().toLowerCase();
  if (!target || /^(?:this|these|it|them)$/u.test(target) || target.split(/\s+/u).length > 4 || !/^[\p{L}\p{N}\s'’-]+$/u.test(target)
    || ASK_REMOVE_NOT_OBJECT_RE.test(target)) return null;
  return target;
}

const ASK_POINTED_OBJECT = '(?:this|these|those|that)(?:\\s+(?:one|ones|thing|things|object|objects|part|parts|bit|spot|spots|area))?';

/**
 * A request that names its object by pointing ("remove this", "brighten this part") needs the person to point first.
 * "Make this look expensive" is about the photo, so a bare "this" counts only as the object of a removal or at the end.
 */
export function askPointRequest(words: string): boolean {
  const spoken = words.trim().replace(/[.!?]+$/u, '');
  return new RegExp(`${ASK_REMOVE_VERB_RE.source}${ASK_POINTED_OBJECT}$`, 'iu').test(spoken)
    || /\b(?:this|these|those)\s+(?:one|ones|thing|things|object|objects|part|parts|bit|spot|spots)\b/iu.test(spoken)
    || /\b(?:brighten|darken|blur|sharpen|recolou?r|fix)\s+(?:this|these|those)$/iu.test(spoken);
}
