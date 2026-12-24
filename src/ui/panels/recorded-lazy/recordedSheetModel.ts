/**
 * Pure model for the Record/Stop flow and the Automation sheet (plan rec-automate,
 * decision 11). Nothing here writes storage, calls a provider or touches the
 * editor store: the sheet calls `saveRecordedAutomation` and the History panel
 * passes the live undo stack in.
 */

import type { HistoryRecipeRangeV1 } from '@/lib/automation/recipe/historyRecipeRecorder';
import { describeRecordedBindingV1, describeRecordedConstraintV1, describeRecordedSteerChipV1 } from '@/lib/automation/recorded/recordedAutomationCopy';
import {
  RECORDED_AUTOMATION_LIMITS,
  RECORDED_AUTOMATION_SCHEMA,
  type RecordedAutomationV1,
  type RecordedBindingV1,
  type RecordedConstraintV1,
  type RecordedStepV1,
} from '@/lib/automation/recorded/recordedAutomationTypes';
import { normalizeRecordedSteerTextV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import { RECORDED_GENERALIZE_THRESHOLDS, sayRoleLayerV1 } from '@/lib/automation/recorded/recordedGeneralize';
import { parseRecordedSteerV1, splitRecordedSteerPhrasesV1 } from '@/lib/automation/recorded/recordedSteer';
import { arrowText, countNoun } from '@/lib/shell/copyFormat';
import type { Command } from '@/state/history';

/** Where a recording started: the document and the command just before the first recorded one. */
export interface RecordedSessionV1 {
  readonly documentId: string;
  readonly startIndex: number;
  /** `undoStack[startIndex - 1]` at Record time, or null when the stack was empty. */
  readonly anchor: Command | null;
}

export type RecordedStopRefusalV1 = 'nothing-recorded' | 'document-changed' | 'history-rewound';

export type RecordedStopResultV1 =
  | Readonly<{ ok: true; range: HistoryRecipeRangeV1 }>
  | Readonly<{ ok: false; reason: RecordedStopRefusalV1 }>;

export const RECORDED_SHEET_COPY = Object.freeze({
  record: 'Record',
  recordHint: 'Record the next steps so you can repeat them on other photos',
  stop: 'Stop',
  cancel: 'Cancel recording',
  title: 'Automation',
  description: 'These steps will be repeated on other photos. Check where each one goes.',
  deleteStep: 'Delete step',
  guideLabel: 'Guide it',
  guidePlaceholder: 'e.g. skip photos with people',
  removeRule: 'Remove',
  notUnderstood: 'Not understood — ignored',
  /** A Not understood phrase that never left this computer: the automation ignores it and no model saw it. */
  notUnderstoodNotSent: 'Not understood · not sent',
  /** A Not understood phrase a steering send carried (or may have): said so, never "not sent". */
  notUnderstoodSent: 'Not understood · sent to a model',
  nothingToApply: 'nothing to apply this to',
  undoRemove: 'Undo',
  removedRule: 'Removed',
  nameLabel: 'Name',
  defaultName: 'My automation',
  save: 'Save as Automation',
  saveToFile: 'Save to File…',
  close: 'Close',
  noSteps: 'No steps left. Close this and record again.',
  noneRepeatable: 'None of these changes can be repeated yet.',
  notRecorded: 'not recorded',
  notRecordedWhy: 'This kind of change can’t be repeated on other photos yet, so it was left out.',
  truncated: 'Only the first ' + countNoun(RECORDED_AUTOMATION_LIMITS.maxSteps, 'step') + ' were kept. The rest were left out.',
  modelDecided: 'A model chose this place. Check it before you save.',
  'nothing-recorded': 'Nothing was recorded. Make a change to the photo, then press Stop.',
  'document-changed': 'The recording stopped because another photo was opened.',
  'history-rewound': 'The recording stopped because steps before it were undone.',
  fileSaved: 'Automation file saved',
  fileCancelled: 'Not saved to a file.',
  fileDownloaded: 'Download started. Check it arrived; closing still asks until you Save.',
  fileRefused: 'This automation could not be written to a file.',
  discardQuestion: 'Discard these recorded steps? They have not been saved.',
  discard: 'Discard',
  keepEditing: 'Keep Editing',
  savedWhere: 'Run it from a project’s ' + arrowText('⋯ menu', 'Run Automation…'),
  cancelShort: 'Cancel',
  stoppedShort: { 'nothing-recorded': 'Nothing recorded', 'document-changed': 'Recording stopped', 'history-rewound': 'Recording stopped' },
  lockedWhileSending: 'Locked while sending, so what is shown stays what is leaving.',
  sameSpot: 'Same spot on every photo',
  heldRow: 'Can’t repeat yet. The reason is beside Save.',
} as const);

/** Short visible labels; the full sentence each stands for stays as the control's accessible name or sr-only text. */
export const RECORDED_SHEET_SHORT_COPY = Object.freeze({
  steps: 'Steps',
  checkWithModel: 'Check with a model',
  askModel: 'Ask a model',
  setUpModel: 'Set up a model…',
  whatThisDoes: 'What this does',
  sends: 'Sends:',
  locked: 'Locked while sending',
  truncated: 'First ' + countNoun(RECORDED_AUTOMATION_LIMITS.maxSteps, 'step') + ' kept',
  noRecipient: 'No model set up',
  goTo: 'Go to',
} as const);

export function recordingStepsLabelV1(count: number): string {
  return 'Recording ' + count.toString() + (count === 1 ? ' step…' : ' steps…');
}

/** The visible strip label; the dot and the full label say it is recording. */
export function recordingStepsShortV1(count: number): string {
  return count.toString() + (count === 1 ? ' step' : ' steps');
}

const heldWhy = new WeakMap<RecordedStepV1, string>();
const heldPlaceClears = new WeakMap<RecordedStepV1, boolean>();

/**
 * Called by the held-step check (lazy chunk) so the reason below names the cause the compiler found, and offers another
 * place only when the check found one of the step's other places that the compiler does not hold.
 */
export function rememberHeldWhyV1(step: RecordedStepV1, why: string, placeClears: boolean): void {
  heldWhy.set(step, why);
  heldPlaceClears.set(step, placeClears);
}

const HELD_WHY_COPY: Readonly<Record<string, string>> = Object.freeze({
  thin: 'its box is too thin to place on a photo',
  'after-frame': 'its place is measured on the photo before the frame step, and the frame moves it',
  'part-after-frame': 'its place is measured on the photo before the frame step, and the frame moves it',
  'after-reframe': 'a box can’t be placed after the photo is straightened or resized',
  'part-after-reframe': 'its place is measured on the photo before it is straightened or resized',
  'protect-box': 'the area it protects is measured on the photo before it is framed, straightened or resized',
  'too-many': 'there are too many steps of this kind to repeat',
  'second-reframe': 'only one framing step can repeat',
  'editor-only': 'this effect works only in the editor, not on a set of photos',
  invalid: 'the steps together can’t be repeated',
  marked: 'it was recorded in a way that can’t repeat',
});

/** Why Save is off, shown beside the buttons: the first held step and the real cause. */
export function recordedSaveBlockedReasonV1(held: readonly RecordedStepV1[]): string | null {
  const step = held[0];
  if (!step) return null;
  const cause = HELD_WHY_COPY[heldWhy.get(step) ?? 'invalid'] ?? HELD_WHY_COPY.invalid!;
  const fix = heldPlaceClears.get(step) === true ? 'Choose another place or delete it to save.' : 'Delete it to save.';
  return '“' + step.say + '” can’t repeat yet: ' + cause + '. ' + fix;
}

/** The same refusal in a few words for the footer; the full cause stays beside it for screen readers and as its tooltip. */
export function recordedSaveBlockedShortV1(held: readonly RecordedStepV1[]): string | null {
  const step = held[0];
  if (!step) return null;
  return '“' + step.say + '” can’t repeat yet. ' + (heldPlaceClears.get(step) === true ? 'Pick another place or delete it.' : 'Delete it to save.');
}

export function askModelCardTitleV1(count: number): string {
  return 'Decide ' + count.toString() + (count === 1 ? ' step' : ' steps');
}

export const RECORDED_ASK_MODEL_COPY = Object.freeze({
  body: 'Some steps could go more than one way. Until they are decided, they repeat exactly as recorded.',
  onDevice: 'Nothing has been sent yet. You can save without sending.',
} as const);

/** One press of Send, as it actually went out: who it went to, the exact text and the picture's bytes digest, if any. */
export interface RecordedAskSendSnapshotV1 {
  readonly sourceId: string;
  readonly recipient: string;
  readonly text: string;
  readonly pictureDigest: string | null;
  /** A steering send only: the Not understood phrases it carried, so the sheet can show each as sent. */
  readonly phrases?: readonly string[];
}

/** Which ask a send came from: the steering ask, or the decide/check ask (one pipeline, one history). */
export type RecordedAskSendKindV1 = 'steer' | 'compile';

/** How a logged press of Send ended: in flight, at least one turn left, nothing left (refused or cached), or failed without a result. */
export type RecordedSendLogStatusV1 = 'sending' | 'sent' | 'not-sent' | 'unknown';

/** One press of Send, logged by the sheet at the press and updated with its outcome, so a card remount never forgets it. */
export interface RecordedSendLogEntryV1 extends RecordedAskSendSnapshotV1 {
  readonly id: number;
  readonly kind: RecordedAskSendKindV1;
  /** ISO time Send was pressed. */
  readonly pressedAt: string;
  readonly status: RecordedSendLogStatusV1;
}

/** The last press of that kind that actually left (status sent), or null. */
export function lastSentOfKindV1(log: readonly RecordedSendLogEntryV1[], kind: RecordedAskSendKindV1): RecordedSendLogEntryV1 | null {
  for (let index = log.length - 1; index >= 0; index -= 1) if (log[index]!.kind === kind && log[index]!.status === 'sent') return log[index]!;
  return null;
}

/** The latest press of that kind, whatever its outcome, or null. */
export function latestSendOfKindV1(log: readonly RecordedSendLogEntryV1[], kind: RecordedAskSendKindV1): RecordedSendLogEntryV1 | null {
  for (let index = log.length - 1; index >= 0; index -= 1) if (log[index]!.kind === kind) return log[index]!;
  return null;
}

/** Status of a settled send: turns spent means sent; none means nothing left this computer. */
export function sendLogStatusOfTurnsV1(turns: number): RecordedSendLogStatusV1 {
  return turns > 0 ? 'sent' : 'not-sent';
}

function timeOf(pressedAt: string | undefined): string {
  if (!pressedAt) return '';
  const date = new Date(pressedAt);
  if (Number.isNaN(date.getTime())) return '';
  return ' (at ' + date.getHours().toString().padStart(2, '0') + ':' + date.getMinutes().toString().padStart(2, '0') + ')';
}

/** never: no press yet; sending: in flight; sent: at least one turn left; not-sent: refused or cached (0 turns); unknown: the send failed without a result. */
export type RecordedAskSendPhaseV1 = 'never' | 'sending' | 'sent' | 'not-sent' | 'unknown';

/** Whether what the card shows now is still what that send carried. */
export function askSendMatchesV1(sent: RecordedAskSendSnapshotV1, sourceId: string | null, text: string | null, pictureDigest: string | null): boolean {
  return sent.sourceId === sourceId && sent.text === text && sent.pictureDigest === pictureDigest;
}

function what(snapshot: RecordedAskSendSnapshotV1): string {
  return snapshot.pictureDigest ? 'the text and the picture' : 'the text';
}

function sentLine(sent: RecordedAskSendSnapshotV1 & { readonly pressedAt?: string }, matches: boolean): string {
  return 'Sent to ' + sent.recipient + '. What went: ' + what(sent) + ' shown when you pressed Send' + timeOf(sent.pressedAt) + '.'
    + (matches ? ' You can save without sending again.' : ' What is shown now has changed since, so it no longer matches that send.');
}

/**
 * The line beside Send. It states only what happened: the latest press (`attempt`) and the last send that
 * actually left (`lastSent`, at least one turn), never the current selection or the current text.
 */
export function askSentNoteV1(
  phase: RecordedAskSendPhaseV1,
  attempt: RecordedAskSendSnapshotV1 | null,
  lastSent: RecordedAskSendSnapshotV1 | null,
  matches: boolean,
  /** While sending: whether what the card shows now is still what is leaving. */
  attemptMatches = true,
): string {
  if (phase === 'sending' && attempt) {
    return 'Sending to ' + attempt.recipient + ' now: ' + what(attempt)
      + (attemptMatches ? ' shown is leaving this computer.' : ' as it was when you pressed Send is leaving this computer; what is shown now has changed since.');
  }
  if (phase === 'unknown' && attempt) {
    return 'The send to ' + attempt.recipient + ' failed. It is not known whether this reached ' + attempt.recipient + '.';
  }
  if (phase === 'not-sent') return 'Nothing was sent this time.' + (lastSent ? ' Earlier: ' + sentLine(lastSent, matches) : ' You can save without sending.');
  // 'never' with a lastSent: this card was remounted after an earlier real send; the sheet's log remembers it.
  if ((phase === 'sent' || phase === 'never') && lastSent) return sentLine(lastSent, matches);
  return RECORDED_ASK_MODEL_COPY.onDevice;
}

export function startRecordedSessionV1(documentId: string, undoStack: readonly Command[]): RecordedSessionV1 {
  return { documentId, startIndex: undoStack.length, anchor: undoStack[undoStack.length - 1] ?? null };
}

/** Recorded steps so far, or the reason the recording can no longer stop cleanly. */
export function recordedSessionStatusV1(
  session: RecordedSessionV1,
  documentId: string | null,
  undoStack: readonly Command[],
): Readonly<{ ok: true; count: number }> | Readonly<{ ok: false; reason: Exclude<RecordedStopRefusalV1, 'nothing-recorded'> }> {
  if (documentId !== session.documentId) return { ok: false, reason: 'document-changed' };
  if (undoStack.length < session.startIndex) return { ok: false, reason: 'history-rewound' };
  const anchor = session.startIndex === 0 ? null : undoStack[session.startIndex - 1] ?? null;
  if (anchor !== session.anchor) return { ok: false, reason: 'history-rewound' };
  return { ok: true, count: undoStack.length - session.startIndex };
}

export function stopRecordedSessionV1(
  session: RecordedSessionV1,
  documentId: string | null,
  undoStack: readonly Command[],
): RecordedStopResultV1 {
  const status = recordedSessionStatusV1(session, documentId, undoStack);
  if (!status.ok) return status;
  if (status.count === 0) return { ok: false, reason: 'nothing-recorded' };
  return { ok: true, range: { startIndex: session.startIndex, endIndex: undoStack.length - 1 } };
}

function stableKey(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stableKey).join(',') + ']';
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).sort().map((key) => JSON.stringify(key) + ':' + stableKey(record[key])).join(',') + '}';
  }
  return JSON.stringify(value) ?? 'undefined';
}

