/**
 * AX5 — the Agent brief: a closed, versioned record of "a thing I am handing
 * the agent", and the exact-shape codec for the persisted brief-inbox list.
 *
 * A brief is an **unsent draft with no run identity, no segment chain, and no
 * lifecycle** — it is deliberately not an Assignment (ADR 0058 owns that
 * durable unit). It carries the goal text plus reserved optional terms that
 * later lanes hang real data on.
 *
 * ## Draft only — the "Use as New Goal" contract, restated verbatim
 * Publishing a draft starts nothing. No run begins, no plan is prepared, no
 * consent is granted, and no authority of any kind is transferred. The text
 * lands in the goal composer exactly as if the person had typed it, and every
 * existing preview/consent/review step still stands between the draft and any
 * edit. Consumers must route the text through the workspace's ordinary
 * goal-edit path (the same one "Use as New Goal" uses) and nothing else.
 * (`src/lib/automation/agent/agentWorkspaceGoalDraft.ts`.) A brief is upstream of even that: it
 * is a queued draft that has not reached the mailbox yet.
 *
 * ## Reserved shape only — `attachments`, `regions`, `scope`
 * In this lane **nothing writes these fields and nothing reads them**. Their
 * parsers are exercised by tests, but no producer fills them: AX13 owns
 * attachment resolution, AX14 (under ADR 0063) owns region terms, and AX16
 * owns scope. A region term is presentation only — an ordinal slot 1..8,
 * never a name (`docs/AUTOMATION.md`, ordinal addressing) — and it carries no
 * authority: the goal text still has to state the slot for any call to pass
 * the goal proof.
 *
 * This module is pinned to the `agent-brief` chunk (`vite.config.ts`,
 * `MANUAL_CHUNK_SOURCE_PINS`) and must never be statically imported from the
 * boot graph or `CommandPalette.tsx`; entry points reach it via
 * `await import(...)`.
 */
import { readDenseDataArray, readExactDataRecord } from '../../core/exactData';

/*
 * ## Deliberately duplicated, deliberately protocol-import-free
 * These two guards mirror `agentRunProtocol.ts`'s `AGENT_RUN_ID_PATTERN` and
 * `safeAgentRunGoalTextV1` byte for byte, and `agentBrief.test.ts` pins them
 * to the originals. They are NOT imported because chunk physics forbids it:
 * `agent-brief-lazy/` is a second on-demand root, and a module statically
 * shared by two lazy roots is hoisted by Rollup into an install-precached
 * `assets/` chunk — measured at +15.39 kB gzip against 0.30 kB of headroom
 * when this module imported the protocol. The precedent is the goal-draft
 * mailbox's own duplicated char cap (`agentWorkspaceGoalDraft.ts`), kept out
 * of the boot graph for the same class of reason.
 */
/** Mirrors `AGENT_RUN_ID_PATTERN` (`agentRunProtocol.ts`); pinned by test. */
export const AGENT_BRIEF_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;
/** Mirrors `agentRunProtocol.ts`'s `GOAL_FORBIDDEN`; pinned by test. */
const GOAL_FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;

/** Mirrors `safeAgentRunGoalTextV1` (`agentRunProtocol.ts`); pinned by test. */
export function safeAgentBriefGoalTextV1(value: unknown, min: number, max: number): string | null {
  if (typeof value !== 'string' || value.length < min || value.length > max || GOAL_FORBIDDEN.test(value) || value !== value.normalize('NFKC')) return null;
  return value;
}

export const AGENT_BRIEF_SCHEMA_VERSION = 1;
/** Mirrors `AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP` / the composer `maxLength`. */
export const AGENT_BRIEF_GOAL_CHAR_CAP = 2_000;
export const MAX_AGENT_BRIEF_ATTACHMENTS = 4;
/** The saved-selection ordinal-slot cap; slots are 1..8. */
export const MAX_AGENT_BRIEF_REGIONS = 8;
/** The persisted list envelope version, written and required exactly. */
export const AGENT_BRIEF_LIST_VERSION = 'agent-brief-inbox-v1';

