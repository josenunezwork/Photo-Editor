import { useCallback, useState } from 'react';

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
  readonly onOpened?: () => void;
  readonly onSettled?: (settlement: LocalRegionPauseSettlement) => void;
}

export function useRegionPause(ports: RegionPausePorts = {}): RegionPauseHost {
  const { initialAdvice, initiallyOpen, onCancelled, onOpened, onSettled } =
    ports;
  const [open, setOpen] = useState(() => initiallyOpen === true);
  const [advice, setAdvice] = useState<RegionPauseAdvice>(() => ({
    ...EMPTY_REGION_PAUSE_ADVICE,
    ...initialAdvice,
  }));

  const openPause = useCallback(
    (next?: Partial<RegionPauseAdvice>) => {
      setAdvice({ ...EMPTY_REGION_PAUSE_ADVICE, ...next });
      setOpen(true);
      onOpened?.();
    },
    [onOpened],
  );

  // Both outcomes drop the advice: a pause never leaves stale provider
  // coordinates or a stale reviewed goal behind for the next one to inherit.
  const settlePause = useCallback(
    (settlement: LocalRegionPauseSettlement) => {
      setAdvice(EMPTY_REGION_PAUSE_ADVICE);
      setOpen(false);
      onSettled?.(settlement);
    },
    [onSettled],
  );

  const cancelPause = useCallback(() => {
    setAdvice(EMPTY_REGION_PAUSE_ADVICE);
    setOpen(false);
    onCancelled?.();
  }, [onCancelled]);

  return { advice, cancelPause, open, openPause, settlePause };
}
