import type { CreativePartnerSourceRefusalDetailV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import type { CreativeAssignmentAssessmentV1, CreativeAssignmentDecisionKindV1, CreativeAssignmentInvolvementV1, CreativeAssignmentOperationValueV1, CreativeAssignmentRefusalV1, CreativeAssignmentSupportV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { countNoun } from '@/lib/shell/copyFormat';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { CreativeAssignmentPropertyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import type { AskRequestDraftRefusal } from './askPresentationTypes';

export const ASK_CONTROL_CLASS = 'focus-ring inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-border bg-panel px-3 py-2 text-[12px] text-primary transition-colors duration-150 hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50';
export const ASK_PRIMARY_CLASS = 'focus-ring ask-focus-ring inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-ask-action bg-ask-action px-3 py-2 text-[12px] font-medium text-on-ask-action transition-colors duration-150 hover:bg-ask-action-hover disabled:cursor-not-allowed disabled:opacity-50';

/**
 * What Ask can actually change, in a person's words. Keyed by the runtime's own operation union,
 * so a treatment added to or removed from the workflow fails `tsc` here rather than leaving the
 * first-run explanation quietly over- or under-promising.
 */
export const ASK_TREATMENT_COPY: Readonly<Record<CreativeAssignmentOperationValueV1['kind'], string>> = {
  exposure: 'exposure', temperature: 'warmth and tint', 'brightness-contrast': 'brightness and contrast',
  vibrance: 'vibrance and saturation', clarity: 'clarity', 'gaussian-blur': 'blur', sharpen: 'sharpening',
  'color-range': 'named colour ranges', 'split-tone': 'split toning',
  'shadows-highlights': 'shadows and highlights',
  vignette: 'vignette', 'film-grain': 'film grain', sepia: 'sepia', glow: 'glow', invert: 'inversion',
};
const ASK_TREATMENTS = Object.values(ASK_TREATMENT_COPY);
const ASK_TREATMENT_LIST = `${ASK_TREATMENTS.slice(0, -1).join(', ')}, and ${ASK_TREATMENTS.at(-1) ?? ''}`;

export const ASK_COPY = Object.freeze({
  discarded: 'Discarded',
  engineDisconnected: 'This change needs the image engine. Choose Connect Image Engine to set it up.',
  connectEngine: 'Connect Image Engine…',
  editorTools: 'That’s a tool in the editor.',
  editorToolsAlternative: 'Or use the editor’s tool',
  editorToolApplied: (title: string) => `${title} applied.`,
  title: 'Ask', conversation: 'Conversation', context: 'Context', activity: 'Activity', series: 'Series',
  bodyNavigation: 'Ask views', returnToConversation: 'Back to Conversation',
  selectedArea: 'Selected Area',
  keepToSelectedArea: 'Keep It to This Area',
  wholePhoto: 'This Photo', reviewedArea: 'Reviewed Area', noPhoto: 'No Photo Yet',
  useWholePhoto: 'Use Whole Photo',
  showPanels: 'Show Panels', hidePanels: 'Hide Panels',
  source: 'Photo', showEditorPanels: 'Show Editor Panels', openAsk: 'Open Ask',
  viewPhoto: 'View Photo', close: 'Close Ask',
  moreOptions: 'More Options',
  dropPhoto: 'Drop a photo anywhere, or open one below. Ask shows a draft before you choose Keep.',
  starters: 'Starting points', fixes: 'Quick fixes', moods: 'Moods', finishing: 'Finishing touches', moreMoods: 'More Starting Points',
  firstScreen: 'Say what you’d like, or start here; nothing changes until you choose Keep.',
  areaStarters: 'Say what you’d like for your selected area, or start here; nothing changes until you choose Keep.',
  subjectBackground: 'Subject and background', withEngine: 'With the image engine',
  followUpHint: 'Try: more · less · undo that · with grain',
  quickEditsCan: `Ask’s quick edits can change ${ASK_TREATMENT_LIST}. Try one of these, or reword your request.`,
  // UX14 A: the photo, not the request, is what the quick edits refused, and the answer is what to do to the photo.
  quickEditsNeedOpaque: 'Ask’s quick edits work on a photo with no transparent areas; put a filled layer beneath this one and choose Flatten Image, then ask again.',
  sendToEngine: 'Send to the Engine', engineCanMeaning: 'The engine works on the whole document as you see it.',
  engineReply: 'Ask’s quick edits can’t make this change, but the image engine can, starting from your words.',
  openInEngine: 'Open in the Engine',
  help: 'What Ask can do here', photoPreviewAlt: (name: string) => `Your photo: ${name}`, trySample: 'Try a Sample',
  markArea: 'Mark Area',
  initialLabel: 'What would you like to change?', correctionLabel: 'What would you change next?',
  composerExamples: Object.freeze(['too dark', 'noir with a vignette', 'crop to square', 'fix the colours']),
  submit: 'Show Me', steer: 'Change Direction', answer: 'Reply',
  writeReply: 'Write a Reply',
  useAsDraft: 'Use as Draft', reviewReplacement: 'Review Replacement…',
  reviewReplacementMeaning: 'Review an earlier request alongside your unsent words before replacing the draft.',
  clearUnsentWords: 'Clear Unsent Words', latestRequest: 'Latest Request',
  tryRevision: 'Try This Revision',
  revisionDetail: 'Prepare another draft for the unresolved part of your request. Your current result stays available.',
  shortcut: 'Shift+Enter for a new line',
  writeRequest: 'Describe a change before sending', finishTyping: 'Finish typing before sending',
  waitToSend: 'Wait for the current step before sending',
  noSource: 'Open or create a document to preview an edit', openPhoto: 'Open Photo…', createDocument: 'New Canvas',
  noSourceDraft: 'Your words are ready. Choose a photo, then send your request when you are ready.',
  readyToAdmit: 'Ready to check this photo when you send your request.',
  interpretation: 'What I Understood', assistant: 'Ask',
  remaining: 'Still to Address', partial: 'Partial Draft', keepPartial: 'Keep Supported Changes',
  withdraw: 'Remove',
  draftPreview: 'Draft Preview', checkedDraft: 'Checked Draft', checkingDraft: 'Checking Draft…', readyNext: 'Ready for your next direction.',
  progressiveShown: 'A draft preview is showing while this draft is checked.',
  kept: 'Kept', keptReceipt: 'Kept.', undoKeep: 'Undo',
  keep: 'Keep',
  keepPartialDetail: 'Keep applies the supported changes as one editable change. The parts of your request that were not made stay listed here.',
  keeping: 'Keeping This Draft…', keepQueued: 'Keeping this edit. Your next direction is ready.',
  successorBlocked: 'Your next direction is retained. Resolve the current issue before continuing.',
  stop: 'Stop', resume: 'Continue',
  sourceChanged: 'The photo changed. Your words and the earlier direction are retained.',
  reconcile: 'Continue From This Photo', recovery: 'The last change could not be confirmed. Review the known outcome before continuing.',
  sourceUnavailable: 'This photo is unavailable. Return to it or choose a photo explicitly.',
  contextUnavailable: 'Included context is not available in this view yet.',
  activityUnavailable: 'Activity is not available in this view yet.',
  seriesUnavailable: 'Series review is not available in this view yet.',
  decisionUnavailable: 'This review is not available yet. Your request and draft are retained.',
  clarification: 'Tell me which part you would like to change. Your reply will stay with this request.',
  noChange: 'No change is recommended for this request. The current photo remains unchanged.',
  noChangeAction: 'Use Current Photo',
  pendingMode: 'Applies after this step', involvement: 'How Ask Works With You',
  finishMeaning: 'Prepares a draft; Keep applies it.',
  failedAction: 'That action could not be completed. Your words are retained; review the current state before trying again.',
  staleDraft: 'These words refer to an earlier view. Review their context before sending.',
  useCurrentDraft: 'Use on Current Draft',
  // MAGIC1 A1: the bar over the photo, and Ask's own line in the conversation.
  draftMoreParts: (count: number) => `…and ${count.toString()} more`,
  draftBar: 'Draft on your photo', before: 'Before', holdBefore: 'Hold to See Before', discard: 'Discard', checking: 'Checking…',
  beforeHeld: 'Showing the photo before this draft. Release to keep it.', beforeShown: 'The photo before this draft',
  replyUndone: 'Undone. The photo is back to how it was.',
  // MAGIC1 A2: strength on the bar, and the likely next words after a draft.
  strength: 'Strength', strengthDown: 'Less Strength', strengthUp: 'More Strength',
  strengthValue: (percent: number) => `${percent.toString()} %`,
  samePhoto: 'Same as your photo: nothing to keep', followUps: 'Next words',
  keepOnPhoto: 'Keep is on the bar over the photo.',
  conversationEmptyBody: `Ask works with ${ASK_TREATMENT_LIST}. It prepares a draft on your photo and checks it; nothing changes your document until you choose Keep.`,
  conversationEmptyExample: 'For example: “warm this up and lift the shadows a little.”',
});

export const ASK_REQUEST_DRAFT_REFUSAL_COPY: Readonly<Record<AskRequestDraftRefusal, string>> = {
  'unsent-words': 'Send or clear your unsent words before using an earlier request as a draft.',
  'checking-source': 'Wait for the current photo check before using an earlier request as a draft.',
  'pending-ingress': 'Another draft is waiting to enter Ask. Use it before choosing an earlier request.',
  composing: 'Finish composing your words before using an earlier request as a draft.',
  unavailable: 'This request is unavailable for drafting in the current Ask session.',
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
  collaborate: { label: 'Work With Me', description: 'Make progress and bring me the choices that matter.' },
  'finish-draft': { label: 'Finish for Me', description: 'Prepare your best editable result for me to keep.' },
};

export const ASK_REFUSAL_COPY: Readonly<Record<CreativeAssignmentRefusalV1, string>> = {
  'invalid-input': 'Review your request before sending it.',
  unsupported: 'This request includes a change this workflow cannot make yet.',
  'needs-source': ASK_COPY.noSource,
  'needs-target': 'Choose and review an area for this part of your request.',
  'needs-clarification': 'A detail in your request needs your answer.',
  'stale-source': ASK_COPY.sourceChanged,
  'stale-attempt': 'The work changed. Review the current direction before continuing.',
  'stale-frame': 'The displayed draft is no longer current. Review the current draft before keeping it.',
  'stale-region': 'Review this area again on the current photo.',
  'stale-context': 'The saved context this draft used changed, so the draft was withdrawn. Your words are kept.',
  'ownership-changed': 'The editable photo changed. Continue from its current state.',
  'proof-unavailable': 'The exact draft has not finished checking. Keep is unavailable.',
  capacity: 'This photo or draft exceeds the currently supported resource limit.',
  // R110: the clause budget is not a resource limit, and the answer to it is not the same answer.
  'clause-budget': 'This asks for more changes than one request can carry. Send it in smaller parts, or withdraw a part you no longer need.',
  cancelled: 'The action was cancelled. Your request is retained.',
  busy: 'The current step must settle before this action is available.',
  'permission-required': 'Review what will be shared before using a model.',
  'allowance-exhausted': 'This sharing agreement’s limits have been used. Review the retained result before continuing.',
  'provider-unavailable': 'The selected model is unavailable. Your local request and draft are retained.',
  'recovery-required': ASK_COPY.recovery,
  'publication-refused': 'This draft could not be kept. Review the current photo before continuing.',
};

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
  idle: 'Ready for your request.', working: 'Working on your draft.', 'draft-ready': 'The checked draft is ready to review.',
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
    idle: view.presentation === 'progressive-draft' ? ASK_COPY.draftPreview : view.presentation === 'exact-draft' ? ASK_COPY.checkedDraft : ASK_COPY.readyNext,
    interpreting: 'Understanding Your Request…', proposing: 'Preparing a Direction…', rendering: 'Preparing Your Draft…',
    evaluating: ASK_COPY.checkingDraft, 'awaiting-choice': 'Your Choice', 'pause-requested': 'Pausing after this step…',
    paused: 'Work Paused', stopping: 'Stopping…', stopped: 'Work Stopped',
  };
  return phases[view.execution];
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
  if (view.refusal) return ASK_REFUSAL_COPY[view.refusal];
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
export type AskStarter = Readonly<{ id: string; label: string; text: string; group?: 'fixes' | 'moods' | 'finishing'; property?: CreativeAssignmentPropertyV1; look?: string }>;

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

export const ASK_SUBJECT_STARTERS: readonly AskStarter[] = Object.freeze([
  { id: 'blur-background', label: 'Blur background', text: 'Blur the background' },
  { id: 'darken-background', label: 'Darken background', text: 'Darken the background' },
  { id: 'colour-pop', label: 'Colour pop', text: 'Colour pop' },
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

/** Requests for the image engine; offered only while it is connected, because the on-device edits cannot serve them. */
export const ASK_ENGINE_STARTERS: readonly AskStarter[] = Object.freeze([
  Object.freeze({ id: 'white-background', label: 'White Background', text: 'Put the product on a pure white background, centered, filling most of the frame.' }),
  Object.freeze({ id: 'contact-shadow', label: 'Add a Shadow', text: 'Add a soft, natural contact shadow under the product.' }),
  Object.freeze({ id: 'recolor', label: 'Recolor…', text: 'Recolor the product to ' }),
]);

/**
 * Requests only the image service can serve (GIA-ASK decision 3): offered beside the engine's own starters only while
 * the engine is connected and the person's remembered setup lets the image service edit the photo. Each leaves the
 * cursor where the person names the scene or the thing to remove.
 */
export const ASK_IMAGE_STARTERS: readonly AskStarter[] = Object.freeze([
  Object.freeze({ id: 'place-in-scene', label: 'Place in a Scene…', text: 'Place the product in ' }),
  Object.freeze({ id: 'remove', label: 'Remove…', text: 'Remove ' }),
]);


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
  if (result.source !== 'layered') return ASK_REFUSAL_COPY[result.reason];
  const reason = result.layerReason ? ASK_LAYER_REASON_COPY[result.layerReason] : 'a layer structure quick edits cannot handle';
  const count = result.layers === undefined ? '' : ` with ${countNoun(result.layers, 'layer')}`;
  const editable = result.editableLayers ? ` Its ${countNoun(result.editableLayers, 'editable layer')} would lose editability if flattened.` : '';
  return `This document${count} has ${reason}.${editable}`;
}
