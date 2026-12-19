import { useEffect, useLayoutEffect, useReducer, useRef } from 'react';

export const DEFAULT_LIVE_ANNOUNCEMENT_INTERVAL_MS = 5_000;
const PROGRESS_MILESTONES = [0.25, 0.5, 0.75] as const;

export interface ThrottledLiveAnnouncementOptions {
  /** Logical phase key (e.g. 'running', 'stopping', 'completed', 'failed'). Any change emits immediately. */
  readonly phase: string;
  /** Candidate announcement text for the current state. */
  readonly text: string;
  /** Fractional progress in [0, 1] used to detect 25% / 50% / 75% milestones, or null/undefined when indeterminate. */
  readonly progress?: number | null;
  /** Minimum elapsed ms between mid-phase non-milestone announcements. Defaults to 5000. */
  readonly minIntervalMs?: number;
  /** Whether updates inside the same phase are throttled; set false for quiet or terminal phases. Defaults to true. */
  readonly throttle?: boolean;
}

export interface ThrottledLiveAnnouncementState {
  readonly phase: string;
  readonly announced: string;
  readonly lastMilestone: number;
  readonly lastProgress: number | null;
  readonly lastEmittedAt: number;
}

/** Counts how many of the 25% / 50% / 75% milestones `progress` has reached (0..3). */
export function progressMilestoneBucket(progress: number | null | undefined): number {
  if (progress == null || !Number.isFinite(progress)) return 0;
  let bucket = 0;
  for (const threshold of PROGRESS_MILESTONES) {
    if (progress >= threshold) bucket += 1;
  }
  return bucket;
}

function normalizedProgress(progress: number | null | undefined): number | null {
  return progress != null && Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : null;
}

export function createThrottledLiveAnnouncementState(
  options: ThrottledLiveAnnouncementOptions,
  now: number,
): ThrottledLiveAnnouncementState {
  const progress = normalizedProgress(options.progress);
  return {
    phase: options.phase,
    announced: options.text,
    lastMilestone: progressMilestoneBucket(progress),
    lastProgress: progress,
    lastEmittedAt: now,
  };
}

/**
 * Pure transition for throttled screen-reader announcements:
 * - Phase changes, clearing to empty, first non-empty text in a phase, and unthrottled phases emit immediately.
 * - While staying in a throttled phase, emits only when crossing a 25%/50%/75% milestone, when progress resets
 *   backwards for a new run, or once `minIntervalMs` has elapsed since the previous announcement.
 */
export function stepThrottledLiveAnnouncement(
  previous: ThrottledLiveAnnouncementState,
  options: ThrottledLiveAnnouncementOptions,
  now: number,
): ThrottledLiveAnnouncementState {
  const { phase, text, minIntervalMs = DEFAULT_LIVE_ANNOUNCEMENT_INTERVAL_MS, throttle = true } = options;
  const progress = normalizedProgress(options.progress);
  const milestone = progressMilestoneBucket(progress);

  if (phase !== previous.phase) {
    return { phase, announced: text, lastMilestone: milestone, lastProgress: progress, lastEmittedAt: now };
  }
  if (text === previous.announced) {
    return previous;
  }
  if (text === '' || previous.announced === '' || !throttle) {
    return { phase, announced: text, lastMilestone: milestone, lastProgress: progress, lastEmittedAt: now };
  }
  // A sharp drop in progress inside the same phase means a fresh run started without passing through idle.
  const restarted = progress !== null && previous.lastProgress !== null && progress + 0.1 < previous.lastProgress;
  const crossedMilestone = milestone > previous.lastMilestone;
  const intervalElapsed = now - previous.lastEmittedAt >= minIntervalMs;
  if (restarted || crossedMilestone || intervalElapsed) {
    return {
      phase,
      announced: text,
      lastMilestone: restarted ? milestone : Math.max(previous.lastMilestone, milestone),
      lastProgress: progress,
      lastEmittedAt: now,
    };
  }
  return previous;
}

/**
 * Throttles live-region text during high-frequency progress phases so screen readers announce start,
 * 25%/50%/75% milestones (or every `minIntervalMs`), and every phase transition immediately without backlog.
 */
export function useThrottledLiveAnnouncement(options: ThrottledLiveAnnouncementOptions): string {
  const committed = useRef<ThrottledLiveAnnouncementState | null>(null);
  const [, flush] = useReducer((count: number) => count + 1, 0);
  const now = Date.now();
  const next = committed.current === null
    ? createThrottledLiveAnnouncementState(options, now)
    : stepThrottledLiveAnnouncement(committed.current, options, now);

  // Commit the accepted snapshot only after React commits this render, keeping StrictMode and useSyncExternalStore safe.
  useLayoutEffect(() => {
    committed.current = next;
  });

  // A held-back change must still be spoken when the run goes quiet: re-render once the interval has passed.
  const held = next.announced !== options.text;
  const wait = Math.max(0, (options.minIntervalMs ?? DEFAULT_LIVE_ANNOUNCEMENT_INTERVAL_MS) - (now - next.lastEmittedAt));
  useEffect(() => {
    if (!held) return undefined;
    const timer = setTimeout(flush, wait + 1);
    return () => clearTimeout(timer);
  }, [held, wait, options.text, next.lastEmittedAt]);

  return next.announced;
}
