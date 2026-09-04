import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { AgentEditCriticCodeV1 } from '@/lib/automation/agent/agentEditCritic';
import type {
  AgentImageInspectionMetric,
  AgentImageInspectionV1,
} from '@/lib/automation/agent/agentImageInspection';
import type { AgentCheckpointDiffResultV1 } from '@/lib/automation/agent/agentObservationContractV2';
import type { AgentPlanPresetIdV1 } from '@/lib/automation/agent/plan/agentPlanPresets';
import {
  AGENT_CRITIC_CALIBRATION_V1,
  type AgentCriticCalibrationStateV1,
} from '@/lib/automation/agent/review/agentCriticCalibrationV1';
import {
  agentCriticRuntimeFromModuleV1,
  isAgentCriticClippingCodeV1,
  projectAgentCriticReportV1,
  type AgentCriticProjectionV1,
  type AgentCriticRuntimeV1,
} from '@/lib/automation/agent/review/agentCriticProjectionV1';
import {
  AGENT_CRITIC_CHECKS_UNAVAILABLE_COPY,
  AGENT_CRITIC_FRAME_SUGGESTIONS_REGION_COPY,
  AGENT_CRITIC_NO_ALTERNATIVE_COPY,
  agentCriticChecksNotMeasuredCopyV1,
  agentCriticFrameSuggestionNameV1,
} from './copy';
import { formatCriticVoiceV1 } from './criticVoiceCopy';

/*
 * CR8 § 3.2 / § 3.3 — the critics, speaking about whichever single frame CR1's
 * one chip host is currently displaying.
 *
 * There is one mount and one host. This component adds no chip, no second
 * listbox, no role, and no live region: it renders readings for the displayed
 * frame, and — outside the listbox, in its own named `Frame suggestions`
 * region — at most one labelled control per reading that selects a frame
 * ALREADY registered in the same group.
 *
 * ## Nothing here authors a value or resolves a decision
 * A suggestion can only ever point at an existing frame descriptor and call
 * that lane's own `onAudition` / `onCommit`. It never synthesises a scale, a
 * preset, a parameter, or a frame; it never keeps, reverts, rewinds, repairs,
 * retries, or settles anything; and a reading with no honest alternative is
 * plain text rather than a greyed control, because a disabled button implies an
 * action exists (§ 5.1).
 *
 * ## A press may not resolve its own audition
 * Hover and focus audition. The press that FIRST auditions an alternative — a
 * touch tap, which delivers no `pointerenter` — cannot also commit it; the
 * second press on that same still-current target does (north-star § 7's tap
 * twin, the narrow reading AX33 § 3.5 permits). With a mouse or a keyboard the
 * audition already exists by the time the press arrives, so the press commits,
 * and cr6's browser finding — a rule that swallowed every press on a surface
 * that never auditions — cannot happen here, because the arming is tracked per
 * alternative rather than assumed.
 *
 * ## The run-history group is deliberately voice-only
 * CR4's history frames carry a select-only `onCommit` whose meaning is "record
 * a rewind target". CR8 must not reach a rewind path at all, so a displayed
 * frame whose evidence says `run-history` gets readings and NO control (§ 3.3).
 * That is narrower than § 5.1's `Preview history frame…` button, and narrower
 * is the direction this program fails in.
 *
 * ## The evaluator is dynamic-import-only
 * The one edge to `agentEditCritic` in this file is a memoised literal
 * `import('@/lib/automation/agent/agentEditCritic')`. It keeps the eight
 * critics in `agent-learn-lazy` and out of every graph that would otherwise
 * pull them in (AX30's M8 failure). An unavailable chunk renders "not
 * measured" and blocks nothing.
 */

/**
 * The per-frame evidence a voice needs, keyed by the host's own `frameId`.
 *
 * The lane that registers a frame group owns supplying this: the evidence must
 * describe the SPECULATIVE document that frame displays, not the committed
 * canvas, so it cannot be captured here — `inspectImage` reads the installed
 * document, and calling that a frame reading would be a measurement of the
 * wrong pixels.
 */