export const AGENT_BRIEF_ORIGINS_V1 = Object.freeze([
  'command-palette',
  'creative-studio',
  'run-history',
  'workspace',
] as const);
export type AgentBriefOriginV1 = (typeof AGENT_BRIEF_ORIGINS_V1)[number];

export interface AgentBriefAttachmentRefV1 {
  readonly kind: 'library-document' | 'reference-image';
  /** Local handle id; AX13 owns resolution. Bounded by `AGENT_RUN_ID_PATTERN`. */
  readonly ref: string;
}

export interface AgentBriefRegionRefV1 {
  /** Saved-selection ORDINAL slot, 1..8. Never a name (`docs/AUTOMATION.md`). */
  readonly slot: number;
}

export interface AgentBriefScopeRefV1 {
  readonly kind: 'active-document' | 'project-selection';
  /** Documents the operator had selected when the brief was written; 1..999. */
  readonly documentCount: number;
}

export interface AgentBriefV1 {
  readonly schemaVersion: typeof AGENT_BRIEF_SCHEMA_VERSION;
  /** Matches `AGENT_RUN_ID_PATTERN`; assigned at enqueue. */
  readonly id: string;
  /** Epoch ms, safe integer. Display only — FIFO order is `sequence`. */
  readonly queuedAt: number;
  /** FIFO order, assigned inside the enqueue write, strictly increasing. */
  readonly sequence: number;
  readonly origin: AgentBriefOriginV1;
  /** `safeAgentBriefGoalTextV1(value, 1, AGENT_BRIEF_GOAL_CHAR_CAP)`. */
  readonly goalText: string;
  readonly attachments?: readonly AgentBriefAttachmentRefV1[];
  readonly regions?: readonly AgentBriefRegionRefV1[];
  readonly scope?: AgentBriefScopeRefV1;
}

const ATTACHMENT_KINDS = ['library-document', 'reference-image'] as const;
const SCOPE_KINDS = ['active-document', 'project-selection'] as const;
const own = Object.prototype.hasOwnProperty;

function boundedInt(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
    ? value
    : null;
}

function enumValue<T extends string>(value: unknown, choices: readonly T[]): T | null {
  for (const choice of choices) if (value === choice) return choice;
  return null;
}

function parseAttachments(value: unknown): readonly AgentBriefAttachmentRefV1[] | null {
  const list = readDenseDataArray(value, MAX_AGENT_BRIEF_ATTACHMENTS);
  // Present-but-empty is refused: absence is the only spelling of "none".
  if (!list || list.length === 0) return null;
  const attachments: AgentBriefAttachmentRefV1[] = [];
  for (const entry of list) {
    const record = readExactDataRecord(entry, { required: ['kind', 'ref'] });
    const kind = record && enumValue(record.kind, ATTACHMENT_KINDS);
    const ref = record && typeof record.ref === 'string' && AGENT_BRIEF_ID_PATTERN.test(record.ref)
      ? record.ref
      : null;
    if (!kind || ref === null) return null;
    attachments.push(Object.freeze({ kind, ref }));
  }
  return Object.freeze(attachments);
}

function parseRegions(value: unknown): readonly AgentBriefRegionRefV1[] | null {
  const list = readDenseDataArray(value, MAX_AGENT_BRIEF_REGIONS);
  if (!list || list.length === 0) return null;
  const regions: AgentBriefRegionRefV1[] = [];
  let previousSlot = 0;
  for (const entry of list) {
    const record = readExactDataRecord(entry, { required: ['slot'] });
    const slot = record ? boundedInt(record.slot, 1, MAX_AGENT_BRIEF_REGIONS) : null;
    // Strictly ascending enforces both order and uniqueness in one check.
    if (slot === null || slot <= previousSlot) return null;
    previousSlot = slot;
    regions.push(Object.freeze({ slot }));
  }
  return Object.freeze(regions);
}

function parseScope(value: unknown): AgentBriefScopeRefV1 | null {
  const record = readExactDataRecord(value, { required: ['kind', 'documentCount'] });
  const kind = record && enumValue(record.kind, SCOPE_KINDS);
  const documentCount = record ? boundedInt(record.documentCount, 1, 999) : null;
  if (!kind || documentCount === null) return null;
  return Object.freeze({ kind, documentCount });
}