/** The bindings the chip menu offers: the current one first, then the step's other candidates. */
export function stepBindingChoicesV1(step: RecordedStepV1): readonly RecordedBindingV1[] {
  const seen = new Set<string>([stableKey(step.binding)]);
  const choices: RecordedBindingV1[] = [step.binding];
  for (const candidate of step.candidates ?? []) {
    const key = stableKey(candidate);
    if (seen.has(key)) continue;
    seen.add(key);
    choices.push(candidate);
  }
  return choices;
}

/** Picks one of the step's offered bindings (a copy: the stored validator refuses a binding shared with a candidate); anything else leaves the steps unchanged. */
export function withStepBindingV1(steps: readonly RecordedStepV1[], stepId: string, binding: RecordedBindingV1): readonly RecordedStepV1[] {
  const key = stableKey(binding);
  let changed = false;
  const next = steps.map((step) => {
    if (step.id !== stepId || step.status === 'cannot-repeat') return step;
    const choice = stepBindingChoicesV1(step).find((entry) => stableKey(entry) === key);
    if (!choice) return step;
    changed = true;
    // A role-layer title names its place: a new place gets a new title (a model's title holds only until then).
    const say = step.kind === 'role-layer' && stableKey(step.binding) !== key ? sayRoleLayerV1(step.literal, choice) : step.say;
    return { ...step, binding: structuredClone(choice), status: 'decided', say } as RecordedStepV1;
  });
  return changed ? next : steps;
}

