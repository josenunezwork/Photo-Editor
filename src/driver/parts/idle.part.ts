/**
 * "Is the app done?" in one call: `pending()`, `idle()` and `models()`.
 *
 * Everything is read from state the app already keeps (the automation jobs store, the
 * project photo preparation and grid thumbnail counters, the toast stack, workspace draws
 * and the models' download progress). Nothing here schedules, delays or reorders app work.
 *
 * `idle()` resolves once nothing has been pending (no job, photo preparation, grid thumbnail
 * or workspace draw) for a continuous `quietMs`, measured from the call: so it always waits at
 * least `quietMs`, which covers a repaint scheduled for the next frame and the short handoffs
 * between counted sources (a lazy import, an observer tick, a deferred start). On timeout it
 * rejects with what is still pending, so a take never proceeds on a guess. Toasts are reported, not waited for: an error toast
 * stays until dismissed, and dismissing is `clearToasts()`'s job.
 */
import { pendingGridThumbnailCount } from '@/lib/library/projectGridThumbnails';
import { pendingProjectPhotoPrepCount } from '@/lib/library/projectPhotoPrepScheduler';
import { useAutomationJobsStore } from '@/state/automationJobsStore';

import type { DriverPart, GimpshopDriver, IdleReport, ModelId, ModelState, PendingSnapshot } from '@/driver/driverApi';
import { installDrawCounter, type DrawCounter } from './draws';
import { DRIVER_MODEL_IDS, isDriverModelId, readModels } from './models';

export const DEFAULT_QUIET_MS = 500;
export const DEFAULT_IDLE_TIMEOUT_MS = 30_000;
export const IDLE_POLL_MS = 25;
/** The toast stack's root; each child is one visible toast. */
export const TOAST_STACK_SELECTOR = '[data-canvas-toast-stack]';

export interface IdleSources {
  /** Automation jobs running or queued. */
  readonly jobs: () => number;
  readonly photoPrep: () => number;
  readonly thumbnails: () => number;
  readonly toasts: () => number;
  readonly draws: DrawCounter;
  readonly models: () => Readonly<Record<ModelId, ModelState>>;
  readonly now: () => number;
  readonly wait: (ms: number) => Promise<void>;
}

export type IdleApi = Pick<GimpshopDriver, 'pending' | 'idle' | 'models'>;

/** Model states that a listed model is waited out of. `unknown` is not waited on: it never changes by waiting. */
const MODEL_WAITS: ReadonlySet<ModelState> = new Set(['absent', 'downloading']);

/** What still keeps the app from idle, as short names with counts; empty when idle. */
export function pendingNames(snapshot: PendingSnapshot, recentDraws: number, o: { quietMs: number; now: number; models: readonly ModelId[] }): string[] {
  const names: string[] = [];
  if (snapshot.jobs > 0) names.push(`jobs ${snapshot.jobs.toString()}`);
  if (snapshot.photoPrep > 0) names.push(`photoPrep ${snapshot.photoPrep.toString()}`);
  if (snapshot.thumbnails > 0) names.push(`thumbnails ${snapshot.thumbnails.toString()}`);
  const { lastAt } = snapshot.draws;
  if (lastAt !== null && o.now - lastAt < o.quietMs) {
    names.push(`draws ${Math.max(1, recentDraws).toString()} in last ${o.quietMs.toString()} ms`);
  }
  for (const id of o.models) {
    const state = snapshot.models[id] ?? 'unknown';
    if (MODEL_WAITS.has(state) || state === 'failed') names.push(`model ${id} ${state}`);
  }
  return names;
}

/** A finite, non-negative option at or above `min`, else the default when absent; anything else is refused. */
function validMs(name: string, value: number | undefined, fallback: number, min: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min) {
    throw new Error(`Driver idle(): ${name} must be a finite number >= ${min.toString()}, got ${String(value)}.`);
  }
  return value;
}

export function createIdleApi(sources: IdleSources): IdleApi {
  const pending = (): PendingSnapshot => Object.freeze({
    jobs: sources.jobs(),
    photoPrep: sources.photoPrep(),
    thumbnails: sources.thumbnails(),
    // No app state says which lazily loaded surfaces are still on their way; reported as 0 (a followup).
    lazySurfaces: 0,
    draws: Object.freeze({ ...sources.draws.read() }),
    toasts: sources.toasts(),
    models: sources.models(),
  });

  const idle: GimpshopDriver['idle'] = async (o) => {
    const quietMs = validMs('quietMs', o?.quietMs, DEFAULT_QUIET_MS, 0);
    const timeoutMs = validMs('timeoutMs', o?.timeoutMs, DEFAULT_IDLE_TIMEOUT_MS, 1);
    const models = o?.models ?? [];
    const unknownModels = models.filter((id) => !isDriverModelId(id));
    if (unknownModels.length) {
      throw new Error(`Driver idle(): unknown model ${unknownModels.join(', ')}; known: ${DRIVER_MODEL_IDS.join(', ')}.`);
    }
    const start = sources.now();
    // The quiet window starts at the call, restarts at every poll that sees work pending and at
    // every workspace draw, so a gap shorter than quietMs never resolves.
    let quietSince = start;
    for (;;) {
      const now = sources.now();
      const snapshot = pending();
      const names = pendingNames(snapshot, sources.draws.recent(quietMs, now), { quietMs, now, models });
      const elapsedMs = Math.round(now - start);
      const lastDraw = snapshot.draws.lastAt;
      if (names.some((name) => !name.startsWith('draws '))) quietSince = now;
      else if (lastDraw !== null && lastDraw > quietSince) quietSince = lastDraw;
      if (!names.length && now - quietSince >= quietMs) return Object.freeze({ elapsedMs, snapshot }) satisfies IdleReport;
      // A listed model that failed will not become ready by waiting.
      if (names.some((name) => name.startsWith('model ') && name.endsWith(' failed'))) {
        throw new Error(`Driver idle(): ${names.join(', ')}.`);
      }
      if (elapsedMs >= timeoutMs) {
        const what = names.length ? names.join(', ') : `quiet for only ${Math.round(now - quietSince).toString()} of ${quietMs.toString()} ms`;
        throw new Error(`Driver idle() timed out after ${timeoutMs.toString()} ms: ${what}.`);
      }
      await sources.wait(IDLE_POLL_MS);
    }
  };

  return { pending, idle, models: sources.models };
}

function runningOrQueuedJobs(): number {
  let n = 0;
  for (const job of useAutomationJobsStore.getState().jobs) if (job.status === 'running' || job.status === 'queued') n += 1;
  return n;
}

const part: DriverPart = {
  name: 'idle',
  install: (ctx) => {
    const win = ctx.window;
    return createIdleApi({
      jobs: runningOrQueuedJobs,
      photoPrep: pendingProjectPhotoPrepCount,
      thumbnails: pendingGridThumbnailCount,
      toasts: () => ctx.document.querySelector(TOAST_STACK_SELECTOR)?.childElementCount ?? 0,
      draws: installDrawCounter(win as unknown as Parameters<typeof installDrawCounter>[0]),
      models: () => readModels(),
      now: () => win.performance.now(),
      wait: (ms) => new Promise<void>((resolve) => { win.setTimeout(resolve, ms); }),
    });
  },
};

export default part;