/**
 * Exact-shape parse of one brief. A record whose optional field is present but
 * unprovable makes the WHOLE record corrupt — it is never repaired by
 * dropping the field (`agentRunHistoryStore.ts` optional-field discipline).
 */
export function parseAgentBriefV1(value: unknown): AgentBriefV1 | null {
  const record = readExactDataRecord(value, {
    required: ['schemaVersion', 'id', 'queuedAt', 'sequence', 'origin', 'goalText'],
    optional: ['attachments', 'regions', 'scope'],
  });
  if (!record || record.schemaVersion !== AGENT_BRIEF_SCHEMA_VERSION) return null;
  const id = typeof record.id === 'string' && AGENT_BRIEF_ID_PATTERN.test(record.id)
    ? record.id
    : null;
  const queuedAt = boundedInt(record.queuedAt, 0, Number.MAX_SAFE_INTEGER);
  const sequence = boundedInt(record.sequence, 1, Number.MAX_SAFE_INTEGER);
  const origin = enumValue(record.origin, AGENT_BRIEF_ORIGINS_V1);
  const goalText = safeAgentBriefGoalTextV1(record.goalText, 1, AGENT_BRIEF_GOAL_CHAR_CAP);
  if (id === null || queuedAt === null || sequence === null || !origin || goalText === null) {
    return null;
  }
  const brief: {
    schemaVersion: typeof AGENT_BRIEF_SCHEMA_VERSION;
    id: string;
    queuedAt: number;
    sequence: number;
    origin: AgentBriefOriginV1;
    goalText: string;
    attachments?: readonly AgentBriefAttachmentRefV1[];
    regions?: readonly AgentBriefRegionRefV1[];
    scope?: AgentBriefScopeRefV1;
  } = { schemaVersion: AGENT_BRIEF_SCHEMA_VERSION, id, queuedAt, sequence, origin, goalText };
  if (own.call(record, 'attachments')) {
    const attachments = parseAttachments(record.attachments);
    if (!attachments) return null;
    brief.attachments = attachments;
  }
  if (own.call(record, 'regions')) {
    const regions = parseRegions(record.regions);
    if (!regions) return null;
    brief.regions = regions;
  }
  if (own.call(record, 'scope')) {
    const scope = parseScope(record.scope);
    if (!scope) return null;
    brief.scope = scope;
  }
  return Object.freeze(brief);
}

/** Serializes the whole inbox document; the inbox bounds what it hands in. */
export function serializeAgentBriefListV1(briefs: readonly AgentBriefV1[]): string {
  return JSON.stringify({ version: AGENT_BRIEF_LIST_VERSION, briefs });
}

/**
 * Exact-shape parse of a stored inbox document. Returns the briefs in FIFO
 * order by `sequence`, or `null` when anything about the document is
 * unprovable: wrong envelope, over `maxEntries`, any invalid brief, a
 * duplicated id, or a duplicated sequence (which would make FIFO ambiguous).
 * The caller decides what `null` means; this codec never repairs.
 */
export function parseAgentBriefListTextV1(
  text: string,
  maxEntries: number,
): readonly AgentBriefV1[] | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const envelope = readExactDataRecord(value, { required: ['version', 'briefs'] });
  if (!envelope || envelope.version !== AGENT_BRIEF_LIST_VERSION) return null;
  const list = readDenseDataArray(envelope.briefs, maxEntries);
  if (!list) return null;
  const briefs: AgentBriefV1[] = [];
  const ids = new Set<string>();
  for (const entry of list) {
    const brief = parseAgentBriefV1(entry);
    if (!brief || ids.has(brief.id)) return null;
    ids.add(brief.id);
    briefs.push(brief);
  }
  briefs.sort((left, right) => left.sequence - right.sequence);
  for (let index = 1; index < briefs.length; index += 1) {
    if (briefs[index]!.sequence === briefs[index - 1]!.sequence) return null;
  }
  return Object.freeze(briefs);
}
