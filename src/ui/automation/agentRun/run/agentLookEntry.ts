/**
 * CR6 — the bridge between the always-fetched Agent Run intake and the
 * `agent-look` first-use root (`.codex/cr6-marks-on-the-photo.md` §6).
 *
 * This module is the ONLY value edge into that root, and the edge is a dynamic
 * `import()`. Three consequences follow, and all three are the point:
 *
 *  1. App mount, document open/create/import/restore and a tab switch issue
 *     zero fetches, because nothing calls this.
 *  2. A human Look gesture schedules exactly one cancelable idle import.
 *  3. A rejected import becomes local "unavailable" copy in the intake, never
 *     the app error boundary — a first-use root can fail on a cold offline
 *     start, and a browser may cache that module-load failure.
 *
 * The 400 ms `requestIdleCallback` timeout is a scheduling CEILING, not a
 * latency promise: it bounds how long the browser may wait for idle before
 * running the import, and says nothing about how long the import itself takes.
 */

import type { AgentCheckpointDiffHotspotV1 } from '@/lib/automation/agent/agentCheckpointDiffHotspots';
import type { PixelProvenanceAgentStepBindingV1 } from '@/lib/pixelOps/pixelProvenance';
import type { TransientCanvasMarkV1 } from '@/ui/canvas/overlay/transientCanvasMarkPainters';

/** The shape of a layer this module reads; nothing here needs the whole model. */
interface LayerLike {
  readonly id: string;
  readonly effects: readonly Readonly<{ id: string }>[];
  readonly opacity: number;
  readonly blendMode: string;
  readonly hasMask: boolean;
  readonly maskEnabled: boolean;
}

export type AgentLookModuleV1 = typeof import('@/ui/automation/agentRun/look/AgentLookController');

/*
  ── The door's four strings ───────────────────────────────────────────────

  Every OTHER Look string lives in `look/agentLookCopy.ts`, behind the root
  (§3.12), and that module re-exports these four so a reader still finds the
  whole vocabulary in one place. They are defined HERE because the door has to
  render them before the root has been fetched, and a static import of the
  pinned copy module from the intake would make `agent-look` a dependency of
  the workspace chunk — fetched on open rather than on a gesture, which is the
  one property this whole bridge exists to keep.
*/
export const AGENT_LOOK_BUTTON_COPY = 'Look';
export const AGENT_LOOK_TOOLTIP_COPY = 'Check this photo locally for clipping, color cast, and low contrast';
export const AGENT_LOOK_NO_DOCUMENT_COPY = 'Open or create a document to check its look';
export const AGENT_LOOK_UNAVAILABLE_COPY = 'Look could not complete a current local measurement. The photo is unchanged.';

/** The scheduling ceiling before the browser must run the queued import. */
export const AGENT_LOOK_IDLE_TIMEOUT_MS = 400;

export interface AgentLookEntryHandleV1 {
  /** Idempotent. After it runs, `onResolved` can no longer be called. */
  readonly cancel: () => void;
}

export interface AgentLookEntrySchedulerV1 {
  /** Returns its own cancel. Defaults to requestIdleCallback with a timeout. */
  readonly schedule: (task: () => void) => () => void;
  readonly load: () => Promise<AgentLookModuleV1>;
}

type IdleWindow = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

/**
 * Idle when the browser offers it, a cancelable zero-delay task otherwise.
 * Safari has no `requestIdleCallback`, and a macrotask there is honest about
 * being a fallback rather than pretending to be idle time.
 */
export function defaultAgentLookSchedulerV1(): (task: () => void) => () => void {
  return (task: () => void) => {
    if (typeof window === 'undefined') {
      // No window at all (SSR, a bare test runner): run on a microtask so the
      // caller still gets its answer, and let cancellation win the race.
      let cancelled = false;
      void Promise.resolve().then(() => { if (!cancelled) task(); });
      return () => { cancelled = true; };
    }
    const idleWindow = window as IdleWindow;
    if (typeof idleWindow.requestIdleCallback === 'function') {
      const handle = idleWindow.requestIdleCallback(task, { timeout: AGENT_LOOK_IDLE_TIMEOUT_MS });
      return () => idleWindow.cancelIdleCallback?.(handle);
    }
    const timer = window.setTimeout(task, 0);
    return () => { window.clearTimeout(timer); };
  };
}

/**
 * Schedules one import of the Look root after a human gesture.
 *
 * `onResolved(null)` is the contained-failure answer: the caller renders the
 * local unavailable sentence and the photo is untouched. Cancelling before the
 * scheduled task runs never fetches anything at all.
 */
export function scheduleAgentLookImportV1(
  onResolved: (module: AgentLookModuleV1 | null) => void,
  scheduler?: Partial<AgentLookEntrySchedulerV1>,
): AgentLookEntryHandleV1 {
  let cancelled = false;
  const schedule = scheduler?.schedule ?? defaultAgentLookSchedulerV1();
  const load = scheduler?.load ?? (() => import('@/ui/automation/agentRun/look/AgentLookController'));
  const cancelSchedule = schedule(() => {
    if (cancelled) return;
    void load().then(
      (module) => { if (!cancelled) onResolved(module); },
      () => { if (!cancelled) onResolved(null); },
    );
  });
  return Object.freeze({
    cancel: () => {
      if (cancelled) return;
      cancelled = true;
      cancelSchedule();
    },
  });
}

/* ── CR6b Cut B: post-edit change marks ───────────────────────────────────── */