export interface CanvasReplyMeasuredFrameV1 {
  readonly frameId: string;
  readonly documentId: string;
  readonly documentRevision: number;
  readonly documentGeneration: number;
  readonly proposalFingerprint: string;
  readonly choice:
    | { readonly kind: 'shipped-scale'; readonly id: string; readonly scalePercent: number }
    | { readonly kind: 'shipped-preset'; readonly id: AgentPlanPresetIdV1 }
    | { readonly kind: 'human-handle'; readonly fingerprint: string }
    /** CR4's filmstrip: a committed history state, never an offer (§ 3.3). */
    | { readonly kind: 'run-history'; readonly historyCommandId: string };
  readonly beforeInspection: AgentImageInspectionV1 | null;
  readonly afterInspection: AgentImageInspectionV1 | null;
  readonly checkpointDiff: AgentCheckpointDiffResultV1 | null;
  /** Bumped by the owning lane whenever the evidence above is recaptured. */
  readonly reportGeneration: number;
}

type AgentEditCriticModuleV1 = typeof import('@/lib/automation/agent/agentEditCritic');

let criticModulePromise: Promise<AgentEditCriticModuleV1> | null = null;

/** The single literal dynamic edge, memoised so one fetch serves every mount. */
export function loadAgentCriticRuntimeV1(): Promise<AgentCriticRuntimeV1> {
  criticModulePromise ??= import('@/lib/automation/agent/agentEditCritic');
  return criticModulePromise.then(agentCriticRuntimeFromModuleV1);
}

/**
 * The metric groups a frame's evidence must carry, off the same memoised edge.
 *
 * The evaluator names them itself — "a capture host unions these with whatever
 * the outcome expectation already requests, so the critics ride the same single
 * readback rather than adding one" (`agentEditCritic.ts`) — and a lane that
 * retyped the five group names in the capturing file would become a second
 * source of truth for what the critics read. So the producer of
 * `CanvasReplyMeasuredFrameV1` asks here, and the one literal `import(...)`
 * above stays the only edge to the evaluator in this tree's UI.
 */
export function loadAgentCriticInspectionGroupsV1(): Promise<readonly AgentImageInspectionMetric[]> {
  criticModulePromise ??= import('@/lib/automation/agent/agentEditCritic');
  return criticModulePromise.then((module) => module.AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1);
}

/** Two frames describe the same pixels-before state, so they are comparable. */
function sameSubject(
  left: CanvasReplyMeasuredFrameV1,
  right: CanvasReplyMeasuredFrameV1,
): boolean {
  return left.documentId === right.documentId
    && left.documentRevision === right.documentRevision
    && left.documentGeneration === right.documentGeneration
    && left.proposalFingerprint === right.proposalFingerprint;
}

function salienceOf(projection: AgentCriticProjectionV1, code: AgentEditCriticCodeV1): number | null {
  const row = projection.rows.find((candidate) => candidate.code === code);
  return row === undefined ? null : row.salienceBp;
}

/** True when `candidate` carries a clipping reading `displayed` does not. */
function introducesClipping(
  displayed: AgentCriticProjectionV1,
  candidate: AgentCriticProjectionV1,
): boolean {
  return candidate.rows.some((row) => {
    if (!isAgentCriticClippingCodeV1(row.code)) return false;
    const before = salienceOf(displayed, row.code);
    return before === null || row.salienceBp > before;
  });
}

/**
 * What a voice needs from one registered frame, described structurally.
 *
 * CR1's `AgentCanvasReplyFrameDescriptor` satisfies it exactly. Naming the
 * members rather than importing the host's interface keeps the dependency in
 * one direction — the host imports this component, and this component imports
 * nothing back — so there is no module cycle to reason about at load time.
 */
export interface CriticFrameTargetV1 {
  readonly id: string;
  readonly label: string;
  readonly disabled?: boolean;
  readonly onAudition?: () => void;
  readonly onCommit: () => void;
}

export interface AgentCriticMeasuredCandidateV1 {
  readonly frame: CanvasReplyMeasuredFrameV1;
  readonly projection: AgentCriticProjectionV1;
  /** Position in the owning lane's own frame order — the nearness metric. */
  readonly index: number;
}

/**
 * The one alternative a reading may point at, or null.
 *
 * Every clause is a refusal: a different subject, a choice the person never
 * authored, a frame that does not actually reduce the implicated reading, or
 * one that trades it for new clipping all disqualify. "Nearest" is nearest in
 * the registering lane's own frame order, with the frame id as a stable
 * tie-break so the same inputs always choose the same frame.
 */
