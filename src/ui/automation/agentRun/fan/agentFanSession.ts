/**
 * CR5a — the fan session: audition, then one checked commit
 * (`.codex/cr5-the-fan.md` §3.1, ADR 0071 decisions 3–6).
 *
 * Everything on the audition side is a display act. It derives a speculative
 * `Document` from the audited snapshot, hands it to the Canvas's caller-neutral
 * transient-preview slot, and keeps the lease that slot minted. It writes no
 * store state, no History command, no checkpoint and no witness, and it can be
 * thrown away at any moment.
 *
 * The commit side is the one narrow admission, and it is deliberately layered:
 *
 * 1. **The frame.** The lease the Canvas minted for exactly this candidate must
 *    still be the one this session holds. A displaced, cleared or refused
 *    preview leaves no lease, and no lease means no commit — this arm is the
 *    fan's alone, because the executor below knows nothing about leases.
 * 2. **The source witness, re-read at the instant of activation.** The same
 *    `Document` object, the same committed revision, the same active layer. The
 *    lease proves ADMISSION, not scan-out (§12.18), so this re-read is what
 *    makes the copy's promise — “this is showing and nothing changed underneath
 *    it” — true at the moment of the press rather than at the moment of hover.
 * 3. **The checked executor.** `executeAgentLocalToolV1` is the only way an
 *    option is applied. It re-fences the observed document, publishes through
 *    the exact store command, and returns the mutation checkpoint. A direct
 *    editor `applyPreset` would produce a native undo entry and no agent
 *    checkpoint or commit witness, which is exactly what north-star §4.2
 *    forbids.
 *
 * Guards 2 and 3 overlap on a changed document on purpose, and they are not
 * redundant: without guard 2 the executor is entered, a lock is acquired, and
 * the person is told a generic failure instead of the honest stale sentence.
 * The executor call count is what tells the two apart.
 */
