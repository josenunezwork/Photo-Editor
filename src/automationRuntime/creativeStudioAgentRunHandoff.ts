/**
 * Creative Studio can offer a reviewed direction to Agent Run as a *draft*
 * only.  This boundary intentionally has no canvas, automation-agent, UI, or
 * provider dependency: it validates a closed Studio evidence set, writes one
 * text mailbox entry, and asks the existing workspace shell for focus.
 */
import {
  digestCreativeStudioArtifactV1,
  parseCreativeDirectionV1,
  parseCreativeStudioBriefV1,
  parseCreativeStudioSessionV1,
  parseDesignCandidateArtifactV1,
  parseDesignCandidateSpecV1,
  parseStudioDecisionV1,
  parseStudioReceiptV1,
  type StudioSourceBindingV1,
} from '@/lib/automation/studio/contracts';
import { verifyStudioEvidencePackV1 } from '@/lib/automation/studio/evidence';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { inspectPortableStringSafety } from '@/lib/automation/core/planningGoalSafety';
import {
  AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP,
  publishAgentWorkspaceGoalDraft,
  useAgentWorkspaceGoalDraftStore,
} from '@/lib/automation/agent/agentWorkspaceGoalDraft';
import { openAgentWorkspace, useAgentWorkspaceStore } from '@/lib/automation/agent/agentWorkspaceLayout';
import {
  readCreativeStudioSelectedDecisionEvidenceV1,
  type CreativeStudioSelectedIntentV1,
} from './creativeStudioArtifactController';

export const CREATIVE_STUDIO_AGENT_RUN_DRAFT_CHAR_CAP = AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP;

export interface CreativeStudioAgentRunHandoffEvidenceV1 {
  readonly session: unknown;
  readonly brief: unknown;
  readonly direction: unknown;
  readonly candidate: unknown;
  readonly artifact: unknown;
  readonly decision: unknown;
  readonly receipt: unknown;
  readonly evidencePack: unknown;
}

/** A deliberately narrow host read: no document, history, image, or handle crosses it. */
export interface CreativeStudioAgentRunHandoffRuntimeV1 {
  readonly readCurrentSource: () => Readonly<{ readonly sourceObject: object; readonly sourceHistoryObject: object; readonly source: StudioSourceBindingV1; readonly generation: number; readonly documentReplacementEpoch: number }> | null;
  /** The host may add an exact goal-composer lock; the default covers a live run and pending draft. */
  readonly isAgentRunLocked?: () => boolean;
  /** Test-only seams retain the production order: publish once, then focus once. */
  readonly publishDraft?: (text: string) => void;
  readonly openWorkspace?: () => void;
  /** Test seam for the AX5 brief queue; production dynamic-imports the pump. */
  readonly queueBrief?: (
    input: Readonly<{ readonly origin: 'creative-studio'; readonly goalText: string }>,
  ) => Readonly<{ readonly ok: true; readonly position: number }> | Readonly<{ readonly ok: false }>;
}

export type CreativeStudioAgentRunHandoffResultV1 =
  | Readonly<{ readonly code: 'draft-published'; readonly text: string }>
  | Readonly<{ readonly code: 'draft-published-open-failed'; readonly text: string }>
  | Readonly<{ readonly code: 'brief-queued'; readonly text: string; readonly position: number }>
  | Readonly<{ readonly code: 'invalid-input' | 'source-stale' | 'evidence-missing' | 'resume-required' }>;

