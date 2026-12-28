import type { CreativePartnerSourceRefusalDetailV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import type { CreativeAssignmentDecisionKindV1, CreativeAssignmentInvolvementV1, CreativeAssignmentRefusalV1, CreativeAssignmentSupportV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { countNoun } from '@/lib/shell/copyFormat';
import { shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { describeImageEngineFallback } from '@/lib/automation/agent/creativePartner/imageEngineFallbackCopy';
import { DIRECT_PICTURE_TYPICAL_MICROS } from '@/lib/automation/generalImage/directPicture';
import { priceInCents } from '@/lib/automation/generalImage/money';
import { asksForNewPicture } from '@/lib/automation/generalImage/newPictureRequest';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { CreativeAssignmentPropertyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import type { AskRequestDraftRefusal } from './askPresentationTypes';
import type { LayerFromAreaRefusalV1 } from '@/ui/canvas/agent/creativePartnerLayerFromArea';
import { BUTTON_ASK_WRAPPING, BUTTON_SECONDARY_WRAPPING } from '@/ui/primitives/buttonStyles';

/** Ask controls are 28 px with an 8 px radius at a fine pointer; touch keeps the 44 px floor. The quiet fill of the one button system. */
export const ASK_CONTROL_CLASS = BUTTON_SECONDARY_WRAPPING;
/**
 * ASKTOUR: a row in More Options. Menu-style (left-aligned, no border until hover) so a list of launchers reads as a
 * menu, one height, instead of a stack of same-weight buttons; 28 px at a fine pointer, 44 px at a coarse one.
 */
export const ASK_MENU_ROW_CLASS = 'btn btn-ghost focus-ring flex min-h-7 w-full items-center justify-start rounded border border-transparent bg-transparent px-2 py-1 text-left text-[12px] leading-4 text-primary mo-press ease-pro hover:bg-button-fill [@media(pointer:coarse)]:min-h-11';
/** A row's reason or meaning, attached directly under its label. */
export const ASK_MENU_ROW_NOTE_CLASS = 'px-2 text-[11px] leading-4 text-secondary';
/** Ask's own action: coral, one per card. */
export const ASK_PRIMARY_CLASS = BUTTON_ASK_WRAPPING;

const formatEngineRequest = (request: string): string => request.trim().replace(/\s+/g, ' ');

/** “text”, “lettering” and plurals take no article; a countable mark takes “a” or “an”. */
function withArticle(noun: string): string {
  if (/^(?:text|lettering|writing|words)$|s$/u.test(noun)) return noun;
  return `${/^[aeiou]/u.test(noun) ? 'an' : 'a'} ${noun}`;
}

export const ASK_COPY = Object.freeze({
  /** Chip title for engine starters while the image route is open: the engine may finish them without an image call. */
  starterMayUsePaid: 'May use paid images',
  /** Chip title for starters that always use the image service. */
  starterUsesPaid: 'Uses paid images',
  photoEditsOnly: 'I only edit photos. Try “brighter” or “white background”.',
  requestNotApplied: (reason: string) => `Not applied: ${reason} Your draft is unchanged.`,
  photoNotEditable: 'I can’t edit this photo on this device yet. Try another photo.',
  previousDraftStillReady: 'Couldn’t show that change. Your earlier draft is still on the photo.',
  discarded: 'Discarded',
  engineDisconnected: 'Turn on the image engine to try this change.',
  enginePromptForRequest: (request: string) => {
    // One whole sentence about what Ask cannot do here, then the engine's offer; the request is never quoted back.
    const fallback = describeImageEngineFallback(request);
    const next = asksForNewPicture(request)
      ? `The image engine can have Google make it as one picture, in about 15 seconds for about ${priceInCents(DIRECT_PICTURE_TYPICAL_MICROS, 'about')}. It needs a Google key, and nothing is sent until you choose.`
      : 'The image engine can try it in a few minutes, and nothing is sent until you choose.';
    return fallback ? `${fallback} ${next}` : `I can’t make this change on this device. ${next}`;
  },
  engineOneLineLink: (request: string) => {
    const words = formatEngineRequest(request);
    return words
      ? `Try “${words}” with the image engine…`
      : 'Try this with the image engine…';
  },
  /** The one way to turn the engine on from a reply; the engine door says what it needs (Docker). */
  connectEngine: 'Turn On Image Engine…',
  onDeviceVersion: (draft: string | null) => draft ? `On-device version: ${draft.charAt(0).toLowerCase()}${draft.slice(1)}` : 'This is the on-device version.',
  onDeviceVersionUnavailable: 'Couldn’t do that on this photo. Nothing changed.',
  onDeviceVersionUnavailableNoEngine: 'Couldn’t do that on this photo. Nothing changed.',
  extended: 'Extended on this device: the new space is filled from the photo’s own edges. Undo takes it back.',
  extendUnavailable: 'I couldn’t extend this photo on this device. Canvas Size can enlarge it by hand.',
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
  editorToolAtOnce: 'One press does this.',
  /** Over the tools that come closest to a wish, and over a window that answers it. */
  freeTools: (count: number) => count === 1 ? 'This is free and stays on this computer.' : 'These are free and stay on this computer.',
  editorToolsInOrder: 'The editor’s tools do this. Press them in this order.',
  partLeftOut: (parts: readonly string[]) => `I left out ${parts.map(part => `“${part}”`).join(' and ')}. Ask for ${parts.length === 1 ? 'it' : 'each'} on its own.`,
  pressTwice: (title: string) => `Press “${title}” twice.`,
  /** Under a request to add a logo that Ask did not draft, when a kit on this device has one. */
  brandKitLogo: 'Your brand kit has a logo. File ▸ Brand Kits… places it for you.',
  editorToolsAlternative: 'Or use the editor’s tool',
  editorToolApplied: (title: string) => `${title} applied.`,
  /** Under an edit whose selection was a button of its own. */
  selectionNeedsOneMoreUndo: 'The selection is a step of its own: Undo once more takes it back.',
  title: 'Ask', conversation: 'Conversation', context: 'Context', activity: 'Requests', series: 'Series',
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
  starters: 'Ideas', moreMoods: 'More Ideas',
  subjectBackground: 'Subject and background', withEngine: 'With the image engine',
  followUpHint: 'Try: more · less · undo that · with grain',
  quickEditsCan: 'Pick one of these, or describe another change.',
  // UX14 A: the photo, not the request, is what the quick edits refused, and the answer is what to do to the photo.
  nothingVisible: 'Nothing in this photo can be seen. In Layers, show a layer or set its blend mode to Normal, then ask again.',
  quickEditsNeedOpaque: 'This photo has transparent areas. Add a filled background, choose Flatten Image, then ask again.',
  sendToEngine: 'Send to Image Engine', engineCanMeaning: 'The image engine edits the photo as you see it.',
  engineReply: 'The image engine can try this change from your words.',
  openInEngine: 'Open in Image Engine',
  help: 'What Ask can do here', photoPreviewAlt: (name: string) => `Your photo: ${name}`, trySample: 'Try a Sample',
  markArea: 'Brush on Photo',
  brushAreaOnPhoto: 'Brush on Photo',
  brushOverLettering: 'Brush Over Lettering',
  pointSubjectOnPhoto: 'Click Subject on Photo',
  pointSubjectPrompt: 'Click the subject you want to protect.',
  pointAtLightingArea: 'Click Area on Photo',
  pointAtLightingAreaHint: 'Click a neutral surface under the light you want to correct.',
  retouchTools: (target: string, engine: boolean) => engine
    ? `To remove the ${target}, use Healing Brush or Clone, or try the image engine.`
    : `To remove the ${target}, use Healing Brush or Clone.`,
  areaRetouchTools: (engine: boolean) => engine
    ? 'Try Healing Brush or Clone, or the image engine.'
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
  /** Send's one name, whatever the words do (a new edit, a steer, a reply); the glyph says which. The engine press keeps its own name. */
  submit: 'Send', submitEngine: 'Send to Image Engine',
  writeReply: 'Write a Reply',
  /** Under a failed request: send the same words again, or put them back in the box to reword. */
  tryAgain: 'Try Again', editWords: 'Edit Words',
  answersWaitForWords: 'Send or clear your words to use these answers.',
  useAsDraft: 'Put in Box', reviewReplacement: 'Review Replacement…',
  reviewReplacementMeaning: 'Review this request before replacing your unsent words.',
  clearUnsentWords: 'Clear Unsent Words', latestRequest: 'Latest Request',
  tryRevision: 'Try This Revision',
  revisionDetail: 'Try the unfinished part again. This result stays here.',
  /** Read by screen readers, so the key is spelled out; the Send tooltip shows the glyph. */
  shortcut: 'Shift+Enter for a new line',
  writeRequest: 'Describe a change before sending',
  /** Shown on Ask's bottom box only while the engine panel's start card (or form) is there to point at. */
  engineIdleComposer: 'Start this request in the card above.',
  /** The same box holding words with no such card and no live run: the engine's result keeps the thread until it is left. */
  engineOpenComposer: 'Choose Back to Ask to send this.',
  /** While one picture is made, and for words over the finished one that neither go on from it nor say what to do with it. */
  pictureComing: 'You can send this when the picture is here.',
  pictureFirst: 'Discard this picture to ask again, or Keep it to go on from it.',
  /** The box's reasons while a discarded result still offers Undo, for words that would start nothing. */
  discardedResult: 'That result was discarded. Choose Undo to bring it back.',
  discardedEngineLost: 'The image engine is not connected, so this can’t be sent. Undo still brings the result back.',
  discardedOtherUndo: 'To undo another edit, use Edit → Undo. To bring the discarded result back, choose Undo above.',
  discardedEnginePaused: 'The image engine has failed three times, so Ask paused it. Undo still brings the result back.',
  discardedExtension: 'Ask can’t add new photo content past the edges. Undo still brings the result back.',
  discardedWait: 'Choose Undo to bring the result back, or ask this in a few seconds.',
  noSource: 'Open a photo first', openPhoto: 'Open File…', createDocument: 'New Canvas',
  /** The open photo is being read for a request already sent; never said as "no photo". */
  checkingPhoto: 'Checking this photo…',
  waitingForDisplay: 'Waiting for the photo display…',
  findingProduct: 'Finding the product',
  /** The quiet key line over the draft bar while the keyboard is on it; `hold` goes before the Before key. */
  draftKeysHold: 'hold', draftKeysEscape: 'Esc',
  readyToAdmit: 'Send your request to start on this photo.',
  readyToAdmitSet: 'Send your request to start on these photos.',
  interpretation: 'What I Understood', assistant: 'Ask',
  remaining: 'Still to Address', partial: 'Partial Draft', keepPartial: 'Keep Supported Changes',
  withdraw: 'Remove',
  draftPreview: 'Draft Preview',
  fullSizeDraft: 'Full-Size Draft', checkingDraft: 'Checking the draft', readyNext: 'What next?',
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
  reconcile: 'Continue From This Photo', recovery: 'I couldn’t confirm the last Keep.',
  sourceUnavailable: 'Return to this photo or choose another one.',
  contextUnavailable: 'No project details yet.',
  activityUnavailable: 'No requests yet.',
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
    : starters.length === parts.length ? `I can make them on this device as ${starters.join(' and ')}.` : `I can make ${starters.join(' and ')} on this device; say the rest in a few words.`}`,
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
  noChange: 'Your photo stays as it is.',
  noChangeAction: 'Use Current Photo',
  pendingMode: 'Applies after this step', involvement: 'How Ask Works With You',
  finishMeaning: 'Prepares a draft; Keep applies it.',
  failedAction: 'Your words are saved. Check the photo, then try again.',
  staleDraft: 'These words refer to an earlier view. Review it before sending.',
  useCurrentDraft: 'Use on Current Draft',
  // MAGIC1 A1: the bar over the photo, and Ask's own line in the conversation.
  draftSteps: 'Draft Steps',
  compoundEngineReason: (edits: number) => `${edits === 1 ? 'This edit needs' : 'These edits need'} the image engine. Review what to send before starting.`,
  compoundKeepFirst: 'Keep the draft to include these changes in the photo you send.',
  compoundUpscale: 'Open On-Device Upscale…',
  compoundUpscaleReason: 'Upscale runs separately on the photo you have kept.',
  draftMoreParts: (count: number) => `…and ${count.toString()} more`,
  seamLoupe: 'Inspect Edges at 1:1',
  seamLoupeShort: 'Edges',
  seamLoupeTip: 'Check the edges at 1:1',
  seamLoupeRegion: '1:1 Before and After loupe',
  seamLoupeLoading: 'Finding edges to inspect…',
  seamLoupeEmpty: 'No edge change to inspect.',
  seamLoupeBefore: 'Before, edge at 1:1',
  seamLoupeAfter: 'After, edge at 1:1',
  seamLoupeBeforeTab: 'Before',
  seamLoupeAfterTab: 'After',
  seamLoupeClose: 'Close 1:1 loupe',
  draftVersionGroup: 'Draft version',
  zeroOutsideBadge: '0 pixels changed outside',
  draftBar: 'Draft on your photo', before: 'Before', discard: 'Discard', checking: 'Checking…',
  keys: 'Keys',
  beforeHeld: 'Showing Before, the photo without this draft. Go back to After, then keep it.',
  replyUndone: 'Undone.',
  /** Shown once a session, above the kept Next row of a photo with no project (AskNextWords). */
  keptInThisTab: 'Kept in this tab. Export to save a file.',
  // MAGIC1 A2: strength on the bar, and the likely next words after a draft.
  strength: 'Strength', strengthDown: 'Less Strength', strengthUp: 'More Strength',
  /** The slider's tooltip. */
  strengthTip: 'Double-click to reset',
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
  unavailable: 'These words can’t go in the box here.',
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
  'invalid-input': 'I couldn’t read that request. Edit your words and send again.',
  unsupported: 'I can’t make part of this change yet. Open Ideas to see what works on this photo.',
  'mark-removal-not-isolated': 'I couldn’t isolate the mark on a plain background.',
  'mask-hides-photo': 'The mask on this photo hides part of it, so I can only change its look, crop it or turn it. Choose Apply Layer Mask, then ask again.',
  'turn-hides-backdrop': 'I can’t turn a photo with a see-through background and add a vignette, grain or pixel pattern in one step. Turn it and Keep, then ask for the look.',
  'needs-source': ASK_COPY.noSource,
  'needs-target': 'Choose and review an area for this part of your request.',
  'needs-clarification': 'A detail in your request needs your answer.',
  'stale-source': ASK_COPY.sourceChanged,
  'stale-attempt': 'The photo changed while I was working. Send your request again.',
  'stale-frame': 'This draft is out of date. Discard it and send your request again.',
  'stale-region': 'Review this area again on the current photo.',
  'stale-context': 'The saved context this draft used changed, so the draft was withdrawn. Your words are kept.',
  'ownership-changed': 'Your photo changed. Continue from the photo you see now.',
  'proof-unavailable': 'The full-size draft is still being checked. Keep is ready when that finishes.',
  capacity: 'This draft already holds as many separate adjustments as one preview can carry. Keep this draft first, then ask for the next change.',
  // The clause budget is a per-request limit on simultaneous changes, distinct from the draft adjustment ceiling.
  'clause-budget': 'This asks for more changes than one request can carry. Send the rest in a follow-up.',
  cancelled: 'Canceled. Your request is saved.',
  busy: 'Still working. You can go on when this step finishes.',
  'permission-required': 'Review what will be shared before using a model.',
  'allowance-exhausted': 'This sharing agreement’s limits have been used. Review the retained result before continuing.',
  'provider-unavailable': 'The model I use isn’t responding. Your request and draft are saved; try again in a moment.',
  'recovery-required': ASK_COPY.recovery,
  'publication-refused': 'This draft could not be kept. Review the current photo before continuing.',
  'invalid-plan': 'I couldn’t turn this request into an edit I can check. Try saying it another way.',
  'internal-failure': 'Something went wrong while preparing this edit. Try again.',
};

/** A request refused on an open draft names a reason a person can act on after saying the earlier draft is still there. */
export const askPreviousDraftLine = (reason: CreativeAssignmentRefusalV1 | null | undefined, cause: string | null = null): string => {
  const why = cause ?? (reason === 'mask-hides-photo' || reason === 'turn-hides-backdrop' ? ASK_REFUSAL_COPY[reason] : null);
  return why ? `${ASK_COPY.previousDraftStillReady} ${why}` : ASK_COPY.previousDraftStillReady;
};

export const ASK_DECISION_COPY: Readonly<Record<CreativeAssignmentDecisionKindV1, string>> = {
  'revision-choice': 'Try Another Revision',
  demonstration: 'Review This Edit',
  'meaningful-local': 'Choose a Direction', taste: 'Choose a Direction', clarification: 'One Detail to Resolve',
  permission: 'Review Sharing', target: 'Review the Area', constraint: 'Choose One',
  'keep-review': 'Review This Draft', partial: ASK_COPY.partial, 'no-change': 'No Change Recommended', recovery: 'Review Required',
};

export const ASK_SUPPORT_COPY: Readonly<Record<CreativeAssignmentSupportV1, string>> = {
  executable: '', 'needs-target': 'Brush the part to change', 'needs-clarification': 'Needs your answer',
  guided: 'Use the editor’s tool for this', unsupported: 'Can’t do this yet', 'already-satisfied': 'Already done',
};

export const ASK_ANNOUNCEMENT_COPY: Readonly<Record<NonNullable<CreativeAssignmentViewV1['announcement']>['code'], string>> = {
  idle: 'Ready for your request.', working: 'Working on your draft.', 'draft-ready': 'The full-size draft is ready to review.',
  'choice-required': 'Your choice is needed.', paused: 'Work paused.', stopped: 'Work stopped. Review any edit already kept.',
  committed: 'The edit was kept. Undo takes it back.', partial: 'A partial draft is ready. Some parts of your request remain unmet.',
  'clause-withdrawn': 'That part of your request was withdrawn. Everything else is unchanged.',
  'source-changed': ASK_COPY.sourceChanged, 'recovery-required': ASK_COPY.recovery,
};

/** What Ask says once Stop has landed; its row's mark is read back from this sentence (`askOutcomeKind`). */
export const ASK_STOPPED_LINE = `Stopped. ${ASK_COPY.resume}, or type a new request.`;

export function askStageCopy(view: CreativeAssignmentViewV1): string {
  if (view.publication === 'uncertain') return ASK_COPY.recovery;
  if (view.publication === 'committing') return view.successor ? ASK_COPY.keepQueued : ASK_COPY.keeping;
  if (view.sourceStatus === 'changed') return ASK_COPY.sourceChanged;
  if (!view.source) return ASK_COPY.noSource;
  if (view.sourceStatus === 'unavailable') return ASK_COPY.sourceUnavailable;
  const phases: Readonly<Record<CreativeAssignmentViewV1['execution'], string>> = {
    idle: view.presentation === 'progressive-draft' ? ASK_COPY.draftPreview : view.presentation === 'exact-draft' ? ASK_COPY.fullSizeDraft : ASK_COPY.readyNext,
    interpreting: 'Reading your request', proposing: 'Planning the edit', rendering: 'Drafting the change',
    evaluating: ASK_COPY.checkingDraft, 'awaiting-choice': 'Your choice is needed below.', 'pause-requested': 'Pausing after this step…',
    paused: `Paused. Choose ${ASK_COPY.resume} to carry on.`, stopping: ASK_COPY.stopping, stopped: ASK_STOPPED_LINE,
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
  return `${keyTitle}. ${shortcutGlyphLabel('Shift+Enter')} for a new line`;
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
  { id: 'colour-pop', label: 'Color pop', text: 'Color pop', group: 'background' },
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
  'consent-off': 'Remove uses paid images. Turn on Allow paid images in Preferences.',
  'consent-declined': 'Remove uses paid images, which your last request turned off. Type a request to allow them again.',
  'service-unavailable': 'Paid images are not set up on this engine, so Remove is not offered.',
  'provider-error': 'Paid images are refusing requests, so Remove is not offered.',
  'no-headroom': 'The spending limit is too small for Remove. Raise it when you send a request.',
  'scope-refused': null,
  unknown: null,
} as const);


const ASK_LAYER_REASON_COPY = {
  'layer-count': 'more layers than I can edit on this device',
  'layer-topology': 'a layer structure I can’t edit on this device',
  geometry: 'a layer transform I can’t edit on this device',
  'base-coverage': 'a base layer that does not cover the photo',
  'effect-count': 'more effects than I can edit on this device',
  'effect-type': 'an effect I can’t edit on this device',
  'effect-parameters': 'effect settings I can’t edit on this device',
} as const;

/** Past the size this device can read: nothing about the photo's content is known. */
export const ASK_PHOTO_TOO_LARGE = 'This photo is too large to edit on this device. Make it smaller with Image Size, then ask again.';

/** Admission names the unsupported part; layer count alone never refuses a request. */
export function askSourceRefusalCopy(result: { reason: CreativeAssignmentRefusalV1 } & Partial<CreativePartnerSourceRefusalDetailV1>): string {
  if (result.source === 'translucent') return ASK_COPY.quickEditsNeedOpaque;
  if (result.source === 'nothing-visible') return ASK_COPY.nothingVisible;
  if (result.reason === 'capacity' && !result.source) return ASK_PHOTO_TOO_LARGE;
  if (result.source !== 'layered') return ASK_REFUSAL_COPY[result.reason];
  const reason = result.layerReason ? ASK_LAYER_REASON_COPY[result.layerReason] : 'a layer structure I can’t edit on this device';
  const count = result.layers === undefined ? '' : ` with ${countNoun(result.layers, 'layer')}`;
  const editable = result.editableLayers ? ` Its ${countNoun(result.editableLayers, 'editable layer')} would lose editability if flattened.` : '';
  return `This document${count} has ${reason}.${editable}`;
}

/**
 * Thread-truth wording: what Ask says, in its own voice, when the on-device edits cannot serve a request. One sentence,
 * real tool names, and the chips under it say the same thing as controls.
 */
export const ASK_THREAD_COPY = Object.freeze({
  removeCannot: (target: string, engine: boolean) => {
    const what = /^(?:him|her|me|us)$/u.test(target) ? target : `the ${target}`;
    return `I can’t remove ${what} from words alone on this device. Select that part and use Edit > Content-Aware Fill, or paint it out with the Healing Brush. Both are free.${engine ? ' Or send it to the image engine.' : ''}`;
  },
  pointCannot: 'I can’t tell which part you mean yet. Click it on the photo, or start from one of these.',
  cannot: 'I can’t make that change on this device yet.',
  nothingBefore: 'I can’t tell what that goes on from. Say it in full, like “make it brighter”.',
  healingBrush: 'Healing Brush',
  point: 'Click It on Photo',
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
  const takeParticle = /^(?:please\s+)?(?:can you\s+)?take\s+(.+?)\s+(?:out|away|off)(?:\s+(?:of|from)\b.*)?$/iu.exec(spoken);
  if ((!ASK_REMOVE_VERB_RE.test(spoken) && !takeParticle) || /[,;]|\b(?:and|then|also|but|while)\b/iu.test(spoken)) return null;
  const object = (takeParticle ? takeParticle[1]! : spoken.replace(ASK_REMOVE_VERB_RE, '')).split(/\s+\b(?:in|from|on|at|near|over|across|behind|above|below)\b/iu, 1)[0] ?? '';
  const target = object.replace(/^(?:the|a|an|my|that|those|all(?:\s+the)?)\s+/iu, '').trim().toLowerCase();
  if (!target || /^(?:this|these|it|them)$/u.test(target) || target.split(/\s+/u).length > 4 || !/^[\p{L}\p{N}\s'’-]+$/u.test(target)
    || ASK_REMOVE_NOT_OBJECT_RE.test(target)) return null;
  return target;
}

const ASK_POINTED_OBJECT = '(?:something|(?:this|these|those|that)(?:\\s+(?:one|ones|thing|things|object|objects|part|parts|bit|spot|spots|area))?)';

/**
 * A request that names its object by pointing ("remove this", "brighten this part") needs the person to point first, and so
 * does one that names none: "Remove something…" leaves only "Remove" in the box.
 * "Make this look expensive" is about the photo, so a bare "this" counts only as the object of a removal or at the end.
 */
export function askPointRequest(words: string): boolean {
  const spoken = words.trim().replace(/[.!?]+$/u, '');
  return /^(?:please\s+)?(?:remove|erase|delete)$/iu.test(spoken)
    || new RegExp(`${ASK_REMOVE_VERB_RE.source}${ASK_POINTED_OBJECT}$`, 'iu').test(spoken)
    || /\b(?:this|these|those)\s+(?:one|ones|thing|things|object|objects|part|parts|bit|spot|spots)\b/iu.test(spoken)
    || /\b(?:brighten|darken|blur|sharpen|recolou?r|fix)\s+(?:this|these|those)$/iu.test(spoken);
}