/** A change in the recorded range that kept nothing to repeat (from `recordedFromHistoryV1`'s `unrecorded`). */
export interface RecordedUnrecordedV1 {
  readonly historyIndex: number;
  readonly label: string;
}

export type RecordedSheetRowV1 =
  | Readonly<{ kind: 'step'; step: RecordedStepV1 }>
  | Readonly<{ kind: 'unrecorded'; entry: RecordedUnrecordedV1 }>;

/** The sheet's rows in History order: each change that was not recorded sits before the first step recorded after it. */
export function recordedSheetRowsV1(steps: readonly RecordedStepV1[], unrecorded: readonly RecordedUnrecordedV1[]): RecordedSheetRowV1[] {
  const rows: RecordedSheetRowV1[] = [];
  const left = [...unrecorded].sort((a, b) => a.historyIndex - b.historyIndex);
  for (const step of steps) {
    while (left.length > 0 && left[0]!.historyIndex < step.from.historyIndex) rows.push({ kind: 'unrecorded', entry: left.shift()! });
    rows.push({ kind: 'step', step });
  }
  for (const entry of left) rows.push({ kind: 'unrecorded', entry });
  return rows;
}

/** Steps a model's answer moved from "needs a decision" to decided. */
export function modelDecidedStepIdsV1(before: readonly RecordedStepV1[], after: readonly RecordedStepV1[]): string[] {
  const open = new Set(before.filter((step) => step.status === 'needs-decision').map((step) => step.id));
  return after.filter((step) => open.has(step.id) && step.status === 'decided').map((step) => step.id);
}

export function withoutStepV1(steps: readonly RecordedStepV1[], stepId: string): readonly RecordedStepV1[] {
  return steps.filter((step) => step.id !== stepId);
}

/** The place menu's words for a binding: a canvas box reads "Same spot on every photo". */
export function placeChoiceLabelV1(binding: RecordedBindingV1): string {
  return binding.kind === 'relative-box' && binding.of === 'canvas' ? RECORDED_SHEET_COPY.sameSpot : describeRecordedBindingV1(binding);
}

/**
 * The place menu's own words, shortened: the step title already says what the step does, so the menu says only
 * where ("On every photo: the product" reads "Every photo · product"). Anything it does not recognise stays whole.
 */
export function placeChoiceShortV1(binding: RecordedBindingV1): string {
  const full = placeChoiceLabelV1(binding);
  const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
  const bare = (text: string) => text.replace(/^the /u, '');
  let match: RegExpMatchArray | null;
  if (full === RECORDED_SHEET_COPY.sameSpot) return 'Same spot';
  if (full === 'Exactly as recorded') return 'As recorded';
  if (full === 'The same size frame around the product') return 'Same frame · product';
  if ((match = /^On every photo: (.+)$/u.exec(full))) return 'Every photo · ' + bare(match[1]!);
  if ((match = /^Same spot every time: (.+) of the photo$/u.exec(full))) return 'Same spot · ' + match[1]!;
  if ((match = /^Same spot on (.+)$/u.exec(full))) return 'Same spot · ' + bare(match[1]!);
  if ((match = /^Kept at the (.+) of (.+)$/u.exec(full))) return cap(match[1]!) + ' · ' + bare(match[2]!);
  return full;
}