/*
  Cut B's copy and its marks mapper live in the BRIDGE, not behind the root,
  and for the same reason the door's four strings do. The hotspots are
  published by the keyless run loop in `AgentRunWorkspace` after a witnessed
  commit — a surface that exists whether or not anyone has ever pressed Look —
  so a static import from there into `look/agentLookCopy.ts` would make
  `agent-look` a dependency of the workspace chunk and fetch the whole Look
  feature on open. `look/agentLookCopy.ts` re-exports every name below, so a
  reader still finds the whole Look vocabulary in one module.
*/

/** A basis-point integer rendered as a percentage with one decimal place. */
export function agentLookPercentCopy(basisPoints: number): string {
  return `${(Math.max(0, Math.min(10_000, basisPoints)) / 100).toFixed(1)}%`;
}

export const AGENT_LOOK_HOTSPOT_REGION_NAME_COPY = 'Change hotspots';

/**
 * The delta clause for one hotspot. It always uses the largest honestly
 * measured movement and never calls a changed area a defect.
 */
export function agentLookHotspotDeltaCopy(hotspot: Readonly<{
  luminanceDeltaBp: number;
  redGreenDeltaBp: number | null;
  blueGreenDeltaBp: number | null;
  coverageBp: number;
}>): string {
  const signed = (label: string, value: number): string =>
    `${label} ${value >= 0 ? '+' : '−'}${agentLookPercentCopy(Math.abs(value))}`;
  const candidates: readonly (readonly [string, number])[] = [
    ['Luminance', hotspot.luminanceDeltaBp],
    ...(hotspot.redGreenDeltaBp === null ? [] : [['Red/green', hotspot.redGreenDeltaBp] as const]),
    ...(hotspot.blueGreenDeltaBp === null ? [] : [['Blue/green', hotspot.blueGreenDeltaBp] as const]),
  ];
  let best: readonly [string, number] | null = null;
  for (const candidate of candidates) {
    if (!best || Math.abs(candidate[1]) > Math.abs(best[1])) best = candidate;
  }
  // Nothing moved enough to name honestly, so say what IS known: how much of
  // the frame changed. A hotspot never becomes a claim it cannot support.
  if (!best || best[1] === 0) return `Changed pixels ${agentLookPercentCopy(hotspot.coverageBp)}`;
  return signed(best[0], best[1]);
}

export function agentLookHotspotPinLabel(rank: number, count: number, delta: string): string {
  return `Change hotspot ${String(rank)} of ${String(count)}. ${delta}. Activate to inspect what contributed.`;
}

export function agentLookProvenanceMarkerLabel(stepOrdinal: number, generation: number): string {
  return `Agent step ${String(stepOrdinal)} · checkpoint ${String(generation)}`;
}

/**
 * Projects the bounded hotspots onto the agent-agnostic marks layer.
 *
 * The marks layer knows nothing about agents, so everything it receives is a
 * neutral rectangle, anchor, ordinal and accessible name. A hotspot carries
 * `executionAuthority: 'none'` and nothing here can change that: the mapper
 * produces presentation, and the host's own de-collision rule then guarantees
 * each pin keeps a reachable 44 px target.
 */
export function agentLookHotspotMarksV1(
  hotspots: readonly AgentCheckpointDiffHotspotV1[],
): readonly TransientCanvasMarkV1[] {
  return Object.freeze(hotspots.map((hotspot) => Object.freeze({
    anchor: hotspot.anchor,
    id: `agent-look-hotspot-${String(hotspot.rank)}`,
    label: agentLookHotspotPinLabel(hotspot.rank, hotspots.length, agentLookHotspotDeltaCopy(hotspot)),
    ordinal: hotspot.rank,
    rect: hotspot.documentBounds,
  })));
}

/**
 * Derives what one witnessed commit actually did, from the exact before and
 * after documents — never from the proposal's arguments.
 *
 * A proposal says what was asked for. The pair of documents says what landed,
 * and the marker must name the latter or say nothing: an argument that was
 * clamped, refused, or rebound would otherwise be reported as the truth.
 * Returns null when the change is not one this sidecar can name exactly,
 * which is a normal outcome and simply omits the marker.
 */
export function agentLookProvenanceTargetV1(
  before: Readonly<{ layers: readonly LayerLike[] }>,
  after: Readonly<{ layers: readonly LayerLike[] }>,
): PixelProvenanceAgentStepBindingV1['target'] | null {
  const beforeById = new Map(before.layers.map((layer) => [layer.id, layer]));
  for (const layer of after.layers) {
    const previous = beforeById.get(layer.id);
    if (!previous) continue;
    const known = new Set(previous.effects.map((effect) => effect.id));
    const added = layer.effects.filter((effect) => !known.has(effect.id));
    // Exactly one new node, or the target is ambiguous and stays unnamed.
    if (added.length === 1) return Object.freeze({ kind: 'effect' as const, layerId: layer.id, nodeId: added[0]!.id });
    if (added.length > 1) return null;
    if (previous.opacity !== layer.opacity) return Object.freeze({ kind: 'layer-stage' as const, layerId: layer.id, stage: 'opacity' as const });
    if (previous.blendMode !== layer.blendMode) return Object.freeze({ kind: 'layer-stage' as const, layerId: layer.id, stage: 'blend' as const });
    if (previous.hasMask !== layer.hasMask || previous.maskEnabled !== layer.maskEnabled) {
      return Object.freeze({ kind: 'layer-stage' as const, layerId: layer.id, stage: 'mask' as const });
    }
  }
  return null;
}
