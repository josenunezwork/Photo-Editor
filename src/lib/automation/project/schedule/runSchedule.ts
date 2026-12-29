// A scheduled run: a person picks a project, a saved Look (Method) and a local time, and the app starts that
// run at the time while it is open. There is no system scheduler: one timer, re-armed on every wake, checks the
// wall clock. The app shell starts it on every screen (`ScheduledRunsSeat`). Only a person's click in the schedule dialog creates a schedule (docs/adr/0268 pattern, held by a
// test): nothing in automation, Ask or MCP imports this module.
//
// This module knows nothing about React, the library or the Method code: the caller passes the run entry, the
// awake hold, the clock and the timers in as `RunSchedulerDeps`, so tests drive it with fakes.
//
// Safety: a run is written as `starting` BEFORE it starts, so a crash between the two writes can never start it
// twice (the next launch shows it as interrupted). A run that is late by more than the grace time (the app was
// closed, or the Mac slept through it) starts only if the person ticked "run when the app next opens"; otherwise
// it is shown as missed. However many times one look was missed in one project, it catches up once. Scheduling approves nothing: the run uses the same device-only policy as a watched folder.

import { listJsonKeepingUnreadable, storeText, unreadableRowTexts } from '@/lib/platform/storedList';

export const RUN_SCHEDULE_STORAGE_KEY = 'gimpshop.runSchedule.v1';
/** A run this late (or less) still starts on time; later is "missed" unless the person asked to catch up. */
export const RUN_SCHEDULE_GRACE_MS = 5 * 60_000;
/** The timer never sleeps longer than this, so a clock change or a wake is noticed within a minute. */
export const RUN_SCHEDULE_MAX_TICK_MS = 60_000;
/** Most schedules kept; the oldest finished ones go first. */
export const RUN_SCHEDULE_MAX_ENTRIES = 50;

export type ScheduledRunState = 'waiting' | 'starting' | 'started' | 'missed' | 'not-started' | 'interrupted';
/** The states a person is told about when they are away: a run started, did not start, or was missed. */
export type ScheduledRunOutcome = Extract<ScheduledRunState, 'started' | 'not-started' | 'missed'>;

export interface ScheduledRun {
  /** The idempotent run key: one entry starts at most one run, ever. */
  readonly id: string;
  readonly projectId: string;
  readonly methodId: string;
  /** The wall-clock instant to start, as epoch milliseconds. */
  readonly at: number;
  /** The person ticked "run when the app next opens". */
  readonly runIfMissed: boolean;
  readonly state: ScheduledRunState;
}

export interface ScheduleInput {
  readonly projectId: string;
  readonly methodId: string;
  readonly at: number;
  readonly runIfMissed: boolean;
}

export interface ScheduleStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The furthest instant a Date holds. A later number has no date to show or to start at. */
const MAX_TIME_MS = 8.64e15;
const isInstant = (at: unknown): at is number => typeof at === 'number' && Math.abs(at) <= MAX_TIME_MS;

const STATES: readonly ScheduledRunState[] = ['waiting', 'starting', 'started', 'missed', 'not-started', 'interrupted'];

function parseEntry(value: unknown): ScheduledRun | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, projectId, methodId, at, runIfMissed, state } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !id || typeof projectId !== 'string' || !projectId || typeof methodId !== 'string' || !methodId) return null;
  if (!isInstant(at) || typeof runIfMissed !== 'boolean') return null;
  if (!STATES.includes(state as ScheduledRunState)) return null;
  return { id, projectId, methodId, at, runIfMissed, state: state as ScheduledRunState };
}