/** "What is sent", as a few words each, for the compact line beside Send; the full sentence stays for screen readers and the tooltip. */
export function askSentPartsV1(kind: 'compile' | 'compile-picture' | 'compile-picture-waiting' | 'steer'): readonly string[] {
  switch (kind) {
    case 'steer': return ['phrases not understood', 'rule list', 'no photo or steps'];
    case 'compile-picture': return ['step names', 'choices', 'guide text', 'marked-up picture'];
    case 'compile-picture-waiting': return ['step names', 'choices', 'guide text', 'marked-up picture (drawing…)'];
    default: return ['step names', 'choices', 'guide text', 'no photo'];
  }
}

export function needsDecisionCountV1(steps: readonly RecordedStepV1[]): number {
  return steps.filter((step) => step.status === 'needs-decision').length;
}

export interface RecordedSteerChipV1 {
  readonly key: string;
  readonly label: string;
  readonly constraint: RecordedConstraintV1;
}

export interface RecordedSteerViewV1 {
  /** Mapped rules the person has not removed, one chip each. */
  readonly chips: readonly RecordedSteerChipV1[];
  /** Phrases no rule understood; shown as "Not understood — ignored". */
  readonly unmapped: readonly string[];
  /** What the automation stores: kept chips, then the unmapped phrases. */
  readonly constraints: readonly RecordedConstraintV1[];
  /**
   * Rules the text still asks for that the person removed, shown struck through with Undo so retyping a phrase never
   * leaves the sheet silent (rec-steerpin F8b). Absent: none.
   */
  readonly removedChips?: readonly RecordedSteerChipV1[];
}

/** Live steps captured by `recordedSteerViewV1` so `withKeptModelRulesV1` can drop dangling step-bound constraints without changing the view shape. */
const steerViewSteps = new WeakMap<RecordedSteerViewV1, readonly RecordedStepV1[]>();

/** Binding kinds allowed per step kind, matching `parseRecordedBindingV1`. */
const STEP_ALLOWED_BINDINGS: Readonly<Record<RecordedStepV1['kind'], ReadonlySet<RecordedBindingV1['kind']>>> = {
  'role-layer': new Set(['role', 'relative-box', 'literal']),
  reframe: new Set(['frame', 'relative-box', 'literal']),
  document: new Set(['anchor', 'relative-box', 'literal']),
};

/** True when every `stepId` the constraint references still exists in `steps` with a valid kind and frame order. */
function constraintMatchesStepsV1(constraint: RecordedConstraintV1, steps: readonly RecordedStepV1[]): boolean {
  if (constraint.kind === 'pin') {
    const stepIndex = steps.findIndex((candidate) => candidate.id === constraint.stepId);
    if (stepIndex < 0) return false;
    const step = steps[stepIndex]!;
    if ('color' in constraint) return step.kind === 'role-layer';
    if (!STEP_ALLOWED_BINDINGS[step.kind].has(constraint.binding.kind)) return false;
    if (constraint.binding.kind === 'relative-box' && constraint.binding.of !== 'canvas') {
      const frameAt = steps.findIndex((candidate) => candidate.kind === 'reframe' && candidate.status !== 'cannot-repeat');
      if (frameAt >= 0 && stepIndex > frameAt) return false;
    }
    return true;
  }
  if (constraint.kind === 'tone' && constraint.stepId !== undefined) {
    const step = steps.find((candidate) => candidate.id === constraint.stepId);
    return step !== undefined && step.kind === 'role-layer';
  }
  return true;
}

/** Turns the Guide it text into chips at once; `removed` holds chip keys the person removed. */
export function recordedSteerViewV1(text: string, steps: readonly RecordedStepV1[], removed: ReadonlySet<string>): RecordedSteerViewV1 {
  const parsed = parseRecordedSteerV1(text, steps);
  const chips: RecordedSteerChipV1[] = [];
  const unmapped: string[] = [];
  const constraints: RecordedConstraintV1[] = [];
  const removedChips: RecordedSteerChipV1[] = [];
  for (const constraint of parsed.constraints) {
    if (constraint.kind === 'unmapped') {
      unmapped.push(constraint.text);
      constraints.push(constraint);
      continue;
    }
    const key = stableKey(constraint);
    if (chips.some((chip) => chip.key === key) || removedChips.some((chip) => chip.key === key)) continue;
    const chip = { key, label: describeRecordedSteerChipV1(constraint, steps), constraint };
    if (removed.has(key)) {
      removedChips.push(chip);
      continue;
    }
    chips.push(chip);
    constraints.push(constraint);
  }
  const view: RecordedSteerViewV1 = { chips, unmapped, constraints, ...(removedChips.length > 0 ? { removedChips } : {}) };
  steerViewSteps.set(view, steps);
  return view;
}

/** Keys of the kept chips whose rule has nothing to act on (`ignoredConstraints` of the hold check), shown dashed. */
export function recordedIgnoredChipKeysV1(chips: readonly RecordedSteerChipV1[], ignored: readonly RecordedConstraintV1[]): ReadonlySet<string> {
  const keys = new Set(ignored.filter((constraint) => constraint.kind !== 'unmapped').map(stableKey));
  return new Set(chips.filter((chip) => keys.has(chip.key)).map((chip) => chip.key));
}

/** Phrases of the kept model rules whose every rule has nothing to act on, shown dashed like an on-device chip. */
export function recordedIgnoredKeptRulesV1(kept: readonly Readonly<{ phrase: string; constraints: readonly RecordedConstraintV1[] }>[], ignored: readonly RecordedConstraintV1[]): ReadonlySet<string> {
  const keys = new Set(ignored.filter((constraint) => constraint.kind !== 'unmapped').map(stableKey));
  return new Set(kept.filter((rule) => rule.constraints.length > 0 && rule.constraints.every((constraint) => keys.has(stableKey(constraint)))).map((rule) => rule.phrase));
}

/**
 * The steering text to save: a phrase is dropped when this device maps it to rules and the person removed every one of
 * them, so a removed rule's words are not kept as guide text with nothing behind them (rec-steerpin F8b). Phrases no
 * rule maps, and any text with nothing removed, are kept as typed.
 */
export function recordedSteerSavedTextV1(text: string, steps: readonly RecordedStepV1[], removed: ReadonlySet<string>): string {
  if (removed.size === 0) return text;
  const phrases = splitRecordedSteerPhrasesV1(text);
  const kept = phrases.filter((phrase) => {
    const mapped = parseRecordedSteerV1(phrase, steps).constraints.filter((constraint) => constraint.kind !== 'unmapped');
    return mapped.length === 0 || !mapped.every((constraint) => removed.has(stableKey(constraint)));
  });
  return kept.length === phrases.length ? text : kept.map((phrase) => phrase.replace(/[.!?;\s]+$/u, '') + '.').join(' ');
}