export function selectAgentCriticAlternativeFrameV1(input: {
  readonly displayed: CanvasReplyMeasuredFrameV1;
  readonly displayedIndex: number;
  readonly displayedProjection: AgentCriticProjectionV1;
  readonly code: AgentEditCriticCodeV1;
  readonly candidates: readonly AgentCriticMeasuredCandidateV1[];
}): CanvasReplyMeasuredFrameV1 | null {
  const { candidates, code, displayed, displayedIndex, displayedProjection } = input;
  if (displayed.choice.kind === 'run-history') return null;
  const implicated = salienceOf(displayedProjection, code);
  if (implicated === null) return null;

  let best: AgentCriticMeasuredCandidateV1 | null = null;
  for (const candidate of candidates) {
    if (candidate.frame.frameId === displayed.frameId) continue;
    if (!sameSubject(displayed, candidate.frame)) continue;
    const kind = candidate.frame.choice.kind;
    if (kind !== 'shipped-scale' && kind !== 'shipped-preset') continue;
    const theirs = salienceOf(candidate.projection, code);
    if (theirs !== null && theirs >= implicated) continue;
    if (introducesClipping(displayedProjection, candidate.projection)) continue;
    if (best === null) {
      best = candidate;
      continue;
    }
    const bestDistance = Math.abs(best.index - displayedIndex);
    const distance = Math.abs(candidate.index - displayedIndex);
    if (distance < bestDistance) best = candidate;
    else if (distance === bestDistance && candidate.frame.frameId < best.frame.frameId) {
      best = candidate;
    }
  }
  return best === null ? null : best.frame;
}

/** Identity of the exact thing on screen; any change revokes an armed press. */
function frameIdentityKey(frame: CanvasReplyMeasuredFrameV1): string {
  return [
    frame.frameId,
    frame.documentId,
    frame.documentRevision,
    frame.documentGeneration,
    frame.proposalFingerprint,
    frame.reportGeneration,
  ].join('|');
}