/** Every saved schedule; an unreadable or damaged record reads as none (a damaged entry is skipped, and every save keeps it). */
export function readRunSchedule(storage: ScheduleStorage | null): readonly ScheduledRun[] {
  try {
    const raw = storage?.getItem(RUN_SCHEDULE_STORAGE_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    return list.map(parseEntry).filter((entry): entry is ScheduledRun => entry !== null);
  } catch {
    return [];
  }
}

/** How many damaged entries may belong to this project: its own, and any that no longer say whose they are. None of them starts. */
export function unreadableScheduledRuns(raw: string | null, projectId: string): number {
  return unreadableRowTexts(raw, row => {
    const owner = typeof row === 'object' && row !== null ? (row as { projectId?: unknown }).projectId : undefined;
    return parseEntry(row) !== null || (typeof owner === 'string' && owner !== '' && owner !== projectId);
  }).length;
}

function writeRunSchedule(storage: ScheduleStorage | null, list: readonly ScheduledRun[]): boolean {
  try {
    if (!storage) return false;
    const finished = (entry: ScheduledRun) => entry.state !== 'waiting' && entry.state !== 'starting';
    let kept = list;
    while (kept.length > RUN_SCHEDULE_MAX_ENTRIES) {
      const oldest = kept.findIndex(finished);
      if (oldest < 0) break;
      kept = kept.filter((_, index) => index !== oldest);
    }
    return storeText(RUN_SCHEDULE_STORAGE_KEY, listJsonKeepingUnreadable(kept, storage.getItem(RUN_SCHEDULE_STORAGE_KEY), parseEntry), true, storage);
  } catch {
    return false; // Storage full or blocked: the schedule is not kept, and the caller says so.
  }
}

/** Why a run did not start. Each needs its own sentence in the system notice. Never stored: the entry keeps only its state. */
export const SCHEDULED_RUN_NOT_STARTED_CAUSES = [
  'not-turned-on', // the person's tick is off
  'setting-unreadable', // the tick could not be read
  'nothing-new',
  'project-deleted', // in Recently deleted, or gone
  'project-unreadable', // its saved looks, or which photos have the look, could not be read
  'look-missing',
  'look-outdated', // made with an earlier version of the editor
  'model-not-on-device',
  'busy', // a run for that project is already reading photos
  'failed', // anything else
] as const;
export type ScheduledRunNotStartedCause = (typeof SCHEDULED_RUN_NOT_STARTED_CAUSES)[number];

/**
 * What a run start gave. `cancelled`: the person withdrew it before it was submitted; the entry goes, as with Cancel
 * Run, and no outcome is reported.
 */
export type ScheduledRunStartResult = 'started' | 'cancelled' | ScheduledRunNotStartedCause;

export interface RunSchedulerDeps {
  readonly storage: ScheduleStorage | null;
  /** The wall clock, read afresh at every wake. */
  now(): number;
  setTimer(callback: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /**
   * Runs `work` only while no other tab is inside it, and skips it otherwise. A run is claimed and started in there, so
   * two tabs never start one entry, and neither calls the other's `starting` entry interrupted. Omitted: one tab only.
   */
  exclusive?(work: () => Promise<void>): Promise<void>;
  /** The existing run entry for the project and Look. Called at most once per schedule entry. */
  start(entry: ScheduledRun): Promise<ScheduledRunStartResult>;
  /** Takes an awake hold; the returned function gives it back and is safe to call twice. Null: no desktop shell. */
  hold(): Promise<(() => void) | null>;
  /** Tells the scheduler about wake-like events (window focus, page visible); returns an unsubscribe. */
  onWake?(listener: () => void): () => void;
  /** Called after the stored schedule changed, for screens that show it. */
  onChange?(): void;
  /**
   * Called once per entry after the scheduler itself stored `started`, `not-started` or `missed` for it; never for
   * `waiting`, `starting` or `interrupted`, and never again for the same entry id from this scheduler. `cause` comes
   * with `not-started` only. A missed run that a later catch-up run covers is not told either.
   */
  onOutcome?(entry: ScheduledRun, state: ScheduledRunOutcome, cause?: ScheduledRunNotStartedCause): void;
  newId?(): string;
}

export interface RunScheduler {
  /** Looks at the clock now: starts what is due, marks what was missed, re-arms the timer. */
  wake(): Promise<void>;
  /** A person's click: saves a schedule. Null when storage could not keep it or the time is not a time. */
  schedule(input: ScheduleInput): ScheduledRun | null;
  cancel(id: string): void;
  list(): readonly ScheduledRun[];
  /** Stops the timer and the wake listener. A run already starting is not interrupted. */
  stop(): void;
}

let counter = 0;
const defaultId = (): string => `sr-${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function createRunScheduler(deps: RunSchedulerDeps): RunScheduler {
  const newId = deps.newId ?? defaultId;
  let timer = null as unknown;
  let stopped = false;
  let evaluating = null as Promise<void> | null;
  let again = false;
  const inFlight = new Set<string>();
  const reported = new Set<string>();
  const unsubscribe = deps.onWake?.(() => { void wake(); });

  const save = (list: readonly ScheduledRun[]): boolean => {
    const ok = writeRunSchedule(deps.storage, list);
    deps.onChange?.();
    return ok;
  };
  const patch = (id: string, state: ScheduledRunState): void => {
    save(readRunSchedule(deps.storage).map(entry => (entry.id === id ? { ...entry, state } : entry)));
  };

  const report = (entry: ScheduledRun, state: ScheduledRunOutcome, cause?: ScheduledRunNotStartedCause): void => {
    if (!deps.onOutcome || reported.has(entry.id)) return;
    reported.add(entry.id);
    try { deps.onOutcome({ ...entry, state }, state, cause); } catch { /* A notice that fails never stops the scheduler. */ }
  };

  const arm = (): void => {
    if (timer !== null) { deps.clearTimer(timer); timer = null; }
    if (stopped) return;
    const waiting = readRunSchedule(deps.storage).filter(entry => entry.state === 'waiting');
    if (!waiting.length) return;
    const next = Math.min(...waiting.map(entry => entry.at));
    const ms = Math.max(1000, Math.min(next - deps.now(), RUN_SCHEDULE_MAX_TICK_MS));
    timer = deps.setTimer(() => { timer = null; void wake(); }, ms);
  };

  /**
   * Marks a stored `waiting` entry `starting`; false when it is gone (cancelled), no longer waiting, or the mark could
   * not be stored: a run started without its mark would start again at every later look at the clock.
   */
  const claim = (id: string): boolean => {
    const list = readRunSchedule(deps.storage);
    if (!list.some(entry => entry.id === id && entry.state === 'waiting')) return false;
    return save(list.map(entry => (entry.id === id ? { ...entry, state: 'starting' as const } : entry)));
  };

  const runOne = async (entry: ScheduledRun): Promise<void> => {
    // Re-read, not the loop's snapshot: a schedule cancelled while an earlier run was starting is never started.
    // Written first: a crash after this line leaves `starting`, never `waiting`, so the run is never started twice.
    if (!claim(entry.id)) return;
    let release = null as (() => void) | null;
    try { release = await deps.hold(); } catch { /* No hold: the run still starts. */ }
    let result: ScheduledRunStartResult = 'failed';
    try {
      result = await deps.start(entry);
    } catch {
      result = 'failed';
    } finally {
      try { release?.(); } catch { /* A hold the shell already dropped has nothing left to release. */ }
    }
    if (result === 'cancelled') { save(readRunSchedule(deps.storage).filter(stored => stored.id !== entry.id)); return; }
    const outcome = result === 'started' ? 'started' : 'not-started';
    patch(entry.id, outcome);
    report(entry, outcome, result === 'started' ? undefined : result);
  };

  const evaluate = async (): Promise<void> => {
    // A run left `starting` by a closed app is shown, never repeated.
    const stored = readRunSchedule(deps.storage);
    if (stored.some(entry => entry.state === 'starting' && !inFlight.has(entry.id))) {
      save(stored.map(entry => (entry.state === 'starting' && !inFlight.has(entry.id) ? { ...entry, state: 'interrupted' as const } : entry)));
    }
    // The app was closed through several runs of one look: the newest covers the photos of them all.
    const catchingUp = readRunSchedule(deps.storage).filter(entry => entry.state === 'waiting' && entry.runIfMissed
      && deps.now() - entry.at > RUN_SCHEDULE_GRACE_MS && !inFlight.has(entry.id));
    const covered = new Set(catchingUp.filter((entry, index) => catchingUp.some((other, otherIndex) =>
      other.projectId === entry.projectId && other.methodId === entry.methodId
      && (other.at > entry.at || (other.at === entry.at && otherIndex > index)))).map(entry => entry.id));
    if (covered.size) {
      save(readRunSchedule(deps.storage).map(entry => (covered.has(entry.id) && entry.state === 'waiting' ? { ...entry, state: 'missed' as const } : entry)));
    }
    for (const entry of readRunSchedule(deps.storage)) {
      if (stopped) break;
      if (entry.state !== 'waiting' || entry.at > deps.now() || inFlight.has(entry.id)) continue;
      if (deps.now() - entry.at > RUN_SCHEDULE_GRACE_MS && !entry.runIfMissed) {
        // Re-read: only the scheduler that turns a still-waiting entry into `missed` tells the person.
        if (readRunSchedule(deps.storage).some(stored => stored.id === entry.id && stored.state === 'waiting')) {
          patch(entry.id, 'missed');
          report(entry, 'missed');
        }
        continue;
      }
      inFlight.add(entry.id);
      try { await runOne(entry); } finally { inFlight.delete(entry.id); }
    }
  };
  async function wake(): Promise<void> {
    if (stopped) return;
    if (evaluating) { again = true; return evaluating; }
    evaluating = (async () => {
      try {
        do { again = false; await (deps.exclusive ? deps.exclusive(evaluate) : evaluate()); } while (again && !stopped);
      } finally {
        evaluating = null;
        arm();
      }
    })();
    return evaluating;
  }

  return {
    wake,
    schedule(input) {
      if (!isInstant(input.at) || !input.projectId || !input.methodId) return null;
      const entry: ScheduledRun = { id: newId(), projectId: input.projectId, methodId: input.methodId, at: input.at, runIfMissed: input.runIfMissed, state: 'waiting' };
      if (!save([...readRunSchedule(deps.storage), entry])) return null;
      arm();
      return entry;
    },
    cancel(id) {
      const list = readRunSchedule(deps.storage);
      const target = list.find(entry => entry.id === id);
      if (!target || target.state === 'starting') return;
      save(list.filter(entry => entry.id !== id));
      arm();
    },
    list: () => readRunSchedule(deps.storage),
    stop() {
      stopped = true;
      if (timer !== null) { deps.clearTimer(timer); timer = null; }
      unsubscribe?.();
    },
  };
}

// ── The app's one scheduler ──────────────────────────────────────────────────────────────────
// Kept outside React so it keeps its timer whichever screen is shown.

let shared = null as RunScheduler | null;
const listeners = new Set<() => void>();

export function subscribeRunSchedule(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The app's scheduler, made on first use; `deps` for a later call are ignored. Starts by looking at the clock. */
export function ensureRunScheduler(deps: Omit<RunSchedulerDeps, 'onChange'>): RunScheduler {
  if (!shared) {
    shared = createRunScheduler({ ...deps, onChange: () => { for (const listener of listeners) listener(); } });
    void shared.wake();
  }
  return shared;
}

/** Test seam: forgets the app's scheduler. */
export function resetRunSchedulerForTests(): void {
  shared?.stop();
  shared = null;
}

/** The local-time instant for a `<input type="datetime-local">` value like `2026-12-12T02:30`; null if it is not one. */
export function parseLocalDateTime(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/u.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
  const date = new Date(year, month - 1, day, hour, minute);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date.getTime();
}
