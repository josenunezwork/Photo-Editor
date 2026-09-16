import { useCallback, useEffect, useRef, useState } from 'react';

import type { LocalRegionPauseSettlement } from '@/ui/automation/agentRun/autopilot/regions/LocalRegionCleanupWorkspace';
import type { LocalSpatialTreatment } from '@/lib/automation/spatial/localSpatialGoalPreflight';

/*
 * ── OAS M2 (ADR 0088) — the region pause ─────────────────────────────────────
 *
 * ADR 0088: "A run may pause in place into a reviewed moment — mark or accept a
 * region — and the pause mints its own EXISTING one-use capability beside the
 * grant. A pause narrows; it never widens. The run's identity, counters and
 * grant survive the pause; the pause consumes no turn, no provider request and
 * no mutation attempt."
 *
 * This hook is that pause, and deliberately nothing else. It holds two facts —
 * whether the pause is open and the display-only advice the host handed it —
 * and it calls back when the pause settles or is cancelled. It reads no
 * counter, no grant, no limit and no provider state, and it has no port that
 * could write one: that is what makes invariant 2 ("a pause consumes no turn,
 * request, observation or mutation attempt") a property of the code rather
 * than of the caller's discipline.
 *
 * Authority stays exactly where ADR 0008 § Mask Authority put it. Every mask,
 * treatment, approval, receipt and execution inside the pause is minted and
 * consumed by `LocalRegionCleanupWorkspace` through the reviewed-mask canvas
 * actions (`contentAwareFillReviewedMask`, `opaqueCoverReviewedMask`,
 * `regionalGaussianBlurReviewedMask`) — the same door the AI Treatment takeover
 * used. This hook opens that door for a second host; it does not add one.
 */

/** Display-only advice a host may carry into a pause. None of it authorizes anything. */
export interface RegionPauseAdvice {
  /** Parent-provided local goal advice; never a treatment selection. */
  readonly advisoryTreatment: LocalSpatialTreatment | null;
  /** The exact reviewed goal retained in this browser view. */
  readonly reviewedGoal: string | null;
  /** A reviewed in-memory query that may seed the optional suggestion panel. */
  readonly suggestionQuery: string | null;
  /** A display-only rectangle; only an explicit click can add a local draft. */
  readonly suggestedRegion: RegionPauseSuggestedRegion | null;
}

export interface RegionPauseSuggestedRegion {
  readonly rect: Readonly<{
    height: number;
    width: number;
    x: number;
    y: number;
  }>;
  readonly selectionMutation: false;
}

export const EMPTY_REGION_PAUSE_ADVICE: RegionPauseAdvice = Object.freeze({
  advisoryTreatment: null,
  reviewedGoal: null,
  suggestionQuery: null,
  suggestedRegion: null,
});

/**
 * OAS M2 (ADR 0088) — the outcome `executeProposal` returns when a spatial goal
 * opened the pause instead of ending the run. It is deliberately NOT `'pause'`:
 * the run driver settles an ordinary Autopilot review pause `partial`, and a
 * settlement latches the execution epoch, revokes the grant and writes a
 * terminal receipt to run history. A region pause must survive all three.
 */
export const AGENT_RUN_REGION_PAUSE_OUTCOME_V1 = 'region-pause';

/** What the run driver may do with a pause outcome, and nothing else. */
export type AgentRunPauseOutcomeV1 = 'pause' | 'region-pause';

/**
 * ADR 0088 invariant 2: "A pause consumes no turn, request, observation or
 * mutation attempt."
 *
 * An ordinary review pause is terminal in the one-prompt Autopilot posture
 * unless the fresh-preview effect has already armed its own dispatch, so it
 * settles `partial`. A REGION pause is not a terminal at all: this returns
 * `null` for it under every combination of run state, which is what leaves the
 * epoch unlatched, the receipt unwritten, the grant alive and the counters
 * where the pause found them. The rule lives here rather than inline in the
 * driver so that the two answers can be read, and tested, side by side.
 */