/**
 * The steering text a model request carries, built only from the kept chips' own wording (one "label." per kept,
 * understood rule, in chip order, each once), never from the person's raw text. So nothing shown as "Not
 * understood — ignored", and no removed chip, can ride along, whatever separated it from a kept phrase; and "Show
 * the exact text" is exactly this string. Empty when there is no steering text or no kept chip. Stops before the
 * steering length limit so the packer never refuses it.
 */
export function recordedSteerSentTextV1(text: string, _steps: readonly RecordedStepV1[], kept: readonly RecordedConstraintV1[]): string {
  if (text.trim().length === 0) return '';
  const seen = new Set<string>();
  const sent: string[] = [];
  let length = 0;
  for (const constraint of kept.slice(0, RECORDED_AUTOMATION_LIMITS.maxConstraints)) {
    if (constraint.kind === 'unmapped') continue;
    const key = stableKey(constraint);
    if (seen.has(key)) continue;
    seen.add(key);
    const phrase = describeRecordedConstraintV1(constraint).replace(/[.\s]+$/u, '') + '.';
    const next = length + (sent.length > 0 ? 1 : 0) + phrase.length;
    if (next > RECORDED_AUTOMATION_LIMITS.maxSteerChars) break;
    sent.push(phrase);
    length = next;
  }
  return sent.join(' ');
}

export interface RecordedAutomationDraftV1 {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly steerText: string;
  readonly constraints: readonly RecordedConstraintV1[];
  readonly steps: readonly RecordedStepV1[];
  /** Chip keys the person removed: phrases asking only for those are not saved as guide text. */
  readonly removed?: ReadonlySet<string>;
}

export function recordedAutomationIdV1(now: number, random: number): string {
  return 'recorded-' + Math.max(0, Math.floor(now)).toString(36) + '-' + Math.floor(Math.abs(random) * 1e8).toString(36);
}

/** The stored automation; validation happens in `saveRecordedAutomation`. */
export function recordedAutomationFromDraftV1(draft: RecordedAutomationDraftV1): RecordedAutomationV1 {
  const name = draft.name.trim().slice(0, RECORDED_AUTOMATION_LIMITS.maxNameChars) || RECORDED_SHEET_COPY.defaultName;
  const steerText = draft.removed ? recordedSteerSavedTextV1(draft.steerText, draft.steps, draft.removed) : draft.steerText;
  const text = normalizeRecordedSteerTextV1(steerText).trim().slice(0, RECORDED_AUTOMATION_LIMITS.maxSteerChars);
  return {
    schema: RECORDED_AUTOMATION_SCHEMA,
    id: draft.id,
    name,
    createdAt: draft.createdAt,
    steer: text ? { text, history: [] } : null,
    constraints: text ? draft.constraints.slice(0, RECORDED_AUTOMATION_LIMITS.maxConstraints) : [],
    steps: draft.steps,
  };
}

/** A plain file name for Save to File…: letters, digits and dashes only. */
export function recordedAutomationFileNameV1(name: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return (base || 'automation') + '.automation.json';
}

export const RECORDED_ASK_SEND_COPY = Object.freeze({
  recipientLabel: 'Send to',
  noRecipient: 'No model is set up on this computer. Steps that are not decided repeat exactly as recorded.',
  whatIsSent: 'What is sent: the step names, their choices in plain words and your guide text. No photo is sent.',
  /** Only while the ticked picture is the one shown below and goes with the text. */
  whatIsSentWithPicture: 'What is sent: the step names, their choices in plain words, your guide text and the marked-up picture shown below.',
  /** Ticked, still drawing: Send is off until the picture is shown. */
  whatIsSentPictureWaiting: 'What is sent: the step names, their choices in plain words, your guide text and the marked-up picture, once it is shown below.',
  showText: 'Exact text',
  send: 'Send',
  sending: 'Waiting for the model…',
  cancel: 'Stop waiting',
  packRefused: 'These steps cannot be packed for a model. Save them as they are.',
} as const);

/** The recipient as the person reads it: its name without version numbers, and how the text goes. */
export function askRecipientLabelV1(source: Readonly<{ id: string; label: string; billing: string }>): string {
  // A web source's label already names the recipient and the person's own key.
  if (source.id.startsWith('web-')) return source.label;
  const name = source.label
    .replace(/\([^)]*\)/gu, ' ')
    .split(/\s+/u)
    .filter((word) => word && !/^v?\d[\w.-]*$/iu.test(word) && word.toUpperCase() !== 'CLI')
    .join(' ') || source.label.replace(/\([^)]*\)/gu, ' ').replace(/\s+/gu, ' ').trim() || source.id;
  return name + (source.billing === 'free' ? ' (stays on this Mac)' : ' (your sign-in)');
}

/** The line shown while a send is out, counting whole seconds. */
export function askWaitingCopyV1(seconds: number): string {
  return 'Waiting for the model… ' + Math.max(0, Math.floor(seconds)) + ' s';
}

/** The sheet's one way into the model asks: it opens both the guide card and the places card. */
export const RECORDED_ASK_ONE_OPEN_V1 = 'Ask a model to understand your guide and check where each step goes';

/** "Ask a model to understand these": the not understood phrases only, never a picture or the steps. */
export const RECORDED_STEER_ASK_COPY = Object.freeze({
  open: RECORDED_ASK_ONE_OPEN_V1,
  title: 'What do these mean?',
  /** The guide card's Send, named apart from the places card's Send; it starts with the visible word. */
  sendLabel: 'Send the phrases not understood',
  whatIsSent: 'What is sent: only the phrases marked Not understood and the list of rules this app knows. No photo and no steps are sent.',
  keep: 'Keep',
  discard: 'Remove',
  noMatch: 'The model found no rule for these. They stay ignored.',
  gaveUp: 'No usable answer came back. Nothing changed.',
  suggested: 'Suggested rule',
} as const);

/** One model-mapped rule the person kept: replaces its phrase's Not understood entry. */
export interface RecordedKeptModelRuleV1 {
  readonly phrase: string;
  readonly label: string;
  readonly constraints: readonly RecordedConstraintV1[];
}

/**
 * The steering view with kept model rules applied: each kept rule whose phrase is still Not understood takes that
 * phrase's place (chip in, Not understood entry out). A kept rule whose phrase is gone from the text drops out,
 * and constraints whose `stepId` no longer exists (or no longer fits) are dropped; rules left with no constraints
 * drop out of `kept` so Save and Save to File never emit a dangling `stepId`.
 */
