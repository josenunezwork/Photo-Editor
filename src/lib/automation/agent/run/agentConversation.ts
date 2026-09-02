/**
 * A deliberately small, presentation-only projection for an Agent Run.  This
 * is not a provider transcript and it is not an execution contract: callers
 * must project their already-validated local state into this shape first.
 */

export const AGENT_CONVERSATION_VERSION = 'agent-conversation-v1' as const;

export type AgentConversationPhase = 'proposal-review' | 'running' | 'review-result' | 'interrupted' | 'needs-fresh-review' | 'complete';
export type AgentConversationStepKind = 'inspect' | 'adjust' | 'effect' | 'transform' | 'selection' | 'layer-stack' | 'local-region-review';
export type AgentConversationReceiptStatus = 'pending' | 'applied' | 'kept' | 'reverted' | 'undone' | 'stopped' | 'failed';
export type AgentConversationGapCode = 'unsupported-command' | 'missing-observation' | 'local-companion-unavailable' | 'manual-editor-required';
export type AgentConversationLintCode = 'missing-predicted-effect' | 'review-boundary-required' | 'unsupported-step' | 'ambiguous-target';

export interface AgentConversationActionAvailability {
  readonly approve: boolean;
  readonly revise: boolean;
  readonly stop: boolean;
  readonly keepResult: boolean;
  readonly revert: boolean;
  readonly undo: boolean;
  readonly continueFreshSegment: boolean;
}

export interface AgentConversationStateV1 {
  readonly phase: AgentConversationPhase;
  /** Durable state is informational only; it can never carry live authority. */
  readonly hydrated: boolean;
  readonly actions: AgentConversationActionAvailability;
}

export interface AgentConversationStepV1 {
  readonly kind: AgentConversationStepKind;
  readonly predictedEffect: 'inspect-current-document' | 'change-active-layer' | 'add-or-change-effect' | 'transform-active-layer' | 'change-selection' | 'change-layer-order' | 'open-local-region-review';
  readonly reviewReason: 'no-document-change' | 'one-reversible-local-edit' | 'human-region-choice-required';
}

export interface AgentConversationThumbnailV1 { readonly dataUrl: string; readonly alt: string; }
export interface AgentConversationMilestoneV1 {
  readonly kind: 'exact-preview' | 'result-review' | 'local-region-review';
  readonly before: AgentConversationThumbnailV1 | null;
  readonly after: AgentConversationThumbnailV1 | null;
}
export interface AgentConversationReceiptV1 { readonly status: AgentConversationReceiptStatus; readonly mutationCount: number; readonly undoAvailable: boolean; }
export interface AgentConversationGapV1 { readonly code: AgentConversationGapCode; }
export interface AgentConversationLintHintV1 { readonly code: AgentConversationLintCode; }

export interface AgentConversationInputV1 {
  readonly version: typeof AGENT_CONVERSATION_VERSION;
  readonly goal: string;
  readonly state: AgentConversationStateV1;
  readonly proposal: readonly AgentConversationStepV1[];
  readonly milestone: AgentConversationMilestoneV1 | null;
  readonly receipt: AgentConversationReceiptV1 | null;
  readonly capabilityGap: AgentConversationGapV1 | null;
  readonly lintHints: readonly AgentConversationLintHintV1[];
  /**
   * Optional already-sanitized model narration (ADR 0009). Display-only plain
   * text with zero authority; the UI may render it ONLY inside the labeled
   * “Agent says” block, never as status, action, or authority copy.
   */
  readonly agentIntent?: string | null;
}

export interface AgentConversationProjectionV1 {
  readonly version: typeof AGENT_CONVERSATION_VERSION;
  readonly goal: string;
  readonly phaseLabel: string;
  readonly needsFreshReview: boolean;
  readonly steps: readonly Readonly<{ readonly title: string; readonly predictedEffect: string; readonly reviewReason: string; }> [];
  readonly milestone: Readonly<{ readonly title: string; readonly before: AgentConversationThumbnailV1 | null; readonly after: AgentConversationThumbnailV1 | null; }> | null;
  readonly receipt: Readonly<{ readonly summary: string; readonly undoAvailable: boolean; }> | null;
  readonly capabilityGap: string | null;
  readonly lintHints: readonly string[];
  readonly actions: AgentConversationActionAvailability;
  /** Model-authored plain text for the distinct “Agent says” block only. */
  readonly agentSays: string | null;
}

