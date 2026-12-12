/**
 * Pure model for the Record/Stop flow and the Automation sheet (plan rec-automate,
 * decision 11). Nothing here writes storage, calls a provider or touches the
 * editor store: the sheet calls `saveRecordedAutomation` and the History panel
 * passes the live undo stack in.
 */

import type { HistoryRecipeRangeV1 } from '@/lib/automation/recipe/historyRecipeRecorder';
import { describeRecordedConstraintV1 } from '@/lib/automation/recorded/recordedAutomationCopy';
import {
  RECORDED_AUTOMATION_LIMITS,
  RECORDED_AUTOMATION_SCHEMA,
  type RecordedAutomationV1,
  type RecordedBindingV1,
  type RecordedConstraintV1,
  type RecordedStepV1,
} from '@/lib/automation/recorded/recordedAutomationTypes';
import { normalizeRecordedSteerTextV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import { parseRecordedSteerV1, splitRecordedSteerPhrasesV1 } from '@/lib/automation/recorded/recordedSteer';
import { countNoun } from '@/lib/shell/copyFormat';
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
  guidePlaceholder: "Tell it what to keep or skip, e.g. 'skip photos with people'",
  removeRule: 'Remove',
  notUnderstood: 'Not understood — ignored',
  nameLabel: 'Name',
  defaultName: 'My automation',
  save: 'Save as Automation',
  saveToFile: 'Save to File…',
  close: 'Close',
  noSteps: 'No steps left. Close this and record again.',
  'nothing-recorded': 'Nothing was recorded. Make a change to the photo, then press Stop.',
  'document-changed': 'The recording stopped because another photo was opened.',
  'history-rewound': 'The recording stopped because steps before it were undone.',
  fileSaved: 'Automation file saved',
  fileRefused: 'This automation could not be written to a file.',
} as const);

export function recordingStepsLabelV1(count: number): string {
  return 'Recording ' + count.toString() + (count === 1 ? ' step…' : ' steps…');
}

export function askModelCardTitleV1(count: number): string {
  return 'Ask a model to decide ' + count.toString() + (count === 1 ? ' step' : ' steps');
}

export const RECORDED_ASK_MODEL_COPY = Object.freeze({
  body: 'Some steps could go more than one way. Until they are decided, they repeat exactly as recorded.',
  onDevice: 'You can save now; nothing leaves this computer.',
} as const);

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
    return { ...step, binding: structuredClone(choice), status: 'decided' } as RecordedStepV1;
  });
  return changed ? next : steps;
}

export function withoutStepV1(steps: readonly RecordedStepV1[], stepId: string): readonly RecordedStepV1[] {
  return steps.filter((step) => step.id !== stepId);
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
}

/** Turns the Guide it text into chips at once; `removed` holds chip keys the person removed. */
export function recordedSteerViewV1(text: string, steps: readonly RecordedStepV1[], removed: ReadonlySet<string>): RecordedSteerViewV1 {
  const parsed = parseRecordedSteerV1(text, steps);
  const chips: RecordedSteerChipV1[] = [];
  const unmapped: string[] = [];
  const constraints: RecordedConstraintV1[] = [];
  for (const constraint of parsed.constraints) {
    if (constraint.kind === 'unmapped') {
      unmapped.push(constraint.text);
      constraints.push(constraint);
      continue;
    }
    const key = stableKey(constraint);
    if (removed.has(key) || chips.some((chip) => chip.key === key)) continue;
    chips.push({ key, label: describeRecordedConstraintV1(constraint), constraint });
    constraints.push(constraint);
  }
  return { chips, unmapped, constraints };
}

/**
 * The steering text a model request carries: only the phrases the sheet understood and the person kept (a chip), in
 * order, each ending in a full stop. A phrase shown as "Not understood — ignored", or whose chip was removed, is not sent.
 */
export function recordedSteerSentTextV1(text: string, steps: readonly RecordedStepV1[], kept: readonly RecordedConstraintV1[]): string {
  const keys = new Set(kept.filter((constraint) => constraint.kind !== 'unmapped').map(stableKey));
  if (keys.size === 0) return '';
  // Walk the phrases exactly as the full-text parse does (same input slice, same 16-rule cap), so a phrase the sheet
  // dropped at the cap is not sent. A phrase is sent only when every rule it maps to is still kept.
  const max = RECORDED_AUTOMATION_LIMITS.maxConstraints;
  let accepted = 0;
  const sent: string[] = [];
  for (const phrase of splitRecordedSteerPhrasesV1(text.slice(0, RECORDED_AUTOMATION_LIMITS.maxSteerChars * 2))) {
    const mapped = parseRecordedSteerV1(phrase, steps).constraints.filter((constraint) => constraint.kind !== 'unmapped');
    if (mapped.length === 0 || accepted + mapped.length > max) continue;
    accepted += mapped.length;
    if (mapped.every((constraint) => keys.has(stableKey(constraint)))) sent.push(phrase + '.');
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
}

export function recordedAutomationIdV1(now: number, random: number): string {
  return 'recorded-' + Math.max(0, Math.floor(now)).toString(36) + '-' + Math.floor(Math.abs(random) * 1e8).toString(36);
}

/** The stored automation; validation happens in `saveRecordedAutomation`. */
export function recordedAutomationFromDraftV1(draft: RecordedAutomationDraftV1): RecordedAutomationV1 {
  const name = draft.name.trim().slice(0, RECORDED_AUTOMATION_LIMITS.maxNameChars) || RECORDED_SHEET_COPY.defaultName;
  const text = normalizeRecordedSteerTextV1(draft.steerText).trim().slice(0, RECORDED_AUTOMATION_LIMITS.maxSteerChars);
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
  showText: 'Show the exact text',
  turns: 'Up to 2 replies: one answer, and one retry if the answer cannot be read.',
  send: 'Send',
  sending: 'Waiting for the model…',
  cancel: 'Stop waiting',
  packRefused: 'These steps cannot be packed for a model. Save them as they are.',
} as const);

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

export const RECORDED_CHECK_COPY = Object.freeze({
  open: 'Ask a model to check these steps',
  title: 'Ask a model to check these steps',
  body: 'The model looks at where each step goes and may suggest another place. Nothing changes unless you click Use this.',
  nothingToCheck: 'Each step has only one place it can go, so there is nothing for a model to check.',
  suggests: 'The model suggests:',
  use: 'Use this',
  ignore: 'Ignore',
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
    return { ...step, status: 'needs-decision', candidates: choices } as RecordedStepV1;
  });
}

export interface RecordedCheckSuggestionV1 {
  readonly stepId: string;
  readonly binding: RecordedBindingV1;
}

/** Only the answers that point somewhere other than the step's current place; nothing is applied here. */
export function recordedCheckSuggestionsV1(
  steps: readonly RecordedStepV1[],
  answer: Readonly<{ answers: readonly Readonly<{ stepId: string; choice: number }>[] }>,
): RecordedCheckSuggestionV1[] {
  const byId = new Map(steps.map((step) => [step.id, step]));
  return answer.answers.flatMap((entry) => {
    const step = byId.get(entry.stepId);
    if (!step || entry.choice === 0) return [];
    const binding = stepBindingChoicesV1(step)[entry.choice];
    return binding ? [{ stepId: step.id, binding }] : [];
  });
}