export function CriticFrameVoices({
  calibration = AGENT_CRITIC_CALIBRATION_V1,
  descriptionId,
  displayedFrameId,
  frames,
  loadCriticRuntime = loadAgentCriticRuntimeV1,
  measurements,
}: {
  /** § 3.11: overridden only by tests, never by storage, config, or a global. */
  readonly calibration?: AgentCriticCalibrationStateV1;
  /** The host points its displayed option's `aria-describedby` at this id. */
  readonly descriptionId: string;
  readonly displayedFrameId: string;
  /** The displayed frame's own group, in the registering lane's order. */
  readonly frames: readonly CriticFrameTargetV1[];
  readonly loadCriticRuntime?: () => Promise<AgentCriticRuntimeV1>;
  readonly measurements: readonly CanvasReplyMeasuredFrameV1[];
}) {
  const [runtime, setRuntime] = useState<AgentCriticRuntimeV1 | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let live = true;
    loadCriticRuntime().then(
      (loaded) => { if (live) setRuntime(loaded); },
      () => { if (live) setUnavailable(true); },
    );
    return () => { live = false; };
  }, [loadCriticRuntime]);

  const displayed = useMemo(
    () => measurements.find((frame) => frame.frameId === displayedFrameId) ?? null,
    [displayedFrameId, measurements],
  );

  const candidates = useMemo<readonly AgentCriticMeasuredCandidateV1[]>(() => {
    if (runtime === null) return [];
    return frames.flatMap((descriptor, index) => {
      const frame = measurements.find((entry) => entry.frameId === descriptor.id);
      if (frame === undefined) return [];
      const report = runtime.evaluate(
        frame.beforeInspection, frame.afterInspection, frame.checkpointDiff,
      );
      const projection = projectAgentCriticReportV1({
        calibration, report, runtime: runtime.adapter,
      });
      return [{ frame, index, projection }];
    });
  }, [calibration, frames, measurements, runtime]);

  const displayedEntry = useMemo(
    () => candidates.find((entry) => entry.frame.frameId === displayedFrameId) ?? null,
    [candidates, displayedFrameId],
  );

  /** Which alternative is currently auditioned, so a press knows what it is. */
  const armedRef = useRef<string | null>(null);
  /** True while the in-flight press is the one that created the audition. */
  const pressCreatedAuditionRef = useRef(false);
  const consumedRef = useRef<string | null>(null);
  const identity = displayed === null ? null : frameIdentityKey(displayed);

  useEffect(() => {
    // Any identity movement revokes the audition and the consumption record
    // before another selection can exist (ADR 0074 "Revoke").
    armedRef.current = null;
    pressCreatedAuditionRef.current = false;
    consumedRef.current = null;
  }, [identity]);

  const auditionFrame = useCallback((frameId: string) => {
    if (armedRef.current === frameId) return false;
    armedRef.current = frameId;
    frames.find((descriptor) => descriptor.id === frameId)?.onAudition?.();
    return true;
  }, [frames]);

  const commitFrame = useCallback((frameId: string) => {
    if (consumedRef.current !== null) return;
    const descriptor = frames.find((entry) => entry.id === frameId);
    if (descriptor === undefined || descriptor.disabled === true) return;
    consumedRef.current = frameId;
    descriptor.onCommit();
  }, [frames]);

  if (unavailable) {
    return (
      <p className="w-full text-[12px] leading-5 text-muted" data-critic-frame-voices="unavailable">
        {AGENT_CRITIC_CHECKS_UNAVAILABLE_COPY}
      </p>
    );
  }
  // Pending evaluation mounts no control, moves no focus, and says nothing
  // (§ 5.3). A late result renders for the still-current frame or not at all.
  if (runtime === null || displayed === null || displayedEntry === null) return null;

  const { projection } = displayedEntry;
  const voices = projection.voiceRows.flatMap((row) => {
    const sentence = formatCriticVoiceV1(row, runtime.adapter);
    if (sentence === null) return [];
    const alternative = displayed.choice.kind === 'run-history'
      ? null
      : selectAgentCriticAlternativeFrameV1({
        candidates,
        code: row.code,
        displayed,
        displayedIndex: displayedEntry.index,
        displayedProjection: projection,
      });
    const descriptor = alternative === null
      ? undefined
      : frames.find((entry) => entry.id === alternative.frameId);
    return [{ descriptor, row, sentence }];
  });

  if (voices.length === 0 && projection.notMeasured.length === 0) return null;

  return (
    <section
      aria-label={AGENT_CRITIC_FRAME_SUGGESTIONS_REGION_COPY}
      className="mt-2 flex w-full flex-col gap-1"
      data-critic-frame-voices="true"
      data-critic-frame-id={displayed.frameId}
    >
      <div className="flex flex-col gap-1" id={descriptionId}>
        {voices.map(({ row, sentence }) => (
          <p
            className="text-[12px] leading-5 text-secondary"
            data-critic-code={row.code}
            data-critic-severity={row.severity}
            key={row.code}
          >
            {sentence}
          </p>
        ))}
        {projection.notMeasured.length === 0 ? null : (
          <p className="text-[12px] leading-5 text-muted" data-critic-not-measured="true">
            {agentCriticChecksNotMeasuredCopyV1(projection.notMeasured.length)}
          </p>
        )}
      </div>
      <p className="text-[12px] leading-5 text-muted">{runtime.scopeLine}</p>
      {voices.map(({ descriptor, row, sentence }) => (descriptor === undefined ? (
        <p className="text-[12px] leading-5 text-muted" key={row.code}>
          {AGENT_CRITIC_NO_ALTERNATIVE_COPY}
        </p>
      ) : (
        <button
          aria-label={agentCriticFrameSuggestionNameV1(descriptor.label, sentence)}
          className="focus-ring min-h-11 w-full rounded border border-border bg-panel-raised px-3 text-left text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover"
          data-critic-frame-suggestion={row.code}
          key={row.code}
          onClick={() => {
            // The press that created this audition may not also resolve it.
            if (pressCreatedAuditionRef.current) {
              pressCreatedAuditionRef.current = false;
              return;
            }
            commitFrame(descriptor.id);
          }}
          onFocus={() => { auditionFrame(descriptor.id); }}
          onPointerDown={() => {
            pressCreatedAuditionRef.current = auditionFrame(descriptor.id);
          }}
          onPointerEnter={() => { auditionFrame(descriptor.id); }}
          type="button"
        >
          {agentCriticFrameSuggestionNameV1(descriptor.label, sentence)}
        </button>
      )))}
    </section>
  );
}