const own = Object.prototype.hasOwnProperty;
const STEP_KINDS: readonly AgentConversationStepKind[] = ['inspect', 'adjust', 'effect', 'transform', 'selection', 'layer-stack', 'local-region-review'];
const EFFECTS: readonly AgentConversationStepV1['predictedEffect'][] = ['inspect-current-document', 'change-active-layer', 'add-or-change-effect', 'transform-active-layer', 'change-selection', 'change-layer-order', 'open-local-region-review'];
const REVIEW_REASONS: readonly AgentConversationStepV1['reviewReason'][] = ['no-document-change', 'one-reversible-local-edit', 'human-region-choice-required'];
const PHASES: readonly AgentConversationPhase[] = ['proposal-review', 'running', 'review-result', 'interrupted', 'needs-fresh-review', 'complete'];
const RECEIPT_STATUSES: readonly AgentConversationReceiptStatus[] = ['pending', 'applied', 'kept', 'reverted', 'undone', 'stopped', 'failed'];
const GAPS: readonly AgentConversationGapCode[] = ['unsupported-command', 'missing-observation', 'local-companion-unavailable', 'manual-editor-required'];
const LINTS: readonly AgentConversationLintCode[] = ['missing-predicted-effect', 'review-boundary-required', 'unsupported-step', 'ambiguous-target'];
const PNG = /^data:image\/png;base64,[A-Za-z0-9+/]*={0,2}$/;
const FORBIDDEN_TEXT = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length) return null;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  return Object.values(descriptors).every((descriptor) => own.call(descriptor, 'value') && descriptor.enumerable) ? value as Record<string, unknown> : null;
}
function exact(value: unknown, keys: readonly string[]): Record<string, unknown> | null { const result = record(value); return result && Object.keys(result).length === keys.length && keys.every((key) => own.call(result, key)) ? result : null; }
function oneOf<T extends string>(value: unknown, values: readonly T[]): T | null { return typeof value === 'string' && values.includes(value as T) ? value as T : null; }
function text(value: unknown, maximum: number): string | null { return typeof value === 'string' && value.length > 0 && value.length <= maximum && value === value.normalize('NFKC') && !FORBIDDEN_TEXT.test(value) ? value : null; }
function bool(value: unknown): boolean | null { return typeof value === 'boolean' ? value : null; }
function natural(value: unknown, maximum: number): number | null { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum ? value : null; }
function dataArray(value: unknown, maximum: number): readonly unknown[] | null { return Array.isArray(value) && value.length <= maximum && Object.keys(value).length === value.length ? value : null; }
function freeze<T>(value: T): T { return Object.freeze(value); }

function parseActions(value: unknown): AgentConversationActionAvailability | null {
  const r = exact(value, ['approve', 'revise', 'stop', 'keepResult', 'revert', 'undo', 'continueFreshSegment']); if (!r) return null;
  const approve = bool(r.approve), revise = bool(r.revise), stop = bool(r.stop), keepResult = bool(r.keepResult), revert = bool(r.revert), undo = bool(r.undo), continueFreshSegment = bool(r.continueFreshSegment);
  return approve === null || revise === null || stop === null || keepResult === null || revert === null || undo === null || continueFreshSegment === null ? null : freeze({ approve, revise, stop, keepResult, revert, undo, continueFreshSegment });
}
function parseThumbnail(value: unknown): AgentConversationThumbnailV1 | null {
  const r = exact(value, ['dataUrl', 'alt']); if (!r) return null;
  const dataUrl = text(r.dataUrl, 350_000), alt = text(r.alt, 120);
  return dataUrl && PNG.test(dataUrl) && dataUrl.length >= 30 && alt ? freeze({ dataUrl, alt }) : null;
}