import { executeAgentLocalToolV1 } from '@/lib/automation/agent/local/agentLocalToolExecution';
import {
  resolveAgentFanCandidateV1,
  type AgentFanRefusalPresentationV1,
  type AgentFanShippableIdV1,
  type ResolvedAgentFanCandidateV1,
} from '@/lib/automation/agent/local/agentFanCandidates';
import { buildPortableLookDocumentV1 } from '@/lib/automation/agent/recipe/agentRecipeDocumentBuilders';
import type { AgentMutationCheckpoint } from '@/lib/automation/agent/run/agentMutationCheckpoint';
import type { AgentObservationV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { AutomationCanvasActions } from '@/lib/automation/agent/canvasPort';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import type { AutomationRuntime } from '@/lib/automation/recipe/runtime';
import type {
  TransientDocumentPreviewActionResult,
  TransientDocumentPreviewRequest,
} from '@/lib/shell/transientDocumentPreview';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

import {
  AGENT_CANVAS_REPLY_CLEARED_COPY,
  AGENT_FAN_VISUAL_LABEL_COPY,
  agentFanAuditionCaptionV1,
} from './agentFanCopy';

/** The tool the shipped cut commits through, and the only one it names. */
export const AGENT_FAN_TOOL_V1 = 'gimpshop.apply_portable_look' as const;

export type AgentFanPhaseV1 =
  | 'idle'
  | 'previewing'
  | 'ready'
  | 'committing'
  | 'closed';

/**
 * The audited frame the canvas admitted, and nothing this surface could mint
 * for itself: the lease comes from the Canvas, the digest from the audited
 * catalog.
 */
export interface AgentFanAdmittedFrameV1 {
  readonly candidateId: AgentFanShippableIdV1;
  readonly candidateDigest: string;
  readonly source: AgentFanRefusalPresentationV1['source'];
  readonly leaseToken: string;
}

export type AgentFanTargetV1 =
  | Readonly<{ ok: true; layer: Layer }>
  | Readonly<{
      ok: false;
      reason:
        | 'no-document'
        | 'source-changed'
        | 'layer-missing'
        | 'layer-locked'
        | 'layer-incompatible'
        | 'selection-active';
    }>;

/**
 * The one eligibility rule, written once so the audition and the commit can
 * never disagree about what the option would be applied to.
 *
 * It reproduces the checked executor's own target rule (active layer, raster,
 * unlocked, no text or vector content, no live selection) rather than guessing
 * a friendlier one: an option the executor would refuse must never be offered
 * as if a press would apply it.
 */
export function agentFanTargetLayerV1(
  document: Document | null,
  presentation: AgentFanRefusalPresentationV1,
): AgentFanTargetV1 {
  const refuse = (reason: Exclude<AgentFanTargetV1, { ok: true }>['reason']): AgentFanTargetV1 =>
    Object.freeze({ ok: false as const, reason });
  if (!document) return refuse('no-document');
  if (
    document.id !== presentation.source.documentId ||
    document.revision !== presentation.source.revision ||
    document.activeLayerId !== presentation.source.activeLayerId
  )
    return refuse('source-changed');
  if (document.selection !== null) return refuse('selection-active');
  const layer = document.layers.find((candidate) => candidate.id === document.activeLayerId);
  if (!layer) return refuse('layer-missing');
  if (layer.locked) return refuse('layer-locked');
  if (layer.type !== 'raster' || layer.text !== undefined || layer.vector !== undefined)
    return refuse('layer-incompatible');
  return Object.freeze({ ok: true as const, layer });
}

export type AgentFanAuditionResultV1 =
  | Readonly<{
      code: 'shown';
      frame: AgentFanAdmittedFrameV1;
      candidate: ResolvedAgentFanCandidateV1;
    }>
  | Readonly<{
      code: 'unresolved' | 'stale' | 'occupied' | 'unavailable';
    }>;

export interface AgentFanAuditionInputV1 {
  readonly presentation: AgentFanRefusalPresentationV1;
  readonly candidateId: string;
  /** One-based position in the shown set, for the measured caption. */
  readonly ordinal: number;
  readonly count: number;
  readonly ownerToken: string;
  readonly document: Document | null;
  readonly previewTransientDocument: (
    request: TransientDocumentPreviewRequest,
  ) => TransientDocumentPreviewActionResult;
  readonly onCleared?: () => void;
}

/**
 * Shows one candidate on the live canvas, or refuses without showing anything.
 *
 * Nothing here is retried and nothing is queued: a refused admission
 * (`occupied` — a History scrub or a Before/After comparison owns the canvas —
 * `stale`, or `unavailable`) leaves the option reachable and the canvas alone.
 */
export function auditionAgentFanCandidateV1(
  input: AgentFanAuditionInputV1,
): AgentFanAuditionResultV1 {
  const refuse = (code: Exclude<AgentFanAuditionResultV1, { code: 'shown' }>['code']): AgentFanAuditionResultV1 =>
    Object.freeze({ code });
  const candidate = resolveAgentFanCandidateV1(input.candidateId);
  if (!candidate) return refuse('unresolved');
  if (!input.presentation.fanCandidates.includes(candidate.presetId)) return refuse('unresolved');
  const target = agentFanTargetLayerV1(input.document, input.presentation);
  if (!target.ok) return refuse(target.reason === 'no-document' ? 'unavailable' : 'stale');
  const source = input.document!;
  const previewDocument = buildPortableLookDocumentV1(source, target.layer, candidate.snapshot);
  if (!previewDocument) return refuse('unavailable');
  const added = previewDocument.layers
    .find((layer) => layer.id === target.layer.id)
    ?.effects.slice(target.layer.effects.length)
    .map((effect) => effect.id) ?? [];
  if (added.length === 0) return refuse('unavailable');

  const outcome = input.previewTransientDocument({
    affectedEffectNodeIds: Object.freeze(added),
    kind: 'show',
    onCleared: () => { input.onCleared?.(); },
    ownerToken: input.ownerToken,
    presentation: Object.freeze({
      announceCleared: AGENT_CANVAS_REPLY_CLEARED_COPY,
      announceShown: agentFanAuditionCaptionV1(candidate.label, input.ordinal, input.count),
      visualLabel: AGENT_FAN_VISUAL_LABEL_COPY,
    }),
    previewDocument,
    sourceDocument: source,
  });
  if (outcome.code !== 'shown')
    return refuse(outcome.code === 'occupied' ? 'occupied' : outcome.code === 'stale' ? 'stale' : 'unavailable');
  return Object.freeze({
    code: 'shown' as const,
    candidate,
    frame: Object.freeze({
      candidateId: candidate.presetId,
      candidateDigest: candidate.previewDigest,
      source: input.presentation.source,
      leaseToken: outcome.leaseToken,
    }),
  });
}

export type AgentFanCommitCodeV1 =
  | 'committed'
  | 'frame-lost'
  | 'candidate-mismatch'
  | 'stale-source'
  | 'refused'
  | 'commit-state-uncertain';

export type AgentFanCommitResultV1 =
  | Readonly<{
      code: 'committed';
      checkpoint: AgentMutationCheckpoint | null;
      revisionBefore: number;
      revisionAfter: number;
      label: string;
    }>
  | Readonly<{ code: Exclude<AgentFanCommitCodeV1, 'committed'> }>;

export interface AgentFanCommitInputV1 {
  readonly presentation: AgentFanRefusalPresentationV1;
  readonly frame: AgentFanAdmittedFrameV1;
  readonly candidateId: string;
  /** The exact object the audition derived from, by identity. */
  readonly expectedDocument: Document;
  /** The active layer's opaque handle, from the observation graph. */
  readonly activeHandle: string;
  readonly observation: AgentObservationV1;
  readonly observedStatus: AutomationEditorStatus;
  readonly getStatus: () => AutomationEditorStatus;
  readonly runtime: AutomationRuntime;
  readonly actions: AutomationCanvasActions | null;
  readonly actionDigest: string;
  readonly signal: AbortSignal;
  readonly assertActive: () => boolean;
  /** The live source, re-read at the instant of activation. */
  readonly readDocument: () => Document | null;
}

/**
 * The one explicit activation (ADR 0071 decision 6).
 *
 * A labelled press reaches this, and nothing else does: no hover, no focus, no
 * reel landing, no timeout, no unlabelled canvas tap, and no captured release.
 */
export async function commitAgentFanCandidateV1(
  input: AgentFanCommitInputV1,
): Promise<AgentFanCommitResultV1> {
  const refuse = (code: Exclude<AgentFanCommitCodeV1, 'committed'>): AgentFanCommitResultV1 =>
    Object.freeze({ code });
  const candidate = resolveAgentFanCandidateV1(input.candidateId);
  if (!candidate) return refuse('candidate-mismatch');

  // 1. The frame. The Canvas minted this lease for exactly this candidate, and
  //    a displacement between the audition and the press clears it.
  if (input.frame.leaseToken.length === 0) return refuse('frame-lost');
  if (input.frame.candidateId !== candidate.presetId) return refuse('candidate-mismatch');
  if (input.frame.candidateDigest !== candidate.previewDigest) return refuse('candidate-mismatch');
  if (input.frame.source !== input.presentation.source) return refuse('candidate-mismatch');

  // 2. The source witness, re-read now rather than trusted from the audition.
  const live = input.readDocument();
  if (
    live === null ||
    live !== input.expectedDocument ||
    live.revision !== input.presentation.source.revision ||
    live.activeLayerId !== input.presentation.source.activeLayerId
  )
    return refuse('stale-source');
  if (!agentFanTargetLayerV1(live, input.presentation).ok) return refuse('stale-source');
  if (input.signal.aborted || !input.assertActive()) return refuse('refused');

  // 3. The checked executor: one native command, one mutation checkpoint, one
  //    exact commit witness. There is no other commit path in this surface.
  const result = await executeAgentLocalToolV1({
    actionDigest: input.actionDigest,
    actions: input.actions,
    args: { layer: input.activeHandle, presetId: candidate.snapshot.id },
    assertActive: input.assertActive,
    getStatus: input.getStatus,
    observation: input.observation,
    observedDocument: input.expectedDocument,
    observedStatus: input.observedStatus,
    runtime: input.runtime,
    signal: input.signal,
    tool: AGENT_FAN_TOOL_V1,
  });

  if (result.kind === 'committed')
    return Object.freeze({
      code: 'committed' as const,
      checkpoint: result.checkpoint,
      revisionBefore: result.revisionBefore,
      revisionAfter: result.revisionAfter,
      label: candidate.label,
    });
  if (result.kind === 'uncertain' || result.kind === 'attention-required')
    return refuse('commit-state-uncertain');
  if (result.kind === 'stale') return refuse('stale-source');
  return refuse('refused');
}