export function withKeptModelRulesV1(
  view: RecordedSteerViewV1,
  kept: readonly RecordedKeptModelRuleV1[],
  steps?: readonly RecordedStepV1[],
): RecordedSteerViewV1 & { readonly kept: readonly RecordedKeptModelRuleV1[] } {
  const liveSteps = steps ?? steerViewSteps.get(view);
  const active: { readonly rule: RecordedKeptModelRuleV1; readonly constraints: readonly RecordedConstraintV1[] }[] = [];
  for (const rule of kept) {
    if (!view.unmapped.includes(rule.phrase)) continue;
    const surviving = liveSteps
      ? rule.constraints.filter((constraint) => constraintMatchesStepsV1(constraint, liveSteps))
      : rule.constraints;
    if (surviving.length === 0) continue;
    active.push({ rule, constraints: surviving });
  }
  if (active.length === 0) return { ...view, kept: [] };
  const phrases = new Set(active.map((entry) => entry.rule.phrase));
  const constraints: RecordedConstraintV1[] = [];
  for (const constraint of view.constraints) {
    if (constraint.kind === 'unmapped' && phrases.has(constraint.text)) continue;
    constraints.push(constraint);
  }
  const seen = new Set(constraints.map(stableKey));
  for (const entry of active) {
    for (const constraint of entry.constraints) {
      const key = stableKey(constraint);
      if (seen.has(key) || constraints.length >= RECORDED_AUTOMATION_LIMITS.maxConstraints) continue;
      seen.add(key);
      constraints.push(structuredClone(constraint));
    }
  }
  return {
    chips: view.chips,
    unmapped: view.unmapped.filter((text) => !phrases.has(text)),
    constraints,
    ...(view.removedChips ? { removedChips: view.removedChips } : {}),
    kept: active.map((entry) => entry.rule),
  };
}

/** The one line shown after a send. Only an answer changes the steps; every other outcome leaves them as recorded. */
export function askModelResultCopyV1(result: Readonly<{ status: string; turns: number; reason?: string }>, decided: number): string {
  switch (result.status) {
    case 'answered':
    case 'cached':
      return 'The model decided ' + countNoun(decided, 'step') + '. Check ' + (decided === 1 ? 'it' : 'them') + ' before you save.';
    case 'refused':
      return result.reason === 'provider-unavailable' ? RECORDED_ASK_SEND_COPY.noRecipient : 'Nothing was sent. The steps stay as recorded.';
    default:
      return result.reason === 'cancelled'
        ? 'Stopped. The steps stay as recorded.'
        : 'The model did not give a usable answer. The steps stay as recorded.';
  }
}

/**
 * The line after a decide answer the sheet partly held back: steps it applied are announced as decided, held-back ones
 * never are; they wait, marked, until the person clicks Use this.
 */
export function askModelHeldBackCopyV1(decided: number, heldBack: number): string {
  const held = (heldBack === 1 ? 'The model’s place for ' : 'The model’s places for ') + countNoun(heldBack, 'step') + (heldBack === 1 ? ' goes' : ' go')
    + ' against your guide. Check below; nothing is used until you click Use this.';
  if (decided === 0) return held;
  return 'The model decided ' + countNoun(decided, 'step') + '. Check ' + (decided === 1 ? 'it' : 'them') + ' before you save. ' + held;
}

export const RECORDED_CHECK_COPY = Object.freeze({
  open: RECORDED_ASK_ONE_OPEN_V1,
  title: 'Check places',
  body: 'The model looks at where each step goes and may suggest another place. Nothing changes unless you click Use this.',
  nothingToCheck: 'Each step has only one place it can go, so there is nothing for a model to check.',
  suggests: 'The model suggests:',
  /** The short visible lead of a suggestion row ("Model: Whole photo"). */
  suggestsShort: 'Model:',
  use: 'Use this',
  ignore: 'Ignore',
  againstGuide: 'Goes against your guide',
  agreed: 'The model suggested no changes.',
} as const);

/**
 * The steps as a check sends them: each step the sheet offers two or more places for is asked about as a step to
 * decide, with exactly the sheet's choices (its current place first). Other steps go as they are.
 */
export function recordedCheckViewV1(steps: readonly RecordedStepV1[]): RecordedStepV1[] {
  return steps.map((step) => {
    if (step.status === 'cannot-repeat') return step;
    const choices = stepBindingChoicesV1(step);
    if (choices.length < 2) return step;
    // Deep-clone candidates so choices[0] never aliases step.binding (canonicalStableJson rejects aliases).
    return { ...step, status: 'needs-decision', candidates: choices.map((choice) => structuredClone(choice)) } as RecordedStepV1;
  });
}

export interface RecordedCheckSuggestionV1 {
  readonly stepId: string;
  readonly binding: RecordedBindingV1;
  /** The model's own one line for this step at that place, when it gave one. */
  readonly say?: string;
  /**
   * A decide answer held back because it goes against the guide: the step exactly as the model made it (a found
   * object's noun included), which Use this puts in place as is.
   */
  readonly step?: RecordedStepV1;
}

/** The line for a check with no suggestion: says how many of the asked steps the model answered, never more. */
export function recordedCheckNoChangeCopyV1(
  askedStepIds: readonly string[],
  answer: Readonly<{ answers: readonly Readonly<{ stepId: string; choice: number }>[] }>,
): string {
  const asked = new Set(askedStepIds);
  const answered = new Set(answer.answers.map((entry) => entry.stepId).filter((id) => asked.has(id))).size;
  return answered >= asked.size
    ? RECORDED_CHECK_COPY.agreed
    : 'The model answered ' + answered + ' of ' + asked.size + ' steps and suggested no changes to them.';
}

/** Only the answers that point somewhere other than the step's current place; nothing is applied here. */
export function recordedCheckSuggestionsV1(
  steps: readonly RecordedStepV1[],
  answer: Readonly<{ answers: readonly Readonly<{ stepId: string; choice: number; say?: string }>[] }>,
): RecordedCheckSuggestionV1[] {
  const byId = new Map(steps.map((step) => [step.id, step]));
  return answer.answers.flatMap((entry) => {
    const step = byId.get(entry.stepId);
    if (!step || entry.choice === 0) return [];
    const binding = stepBindingChoicesV1(step)[entry.choice];
    const say = typeof entry.say === 'string' && entry.say.trim().length > 0 ? entry.say.trim() : null;
    return binding ? [{ stepId: step.id, binding, ...(say ? { say } : {}) }] : [];
  });
}

// --- Guide conflicts -------------------------------------------------------------------------------

/**
 * The parts of a photo a guide phrase can name. The guard fails closed: a phrase with a forbidding word anywhere and a
 * named part holds back any place that takes in, or may take in, a part it protects. Holding back costs one click;
 * letting a place through that the person ruled out is a consent bug.
 */