/** Strictly accepts a local, presentation-safe subset; provider metadata is rejected by exact keys. */
export function parseAgentConversationInputV1(value: unknown): AgentConversationInputV1 | null {
  const requiredKeys = ['version', 'goal', 'state', 'proposal', 'milestone', 'receipt', 'capabilityGap', 'lintHints'] as const;
  const source = record(value);
  if (!source) return null;
  const keys = Object.keys(source);
  if (!requiredKeys.every((key) => own.call(source, key))
    || !keys.every((key) => (requiredKeys as readonly string[]).includes(key) || key === 'agentIntent')) return null;
  const r = source; if (r.version !== AGENT_CONVERSATION_VERSION) return null;
  // Already-sanitized ADR 0009 narration only: bounded plain text, canonical
  // trim, no control/bidi/zero-width characters (rejected by text()).
  let agentIntent: string | null = null;
  if (own.call(r, 'agentIntent') && r.agentIntent !== null) {
    const candidate = text(r.agentIntent, 280);
    if (!candidate || candidate !== candidate.trim()) return null;
    agentIntent = candidate;
  }
  const goal = text(r.goal, 800); const stateRecord = exact(r.state, ['phase', 'hydrated', 'actions']); const proposalRaw = dataArray(r.proposal, 8); const lintRaw = dataArray(r.lintHints, 8);
  if (!goal || !stateRecord || !proposalRaw || !lintRaw) return null;
  const phase = oneOf(stateRecord.phase, PHASES), hydrated = bool(stateRecord.hydrated), actions = parseActions(stateRecord.actions);
  if (!phase || hydrated === null || !actions) return null;
  const proposal: AgentConversationStepV1[] = [];
  for (const candidate of proposalRaw) { const step = exact(candidate, ['kind', 'predictedEffect', 'reviewReason']); if (!step) return null; const kind = oneOf(step.kind, STEP_KINDS), predictedEffect = oneOf(step.predictedEffect, EFFECTS), reviewReason = oneOf(step.reviewReason, REVIEW_REASONS); if (!kind || !predictedEffect || !reviewReason) return null; proposal.push(freeze({ kind, predictedEffect, reviewReason })); }
  let milestone: AgentConversationMilestoneV1 | null = null;
  if (r.milestone !== null) { const m = exact(r.milestone, ['kind', 'before', 'after']); if (!m) return null; const kind = oneOf(m.kind, ['exact-preview', 'result-review', 'local-region-review'] as const); const before = m.before === null ? null : parseThumbnail(m.before), after = m.after === null ? null : parseThumbnail(m.after); if (!kind || (m.before !== null && !before) || (m.after !== null && !after)) return null; milestone = freeze({ kind, before, after }); }
  let receipt: AgentConversationReceiptV1 | null = null;
  if (r.receipt !== null) { const s = exact(r.receipt, ['status', 'mutationCount', 'undoAvailable']); if (!s) return null; const status = oneOf(s.status, RECEIPT_STATUSES), mutationCount = natural(s.mutationCount, 4), undoAvailable = bool(s.undoAvailable); if (!status || mutationCount === null || undoAvailable === null) return null; receipt = freeze({ status, mutationCount, undoAvailable }); }
  let capabilityGap: AgentConversationGapV1 | null = null;
  if (r.capabilityGap !== null) { const gap = exact(r.capabilityGap, ['code']); const code = gap ? oneOf(gap.code, GAPS) : null; if (!code) return null; capabilityGap = freeze({ code }); }
  const lintHints: AgentConversationLintHintV1[] = [];
  for (const candidate of lintRaw) { const hint = exact(candidate, ['code']); const code = hint ? oneOf(hint.code, LINTS) : null; if (!code) return null; lintHints.push(freeze({ code })); }
  return freeze({ version: AGENT_CONVERSATION_VERSION, goal, state: freeze({ phase, hydrated, actions }), proposal: freeze(proposal), milestone, receipt, capabilityGap, lintHints: freeze(lintHints), agentIntent });
}