const FORBIDDEN_AUTHORITY_TEXT = /\b(?:reference|ref)[ _-]?(?:id|[a-f0-9]{6,})\b|\b(?:token|consent|approval|authority|credential|provider|api[ _-]?key|secret)\b/iu;
/** Representation-independent locator/file and opaque-id screen; payload bytes use the shared core policy. */
const LOCATOR_FILE_OR_OPAQUE_ID = /(?:\b[a-z][a-z0-9+.-]{1,31}:(?=\S)|(?:^|[\s"'([{])(?:~[\\/]|[A-Za-z]:[\\/]|\.{1,2}[\\/]|\/[^\s]+|\\\\[^\\\s]+\\[^\s]+|[A-Za-z0-9][A-Za-z0-9._-]*(?:[\\/][A-Za-z0-9._-]+)+)|\b[A-Za-z0-9][A-Za-z0-9_-]*\.[A-Za-z][A-Za-z0-9_-]{1,15}\b|\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b|\b[0-7][0-9A-HJKMNP-TV-Z]{25}\b|\b(?:[A-Za-z][A-Za-z0-9_-]{0,32}[_-][A-Za-z0-9_-]{16,}|[a-f0-9]{32,64}|[A-Za-z0-9_-]{48,})\b)/iu;

function sameSource(left: StudioSourceBindingV1, right: StudioSourceBindingV1): boolean {
  return left.sourceDigest === right.sourceDigest && left.sourceRevision === right.sourceRevision;
}

interface RuntimeWitness { readonly sourceObject: object; readonly sourceHistoryObject: object; readonly source: StudioSourceBindingV1; readonly generation: number; readonly documentReplacementEpoch: number; }

function readCurrentSource(value: unknown): RuntimeWitness | null {
  const record = readExactDataRecord(value, { required: ['sourceObject', 'sourceHistoryObject', 'source', 'generation', 'documentReplacementEpoch'] });
  const source = record && readExactDataRecord(record.source, { required: ['sourceDigest', 'sourceRevision'] });
  const sourceDigest = source?.sourceDigest;
  const sourceRevision = source?.sourceRevision;
  const generation = record?.generation;
  const epoch = record?.documentReplacementEpoch;
  if (!record || !record.sourceObject || typeof record.sourceObject !== 'object' || !record.sourceHistoryObject || typeof record.sourceHistoryObject !== 'object' || typeof sourceDigest !== 'string' || !/^[a-f0-9]{64}$/u.test(sourceDigest) || typeof sourceRevision !== 'number' || !Number.isSafeInteger(sourceRevision) || sourceRevision < 0 || typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0 || typeof epoch !== 'number' || !Number.isSafeInteger(epoch) || epoch < 0) return null;
  return Object.freeze({ sourceObject: record.sourceObject, sourceHistoryObject: record.sourceHistoryObject, source: Object.freeze({ sourceDigest: sourceDigest as StudioSourceBindingV1['sourceDigest'], sourceRevision }), generation, documentReplacementEpoch: epoch });
}

function sameWitness(left: RuntimeWitness, right: RuntimeWitness): boolean {
  return left.sourceObject === right.sourceObject && left.sourceHistoryObject === right.sourceHistoryObject && left.documentReplacementEpoch === right.documentReplacementEpoch && left.generation === right.generation && sameSource(left.source, right.source);
}

function defaultLocked(): boolean {
  return useAgentWorkspaceStore.getState().liveRunGuard
    || useAgentWorkspaceGoalDraftStore.getState().pending !== null
    || useAgentWorkspaceGoalDraftStore.getState().composerOccupied;
}

/** Normalizes only presentation whitespace; unsafe payloads are rejected, never redacted into ambiguity. */
function safeText(value: string): string | null {
  const normalized = value.replace(/\s+/gu, ' ').trim().replace(/\.\.\./gu, '…');
  return normalized.length > 0 && normalized.length <= 512 && inspectPortableStringSafety(normalized, 512).safe && !FORBIDDEN_AUTHORITY_TEXT.test(normalized) && !LOCATOR_FILE_OR_OPAQUE_ID.test(normalized) ? normalized : null;
}

function safeList(values: readonly string[]): string | null {
  const normalized: string[] = [];
  for (const value of values) {
    const item = safeText(value);
    if (item === null) return null;
    normalized.push(item);
  }
  return normalized.join('; ');
}

function appendLine(lines: string[], label: string, value: string): boolean {
  if (!value) return true;
  const line = `${label}: ${value}`;
  if (lines.join('\n').length + (lines.length ? 1 : 0) + line.length > CREATIVE_STUDIO_AGENT_RUN_DRAFT_CHAR_CAP) return false;
  lines.push(line);
  return true;
}

/**
 * Deterministically compiles the human-readable portion of a fully linked,
 * accepted Studio choice.  It intentionally does not include IDs, digests,
 * references, image material, decision rationale, or authority language.
 */
export function compileCreativeStudioAgentRunDraftV1(input: Readonly<{
  readonly brief: unknown;
  readonly direction: unknown;
}>): string | null {
  const wrapper = readExactDataRecord(input, { required: ['brief', 'direction'] });
  const brief = wrapper && parseCreativeStudioBriefV1(wrapper.brief);
  const direction = wrapper && parseCreativeDirectionV1(wrapper.direction);
  if (!brief || !direction) return null;
  const objective = safeText(brief.objective);
  const audience = safeText(brief.audience);
  const deliverable = safeText(brief.deliverable);
  const directionName = safeText(direction.direction);
  const strategy = safeText(direction.rationale);
  const keep = safeList([...direction.hierarchy, ...brief.requiredCopy]);
  const avoid = safeList(brief.constraints);
  const success = safeList(brief.acceptanceCriteria);
  if (objective === null || audience === null || deliverable === null || directionName === null || strategy === null || keep === null || avoid === null || success === null) return null;
  const lines: string[] = [];
  for (const [label, value] of [
    ['Creative Studio Direction', directionName],
    ['Objective', objective],
    ['Audience', audience],
    ['Deliverables', deliverable],
    ['Strategy', strategy],
    ['Keep', keep],
    ['Avoid', avoid],
    ['Success checks', success],
  ] as const) if (!appendLine(lines, label, value)) return null;
  const text = lines.join('\n');
  return text.length > 0 && text.length <= CREATIVE_STUDIO_AGENT_RUN_DRAFT_CHAR_CAP ? text : null;
}

/**
 * The sole Studio -> Agent Run seam. It verifies all decision evidence before
 * touching the mailbox. A failed check cannot publish, focus, queue, start,
 * prepare, consent, mutate a document, or contact a provider.
 */
export async function handoffCreativeStudioDecisionToAgentRunV1(
  evidence: CreativeStudioAgentRunHandoffEvidenceV1,
  runtime: CreativeStudioAgentRunHandoffRuntimeV1,
): Promise<CreativeStudioAgentRunHandoffResultV1> {
  let envelope: ReturnType<typeof readExactDataRecord>;
  let readSource: (() => unknown) | null = null;
  try {
    envelope = readExactDataRecord(evidence, { required: ['session', 'brief', 'direction', 'candidate', 'artifact', 'decision', 'receipt', 'evidencePack'] });
    readSource = runtime && typeof runtime.readCurrentSource === 'function' ? runtime.readCurrentSource : null;
  } catch { return Object.freeze({ code: 'invalid-input' }); }
  if (!envelope || !readSource) return Object.freeze({ code: 'invalid-input' });
  const session = parseCreativeStudioSessionV1(envelope.session);
  const brief = parseCreativeStudioBriefV1(envelope.brief);
  const direction = parseCreativeDirectionV1(envelope.direction);
  const candidate = parseDesignCandidateSpecV1(envelope.candidate);
  const artifact = parseDesignCandidateArtifactV1(envelope.artifact);
  const decision = parseStudioDecisionV1(envelope.decision);
  const receipt = parseStudioReceiptV1(envelope.receipt);
  if (!session || !brief || !direction || !candidate || !artifact || !decision || !receipt) return Object.freeze({ code: 'invalid-input' });
  if (!decision.accepted || session.phase !== 'selected' || session.selectedCandidateDigest === null || receipt.outcome !== 'selected') return Object.freeze({ code: 'evidence-missing' });
  const text = compileCreativeStudioAgentRunDraftV1({ brief, direction });
  if (text === null) return Object.freeze({ code: 'invalid-input' });
  let current: RuntimeWitness | null;
  try { current = readCurrentSource(readSource()); } catch { return Object.freeze({ code: 'source-stale' }); }
  if (!current || current.generation !== session.generation || !sameSource(current.source, session.source)) return Object.freeze({ code: 'source-stale' });
  let evidencePack: Awaited<ReturnType<typeof verifyStudioEvidencePackV1>>;
  let briefDigest: string; let directionDigest: string; let candidateDigest: string; let decisionDigest: string;
  try {
    [evidencePack, briefDigest, directionDigest, candidateDigest, decisionDigest] = await Promise.all([
      verifyStudioEvidencePackV1(envelope.evidencePack), digestCreativeStudioArtifactV1(brief), digestCreativeStudioArtifactV1(direction), digestCreativeStudioArtifactV1(candidate), digestCreativeStudioArtifactV1(decision),
    ]);
  } catch { return Object.freeze({ code: 'evidence-missing' }); }
  if (!evidencePack) return Object.freeze({ code: 'evidence-missing' });
  if (session.briefDigest !== briefDigest || candidate.briefDigest !== briefDigest || candidate.directionDigest !== directionDigest || candidateDigest !== session.selectedCandidateDigest || !session.candidateDigests.includes(candidateDigest) || decision.candidateDigest !== candidateDigest || artifact.candidateDigest !== candidateDigest || decision.materializationDigest !== artifact.materializationDigest || decision.previewDigest !== artifact.previewDigest || decision.evidenceDigest !== evidencePack.digest || receipt.briefDigest !== briefDigest || receipt.generation !== session.generation || receipt.candidateDigest !== candidateDigest || receipt.materializationDigest !== artifact.materializationDigest || receipt.previewDigest !== artifact.previewDigest || receipt.evidenceDigest !== evidencePack.digest || receipt.decisionDigest !== decisionDigest || evidencePack.sourceDigest !== session.source.sourceDigest || evidencePack.sourceRevision !== session.source.sourceRevision || evidencePack.briefDigest !== briefDigest || evidencePack.brandDigest !== candidate.brandPolicyDigest || evidencePack.referenceDigest !== candidate.referenceBoardDigest || evidencePack.directionDigest !== directionDigest || evidencePack.candidateDigest !== candidateDigest || evidencePack.materializationDigest !== artifact.materializationDigest || evidencePack.previewDigest !== artifact.previewDigest || !sameSource(candidate.source, session.source) || !sameSource(artifact.source, session.source) || !sameSource(receipt.source, session.source)) return Object.freeze({ code: 'evidence-missing' });
  let currentAfter: RuntimeWitness | null;
  try { currentAfter = readCurrentSource(readSource()); } catch { return Object.freeze({ code: 'source-stale' }); }
  if (!currentAfter || !sameWitness(current, currentAfter)) return Object.freeze({ code: 'source-stale' });
  try {
    if (defaultLocked() || (runtime.isAgentRunLocked?.() ?? false)) {
      // AX5: a busy Agent Run queues the verified direction as a brief
      // instead of refusing it outright. Queueing is durable drafting only —
      // the brief-inbox/pump contract starts nothing — and `resume-required`
      // keeps its original meaning for the case the inbox cannot accept
      // (full, unreadable, or storage unavailable). The import is dynamic on
      // purpose: this module must never link the on-demand agent-brief graph
      // into its own chunk (the `check-command-palette-boundary` lesson).
      const queueBrief = runtime.queueBrief
        ?? (await import('@/lib/automation/agent/brief/agentBriefPump')).queueAgentBriefV1;
      const queued = queueBrief({ origin: 'creative-studio', goalText: text });
      if (queued.ok) return Object.freeze({ code: 'brief-queued', text, position: queued.position });
      return Object.freeze({ code: 'resume-required' });
    }
  } catch { return Object.freeze({ code: 'resume-required' }); }
  try {
    (runtime.publishDraft ?? publishAgentWorkspaceGoalDraft)(text);
  } catch {
    return Object.freeze({ code: 'resume-required' });
  }
  try { (runtime.openWorkspace ?? openAgentWorkspace)(); } catch { return Object.freeze({ code: 'draft-published-open-failed', text }); }
  return Object.freeze({ code: 'draft-published', text });
}

/**
 * The one production entry point, called by the Creative Studio Delivery
 * stage's explicit human gesture.
 *
 * It **drafts and starts nothing**. The only two effects reachable from here
 * are `publishAgentWorkspaceGoalDraft` (one text entry in the goal mailbox,
 * whose module contract is "draft only") and `openAgentWorkspace` (focus). No
 * run begins, no plan is prepared, no consent is granted, and the approval is
 * not spent: the intent stays claimable by the separate Create Editable
 * Document gesture, which is the only path that mutates a document.
 */
export async function offerCreativeStudioSelectionToAgentRunV1(
  intent: CreativeStudioSelectedIntentV1,
): Promise<CreativeStudioAgentRunHandoffResultV1> {
  let evidence: Awaited<ReturnType<typeof readCreativeStudioSelectedDecisionEvidenceV1>>;
  try { evidence = await readCreativeStudioSelectedDecisionEvidenceV1(intent); } catch { return Object.freeze({ code: 'invalid-input' }); }
  if (!evidence) return Object.freeze({ code: 'evidence-missing' });
  // The envelope is exact: `readCurrentSource` is runtime, not evidence, and an
  // extra own property would be refused by `readExactDataRecord`.
  const { readCurrentSource: readSource, ...envelope } = evidence;
  return handoffCreativeStudioDecisionToAgentRunV1(envelope, { readCurrentSource: readSource });
}