type GuidePartV1 = 'product' | 'background' | 'person';
const GUIDE_PARTS: readonly GuidePartV1[] = ['product', 'background', 'person'];
const PART_WORDS: Readonly<Record<GuidePartV1, RegExp>> = {
  product: /\b(products?|items?|subjects?|objects?)\b/iu,
  background: /\b(backgrounds?|backdrops?|walls?|floors?|sky|skies)\b/iu,
  person: /\b(persons?|people|faces?|hands?|skin)\b/iu,
};
/** Any word that forbids or limits: never, not, don't, without, except, avoid, only, leave … alone, keep … untouched. */
const FORBIDDING = /\b(never|not|no|don['’]?t|do not|without|except|avoid|only|alone|untouched|unchanged|as is|as it is)\b/iu;
/** The part right after "only" (within four words): that part is allowed, everything else is protected. */
const ONLY_PART = /\bonly\s+(?:[\p{L}\p{N}'’%-]+\s+){0,4}?(products?|items?|subjects?|objects?|backgrounds?|backdrops?|walls?|floors?|sky|skies|persons?|people|faces?|hands?|skin)\b/giu;
/** A count of products per photo ("Only products, one per photo") limits photos, not where a step goes. */
const COUNT_RULE = /\b(one|single|per photo|per image|more than|\d+)\b/iu;
const PART_ROLES: Readonly<Record<GuidePartV1, ReadonlySet<string>>> = {
  product: new Set(['subject', 'interior-holes', 'hardware']),
  background: new Set(['backdrop', 'wall', 'floor']),
  person: new Set(['person']),
};
/** Roles that hold none of a part. */
const OUTSIDE_ROLES: Readonly<Record<GuidePartV1, ReadonlySet<string>>> = {
  product: new Set(['backdrop', 'wall', 'floor', 'person']),
  background: new Set(['subject', 'interior-holes', 'hardware', 'person']),
  person: new Set(['backdrop', 'wall', 'floor']),
};
/** Roles that are the whole of a part, so "everything except" one of them leaves none of that part. */
const WHOLE_PART_ROLES: Readonly<Record<GuidePartV1, ReadonlySet<string>>> = {
  product: new Set(['subject', 'full-frame']),
  background: new Set(['backdrop', 'full-frame']),
  person: new Set(['person', 'full-frame']),
};

function partOfWord(word: string): GuidePartV1 {
  return GUIDE_PARTS.find((part) => PART_WORDS[part].test(word)) ?? 'product';
}

/**
 * The parts one guide phrase protects, read from the whole phrase (never split, never skipped because this device
 * understood part of it): with a forbidding word anywhere, every named part is protected except one named right after
 * "only", and "only <part>" also protects every other part (unless the phrase counts products per photo).
 */
function guideProtectsV1(phrase: string): Readonly<{ protects: ReadonlySet<GuidePartV1>; guards: boolean }> {
  const protects = new Set<GuidePartV1>();
  // A forbidding word and a named part: the phrase guards places, and the whole photo is always held back under it.
  const guards = FORBIDDING.test(phrase) && GUIDE_PARTS.some((part) => PART_WORDS[part].test(phrase));
  if (!guards) return { protects, guards };
  const allowed = new Set<GuidePartV1>();
  for (const match of phrase.matchAll(ONLY_PART)) allowed.add(partOfWord(match[1]!));
  for (const part of GUIDE_PARTS) if (PART_WORDS[part].test(phrase) && !allowed.has(part)) protects.add(part);
  if (allowed.size > 0 && !COUNT_RULE.test(phrase)) for (const part of GUIDE_PARTS) if (!allowed.has(part)) protects.add(part);
  return { protects, guards };
}

/** The whole photo: the full-frame part, or a canvas box reaching every edge. */
function isWholePhotoV1(binding: RecordedBindingV1): boolean {
  if (binding.kind === 'role') return !('kind' in binding.where) && 'role' in binding.where && binding.where.role === 'full-frame';
  if (binding.kind !== 'relative-box' || binding.of !== 'canvas') return false;
  const eps = RECORDED_GENERALIZE_THRESHOLDS.insideEpsilon;
  return binding.x0 <= eps && binding.y0 <= eps && binding.x1 >= 1 - eps && binding.y1 >= 1 - eps;
}

function whereCoversV1(where: unknown, part: GuidePartV1): boolean | null {
  if (!where || typeof where !== 'object') return null;
  const record = where as Record<string, unknown>;
  if (typeof record.role === 'string') {
    if (record.role === 'full-frame' || PART_ROLES[part].has(record.role)) return true;
    return OUTSIDE_ROLES[part].has(record.role) ? false : null;
  }
  if ('not' in record) {
    // Everything except X takes in the part unless X is the whole part (or the whole photo).
    const inner = record.not as Record<string, unknown> | null;
    if (!inner || typeof inner !== 'object' || typeof inner.role !== 'string') return null;
    return !(WHOLE_PART_ROLES[part].has(inner.role));
  }
  if (Array.isArray(record.union)) {
    const each = record.union.map((entry) => whereCoversV1(entry, part));
    if (each.some((value) => value === true)) return true;
    return each.every((value) => value === false) ? false : null;
  }
  return null;
}

/** Whether a place takes in that part of the photo: true, false, or null when this device cannot tell (may take it in). */
export function recordedBindingCoversV1(binding: RecordedBindingV1, part: GuidePartV1): boolean | null {
  if (binding.kind === 'role') return 'kind' in binding.where ? null : whereCoversV1(binding.where, part);
  if (binding.kind === 'relative-box' && binding.of === 'canvas') {
    const eps = RECORDED_GENERALIZE_THRESHOLDS.insideEpsilon;
    return binding.x0 <= eps && binding.y0 <= eps && binding.x1 >= 1 - eps && binding.y1 >= 1 - eps ? true : null;
  }
  // A box measured on a part lies on that part.
  if (binding.kind === 'relative-box' && typeof binding.of === 'object') {
    return whereCoversV1({ role: binding.of.role }, part) === true ? true : null;
  }
  return null;
}

/**
 * The guide words a place goes against, or null: a rule the person kept that pins this step elsewhere, or a phrase they
 * typed that protects a part the place takes in or may take in ("Only brighten the backdrop, never the product" against
 * the whole photo). Read from the person's own text, understood or not, whatever the step's kind.
 */
export function recordedGuideConflictV1(
  step: RecordedStepV1,
  binding: RecordedBindingV1,
  steerText: string,
  constraints: readonly RecordedConstraintV1[],
  steps: readonly RecordedStepV1[] = [step],
): string | null {
  const key = stableKey(binding);
  for (const constraint of constraints) {
    if (constraint.kind === 'pin' && 'binding' in constraint && constraint.stepId === step.id && stableKey(constraint.binding) !== key) {
      return describeRecordedSteerChipV1(constraint, steps);
    }
  }
  for (const phrase of splitRecordedSteerPhrasesV1(steerText)) {
    // Fails closed: a place that takes in, or may take in, a protected part is held back.
    const { protects, guards } = guideProtectsV1(phrase);
    if (!guards) continue;
    const words = phrase.replace(/[.!?;\s]+$/u, '');
    if (isWholePhotoV1(binding)) return words;
    for (const part of protects) if (recordedBindingCoversV1(binding, part) !== false) return words;
  }
  return null;
}

/**
 * A model's decide answer, kept only where it agrees with the guide: each step it placed against the guide goes back to
 * undecided, and its place comes back as a suggestion marked "Goes against your guide" (never the default).
 */
export function recordedDecidedWithinGuideV1(
  before: readonly RecordedStepV1[],
  after: readonly RecordedStepV1[],
  steerText: string,
  constraints: readonly RecordedConstraintV1[],
): Readonly<{ steps: readonly RecordedStepV1[]; withheld: readonly RecordedCheckSuggestionV1[] }> {
  const decided = new Set(modelDecidedStepIdsV1(before, after));
  const previous = new Map(before.map((step) => [step.id, step]));
  const withheld: RecordedCheckSuggestionV1[] = [];
  const steps = after.map((step) => {
    const was = previous.get(step.id);
    if (!decided.has(step.id) || !was) return step;
    if (recordedGuideConflictV1(step, step.binding, steerText, constraints, after) === null) return step;
    withheld.push({ stepId: step.id, binding: structuredClone(step.binding), step, ...(step.say !== was.say ? { say: step.say } : {}) });
    return was;
  });
  return { steps: withheld.length > 0 ? steps : after, withheld };
}

/**
 * The Not understood phrases a steering send carried, or may have (pressed and not known to have stayed here). A
 * phrase in this set is shown as sent; every other one as not sent.
 */
export function recordedSentUnmappedPhrasesV1(log: readonly RecordedSendLogEntryV1[], shown: readonly string[] = []): ReadonlySet<string> {
  const sent = new Set<string>();
  for (const entry of log) {
    if (entry.status === 'not-sent') continue;
    for (const phrase of entry.phrases ?? []) sent.add(phrase);
    // Whatever card sent it: a phrase whose words are in the text that left counts as sent.
    for (const phrase of shown) {
      if (entry.text.includes(phrase) || entry.text.includes(JSON.stringify(phrase).slice(1, -1))) sent.add(phrase);
    }
  }
  return sent;
}

/** The chip words for a Not understood phrase: whether it left this computer is always said. */
export function recordedUnmappedChipV1(text: string, sent: ReadonlySet<string>): string {
  return '“' + text + '” · ' + (sent.has(text) ? RECORDED_SHEET_COPY.notUnderstoodSent : RECORDED_SHEET_COPY.notUnderstoodNotSent);
}

/** The five stages the sheet walks through, in order; the rail at the top of the sheet draws one dot each. */
export type RecordedRailKeyV1 = 'record' | 'guide' | 'check' | 'try' | 'save';

/** done: finished; needs: waiting on the person (optional, but worth a look); ready: the next thing to do; optional: may be skipped; blocked: cannot happen yet. */
export type RecordedRailStateV1 = 'done' | 'needs' | 'ready' | 'optional' | 'blocked';

export interface RecordedRailStepV1 {
  readonly key: RecordedRailKeyV1;
  readonly label: string;
  readonly state: RecordedRailStateV1;
  /** A few words with the numbers behind the state, for the tooltip and screen readers. */
  readonly detail: string;
}

export const RECORDED_RAIL_COPY = Object.freeze({
  label: 'Progress',
  record: 'Record',
  guide: 'Guide',
  check: 'Check',
  try: 'Try on',
  save: 'Save',
  optional: 'Optional',
  ready: 'Ready to save',
  saved: 'Saved',
  sent: 'Checked by a model',
  noSteps: 'No steps',
  held: 'A step can’t repeat yet',
} as const);

/**
 * The rail's state for each stage, read only from what the sheet already knows: the steps, how many still need a
 * place, how many are held, the rules kept from Guide it, the phrases not understood, whether a decide/check send
 * actually left, and whether the draft shown is the one saved.
 */
export function recordedSheetRailV1(input: Readonly<{
  steps: number;
  undecided: number;
  held: number;
  rules: number;
  notUnderstood: number;
  checkSent: boolean;
  saved: boolean;
}>): readonly RecordedRailStepV1[] {
  const none = input.steps === 0;
  const guide: RecordedRailStepV1 = input.notUnderstood > 0
    ? { key: 'guide', label: RECORDED_RAIL_COPY.guide, state: 'needs', detail: countNoun(input.notUnderstood, 'phrase') + ' not understood' }
    : input.rules > 0
      ? { key: 'guide', label: RECORDED_RAIL_COPY.guide, state: 'done', detail: countNoun(input.rules, 'rule') }
      : { key: 'guide', label: RECORDED_RAIL_COPY.guide, state: none ? 'blocked' : 'optional', detail: RECORDED_RAIL_COPY.optional };
  const check: RecordedRailStepV1 = none
    ? { key: 'check', label: RECORDED_RAIL_COPY.check, state: 'blocked', detail: RECORDED_RAIL_COPY.noSteps }
    : input.undecided > 0
      ? { key: 'check', label: RECORDED_RAIL_COPY.check, state: 'needs', detail: countNoun(input.undecided, 'step') + ' to decide' }
      : input.checkSent
        ? { key: 'check', label: RECORDED_RAIL_COPY.check, state: 'done', detail: RECORDED_RAIL_COPY.sent }
        : { key: 'check', label: RECORDED_RAIL_COPY.check, state: 'optional', detail: RECORDED_RAIL_COPY.optional };
  const save: RecordedRailStepV1 = input.saved && !none
    ? { key: 'save', label: RECORDED_RAIL_COPY.save, state: 'done', detail: RECORDED_RAIL_COPY.saved }
    : none
      ? { key: 'save', label: RECORDED_RAIL_COPY.save, state: 'blocked', detail: RECORDED_RAIL_COPY.noSteps }
      : input.held > 0
        ? { key: 'save', label: RECORDED_RAIL_COPY.save, state: 'blocked', detail: RECORDED_RAIL_COPY.held }
        : { key: 'save', label: RECORDED_RAIL_COPY.save, state: 'ready', detail: RECORDED_RAIL_COPY.ready };
  return [
    { key: 'record', label: RECORDED_RAIL_COPY.record, state: none ? 'blocked' : 'done', detail: none ? RECORDED_RAIL_COPY.noSteps : countNoun(input.steps, 'step') },
    guide,
    check,
    { key: 'try', label: RECORDED_RAIL_COPY.try, state: none ? 'blocked' : 'optional', detail: none ? RECORDED_RAIL_COPY.noSteps : RECORDED_RAIL_COPY.optional },
    save,
  ];
}