const STEP_COPY: Readonly<Record<AgentConversationStepKind, readonly [string, string]>> = freeze({ inspect: ['Check the current document', 'Reads the current local state without changing the document.'], adjust: ['Adjust the active layer', 'Changes one active-layer setting as a reversible local edit.'], effect: ['Update a non-destructive effect', 'Adds or changes one reversible effect on the active layer.'], transform: ['Transform the active layer', 'Changes the active layer transform as one reversible local edit.'], selection: ['Update the selection', 'Changes the document selection as one reversible local edit.'], 'layer-stack': ['Update the layer stack', 'Changes layer order or structure as one reversible local edit.'], 'local-region-review': ['Open Local Region Review', 'Asks you to choose the exact region before any treatment can begin.'] });
const REVIEW_COPY: Readonly<Record<AgentConversationStepV1['reviewReason'], string>> = freeze({ 'no-document-change': 'Review reason: this is a local check only.', 'one-reversible-local-edit': 'Review reason: each document change needs your review and remains reversible.', 'human-region-choice-required': 'Review reason: only you can choose a sensitive or ambiguous image region.' });
const GAP_COPY: Readonly<Record<AgentConversationGapCode, string>> = freeze({ 'unsupported-command': 'This requested edit is not available in Agent Run. Use a supported local edit or the manual editor.', 'missing-observation': 'Prepare a fresh exact preview before proposing another local edit.', 'local-companion-unavailable': 'Reconnect the local companion, then start a fresh reviewed segment.', 'manual-editor-required': 'This work needs the manual editor. No automated edit was started.' });
const LINT_COPY: Readonly<Record<AgentConversationLintCode, string>> = freeze({ 'missing-predicted-effect': 'Add a concrete predicted effect before requesting review.', 'review-boundary-required': 'Add a review boundary before a document-changing step.', 'unsupported-step': 'Replace this step with a supported local capability or hand it off to the manual editor.', 'ambiguous-target': 'Name a clear local target before requesting review.' });

export function projectAgentConversationV1(input: AgentConversationInputV1): AgentConversationProjectionV1 {
  const hydrated = input.state.hydrated;
  const forcedFreshReview = hydrated || input.state.phase === 'interrupted' || input.state.phase === 'needs-fresh-review';
  const phaseLabel = forcedFreshReview ? 'Interrupted — Needs Fresh Review' : ({ 'proposal-review': 'Proposal Ready for Review', running: 'Working Locally', 'review-result': 'Review Result', complete: 'Segment Complete', interrupted: 'Interrupted — Needs Fresh Review', 'needs-fresh-review': 'Needs Fresh Review' } as const)[input.state.phase];
  const actions = forcedFreshReview ? freeze({ approve: false, revise: false, stop: false, keepResult: false, revert: false, undo: false, continueFreshSegment: input.state.actions.continueFreshSegment }) : input.state.actions;
  const milestone = input.milestone ? freeze({ title: ({ 'exact-preview': 'Exact Preview', 'result-review': 'Result Review', 'local-region-review': 'Local Region Review' } as const)[input.milestone.kind], before: input.milestone.before, after: input.milestone.after }) : null;
  const receipt = input.receipt ? freeze({ summary: `${({ pending: 'Awaiting local result', applied: 'One reversible local edit applied', kept: 'Result kept', reverted: 'Result reverted', undone: 'Local edit undone', stopped: 'Run stopped safely', failed: 'Local action needs attention' } as const)[input.receipt.status]}${input.receipt.mutationCount ? ` · ${input.receipt.mutationCount} local ${input.receipt.mutationCount === 1 ? 'edit' : 'edits'}` : ''}.`, undoAvailable: input.receipt.undoAvailable }) : null;
  return freeze({ version: AGENT_CONVERSATION_VERSION, goal: input.goal, phaseLabel, needsFreshReview: forcedFreshReview, steps: freeze(input.proposal.map((step) => freeze({ title: STEP_COPY[step.kind][0], predictedEffect: STEP_COPY[step.kind][1], reviewReason: REVIEW_COPY[step.reviewReason] }))), milestone, receipt, capabilityGap: input.capabilityGap ? GAP_COPY[input.capabilityGap.code] : null, lintHints: freeze(input.lintHints.map((hint) => LINT_COPY[hint.code])), actions, agentSays: input.agentIntent ?? null });
}