export function agentRunPauseSettlementV1(
  outcome: AgentRunPauseOutcomeV1,
  run: {
    readonly autopilotActive: boolean;
    readonly dispatchPending: boolean;
  },
): 'partial' | null {
  if (outcome === AGENT_RUN_REGION_PAUSE_OUTCOME_V1) return null;
  return run.autopilotActive && !run.dispatchPending ? 'partial' : null;
}

/**
 * OAS M2 (ADR 0088) — the re-entry condition of the Autopilot dispatch effect
 * in `AgentRunWorkspace.tsx`, as a value.
 *
 * WHICH EFFECT RESUMES A RUN AFTER A REGION PAUSE: a settled pause does not
 * itself call the run driver. `onSettled` writes the
 * `local-region-review-settled` timeline entry and, when an Autopilot task is
 * still live, arms `autopilotDispatchPending`. The effect whose dependency
 * array is `[autopilotDispatchPending, executionOwner, preview, run]` is the
 * one that re-enters `run()`, and it does so on the first render at which
 * every clause below is true: the flag is armed, the task still has an output
 * document, the live preview is still of that document, no execution owns the
 * canvas and no run controller is already in flight. It disarms the flag in
 * the same tick, so a resume happens once.
 *
 * A cancelled pause arms nothing: `onCancelled` puts the run back to `paused`
 * and writes `local-region-review-cancelled`, so this answers `false` and the
 * person's own controls remain the only way out of the pause.
 *
 * The three clauses that can hold a resume back are all transient states the
 * host already re-renders on (a preview being prepared, an execution owning
 * the canvas, a controller in flight); the one that is not — the pause having
 * replaced the task's output document — is caught by the sibling effect above
 * it, which settles the task `uncertain` rather than leaving it armed forever.
 */
export function agentRunDispatchReentryV1(state: {
  readonly controllerActive: boolean;
  readonly dispatchPending: boolean;
  readonly executionOwner: unknown;
  readonly output: unknown;
  readonly previewDocument: unknown;
}): boolean {
  if (!state.dispatchPending || !state.output) return false;
  if (state.previewDocument !== state.output) return false;
  return state.executionOwner === null && !state.controllerActive;
}

/** The Library identity a pause was opened on. It carries no authority. */
export type RegionPauseTargetResultV1 =
  | {
      readonly code: 'opened';
      readonly documentRefIds: readonly string[];
      readonly projectId: string;
    }
  | { readonly code: 'unavailable' };

export interface RegionPauseTargetPorts {
  /** Adds the run's current document to that project; the Library's writer. */
  readonly addDocumentToProject: (
    projectId: string,
  ) => Promise<{ readonly id: string }>;
  /** The live project ids, read AFTER the write so the mount can resolve one. */
  readonly listProjectIds: () => readonly string[];
  /** The chosen existing project, or a fresh one created for this review. */
  readonly resolveProject: () => Promise<{ readonly id: string } | null>;
}

/**
 * OAS M2 (ADR 0088) — prepare the Library target a region pause mounts on.
 *
 * It answers one question — can the pause actually open? — and it answers it
 * only after the work is done: the project exists, the document is in it, and
 * the project is still in the live Library state the pause's mount reads. A
 * host may set its run to `paused` on `opened` and on nothing else; every
 * other path returns `unavailable`, so a run never waits for a surface that
 * will not mount. Nothing here reads or writes a counter, a grant or a limit.
 */
export async function openRegionPauseTargetV1(
  ports: RegionPauseTargetPorts,
): Promise<RegionPauseTargetResultV1> {
  try {
    const project = await ports.resolveProject();
    if (!project) return { code: 'unavailable' };
    const documentRef = await ports.addDocumentToProject(project.id);
    if (!ports.listProjectIds().includes(project.id))
      return { code: 'unavailable' };
    return {
      code: 'opened',
      documentRefIds: [documentRef.id],
      projectId: project.id,
    };
  } catch {
    return { code: 'unavailable' };
  }
}

