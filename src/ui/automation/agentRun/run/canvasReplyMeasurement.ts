/*
 * SHAPE2 lane C (2026-09-16) — the canvas-reply measurement fence, moved out of
 * `AgentRunWorkspace.tsx` module scope under ADR 0068 §4.4. The comment below is
 * the parent's and still states why the conjunct is pinned in a pure function
 * rather than in a component-level case; `AgentRunWorkspace.tsx` re-exports it
 * under the same name, so `AgentRunWorkspace.instant.test.tsx` is unchanged.
 */

/**
 * CR8-evidence — the fence every canvas-reply measurement continuation asks
 * before it publishes, extracted so the conjunct below can be falsified.
 *
 * Three independent facts, and the third is the one this function exists for.
 * The mount and the monotonic generation between them cover almost everything:
 * an unmounted workspace, a withdrawn frame, a newer capture, a resolved
 * review. What they do NOT cover is a lease REPLACED by a different occupant
 * while a capture is in flight — the admission effect installs the new offer's
 * lease synchronously and does not touch the measurement generation, which is
 * only bumped when that offer's own frame is presented and measured. In that
 * window a reading captured for the previous owner would otherwise publish
 * against pixels belonging to the new one, and a reading beside the wrong
 * photograph is the single failure this whole feed exists to prevent.
 *
 * The orchestrator's audit found the conjunct surviving 116 workspace tests
 * for exactly that reason: the reachable paths all bump the generation too, so
 * a component-level case cannot discriminate. It is pinned here instead, where
 * removing `leaseOwnerToken === measuredOwnerToken` is a red test rather than
 * an equivalent mutant.
 */
export function canvasReplyMeasurementIsLiveV1(input: {
  /** The generation the capture recorded when it started. */
  readonly capturedGeneration: number;
  readonly currentGeneration: number;
  /** The live lease's owner, or `null` when no frame is installed. */
  readonly leaseOwnerToken: string | null;
  /** The owner the capture was taken for. */
  readonly measuredOwnerToken: string;
  readonly mounted: boolean;
}): boolean {
  return input.mounted
    && input.currentGeneration === input.capturedGeneration
    && input.leaseOwnerToken === input.measuredOwnerToken;
}