/** The only three things a host may ask of the pause, plus what it can read. */
export interface RegionPauseHost {
  readonly advice: RegionPauseAdvice;
  readonly cancelPause: () => void;
  readonly open: boolean;
  readonly openPause: (advice?: Partial<RegionPauseAdvice>) => void;
  readonly settlePause: (settlement: LocalRegionPauseSettlement) => void;
}

export interface RegionPausePorts {
  /** Whether the pause is already open on the first render (a staged handoff). */
  readonly initiallyOpen?: boolean;
  /** Advice present on the first render, for that same staged handoff. */
  readonly initialAdvice?: Partial<RegionPauseAdvice>;
  readonly onCancelled?: () => void;
  /**
   * Advice every open of this pause inherits until the pause closes.
   *
   * AI Treatment's Agent Run handoff is the reason it exists: base retained
   * the handoff's reviewed goal in its own state, so a handoff whose document
   * was not eligible still carried that goal into a pause opened later from a
   * button, and only closing the surface cleared it. Retaining it here keeps
   * that behaviour a property of the pause rather than of each host.
   */
  readonly retainedAdvice?: Partial<RegionPauseAdvice>;
  readonly onOpened?: () => void;
  readonly onSettled?: (settlement: LocalRegionPauseSettlement) => void;
}

export function useRegionPause(ports: RegionPausePorts = {}): RegionPauseHost {
  const {
    initialAdvice,
    initiallyOpen,
    onCancelled,
    onOpened,
    onSettled,
    retainedAdvice,
  } = ports;
  const [open, setOpen] = useState(() => initiallyOpen === true);
  const [retained, setRetained] = useState<Partial<RegionPauseAdvice>>(
    () => ({ ...retainedAdvice }),
  );
  /*
   * The retention is seeded lazily, so a host that resolves its handoff after
   * mount — the Library read that decides eligibility is asynchronous — would
   * otherwise be ignored for the life of the pause. The signature is compared
   * by value because the port is an object literal rebuilt on every render;
   * the merge it performs is the same one the lazy initialiser performs, so a
   * late-arriving retention and a first-render one are indistinguishable at
   * the next open. An already-open pause is deliberately untouched: advice a
   * person is looking at never changes under them.
   */
  const retainedSignature = JSON.stringify(retainedAdvice ?? {});
  const retainedAdviceRef = useRef(retainedAdvice);
  retainedAdviceRef.current = retainedAdvice;
  const appliedRetentionRef = useRef(retainedSignature);
  useEffect(() => {
    if (appliedRetentionRef.current === retainedSignature) return;
    appliedRetentionRef.current = retainedSignature;
    setRetained({ ...retainedAdviceRef.current });
  }, [retainedSignature]);
  const [advice, setAdvice] = useState<RegionPauseAdvice>(() => ({
    ...EMPTY_REGION_PAUSE_ADVICE,
    ...retainedAdvice,
    ...initialAdvice,
  }));

  const openPause = useCallback(
    (next?: Partial<RegionPauseAdvice>) => {
      setAdvice({ ...EMPTY_REGION_PAUSE_ADVICE, ...retained, ...next });
      setOpen(true);
      onOpened?.();
    },
    [onOpened, retained],
  );

  // Both outcomes drop the advice AND the retention: a pause never leaves
  // stale provider coordinates or a stale reviewed goal behind for the next
  // one to inherit, exactly as the takeover's close did.
  const settlePause = useCallback(
    (settlement: LocalRegionPauseSettlement) => {
      setAdvice(EMPTY_REGION_PAUSE_ADVICE);
      setRetained({});
      setOpen(false);
      onSettled?.(settlement);
    },
    [onSettled],
  );

  const cancelPause = useCallback(() => {
    setAdvice(EMPTY_REGION_PAUSE_ADVICE);
    setRetained({});
    setOpen(false);
    onCancelled?.();
  }, [onCancelled]);

  return { advice, cancelPause, open, openPause, settlePause };
}
