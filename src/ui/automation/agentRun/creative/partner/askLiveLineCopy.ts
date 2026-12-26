import { durationText, runningClockText } from '@/lib/shell/timeFormat';

/** The four steps of an engine turn, in the order the dots show them. */
export type AskLivePhase = 'reading' | 'planning' | 'painting' | 'checking';
export const ASK_LIVE_PHASES: readonly AskLivePhase[] = Object.freeze(['reading', 'planning', 'painting', 'checking']);

/** Words for the one live line of an engine turn, its dots and the Stop that takes Send's place. */
export const ASK_LIVE_LINE_COPY = Object.freeze({
  doing: Object.freeze({ reading: 'Reading your photo', planning: 'Planning the edit', painting: 'Drafting the change', checking: 'Checking the draft' }),
  still: Object.freeze({ reading: 'Still reading', planning: 'Still planning', painting: 'Still drafting', checking: 'Still checking' }),
  step: Object.freeze({ reading: 'Reading', planning: 'Planning', painting: 'Drafting', checking: 'Checking' }),
  /** One direct picture, late. */
  stillPicture: 'Still making the picture',
  paused: 'Paused',
  finishing: 'Keeping at full size',
  longer: 'longer than usual',
  keepWorking: 'You can keep working on the photo; the result will wait for you.',
  standIn: 'Quick preview · the engine’s result will replace it',
  stepOf: (step: string, index: number, count: number) => `${step}, step ${String(index)} of ${String(count)}`,
  showSteps: 'Show steps',
  hideSteps: 'Hide steps',
  steps: 'Steps',
  stop: 'Stop',
  /** The Send seat's Stop is a glyph: its tooltip and accessible name say what it stops and that Esc does the same. */
  stopThisRequest: 'Stop this request (Esc)',
  stopEngineRequest: 'Stop the image engine’s request (Esc)',
  stopping: 'Stopping…',
});

const NBSP = ' ';

/** Elapsed time as `m:ss`: '0:07', '2:40', '12:05'. */
export function askLiveClock(elapsedMs: number): string {
  return runningClockText(elapsedMs);
}

/** The usual time rounded the way it is said: to five seconds under 50 s, else to whole minutes. Null when unknown. */
export function askLiveUsualRoundedMs(usualMs: number | null): number | null {
  if (usualMs === null || !Number.isFinite(usualMs) || usualMs <= 0) return null;
  const seconds = usualMs / 1000;
  return seconds < 50 ? Math.max(5, Math.round(seconds / 5) * 5) * 1000 : Math.max(1, Math.round(seconds / 60)) * 60_000;
}

/** 'about 40 s' or 'about 2 min', with no breaking space anywhere in it. */
function usualWords(roundedMs: number): string {
  return `about ${durationText(roundedMs)}`.replaceAll(' ', NBSP);
}

export type AskLiveLineStage = 'elapsed' | 'timing' | 'past' | 'twice';

export interface AskLiveLine {
  /** Which wording this is: no usual time known, within it, past it, or at twice it. */
  readonly stage: AskLiveLineStage;
  /** What the engine is doing. This part may truncate. */
  readonly words: string;
  /** The clock and the usual time. Every space in it is non-breaking, so it never wraps or loses its unit. */
  readonly time: string;
  /** `words · time`, for a title or a test. */
  readonly text: string;
  /** The one extra sentence at twice the usual time; null before that. */
  readonly keepWorking: string | null;
}

/**
 * The live line's words from the phase, the elapsed time and the usual time. "Past" is judged against the usual
 * time as it is said (rounded), not the raw figure: a line that read "of about 2 min" must not call 1:50 late.
 * `doing` replaces the phase's own words while the request is within its usual time ("Drafting the new background"), and
 * `still` its words after that. With `grace` the clock stands alone past the usual time until that many times as long.
 */
export function askLiveLine(input: Readonly<{ phase: AskLivePhase; elapsedMs: number; usualMs: number | null; doing?: string | null; still?: string | null; grace?: number }>): AskLiveLine {
  const clock = askLiveClock(input.elapsedMs);
  const usual = askLiveUsualRoundedMs(input.usualMs);
  const doing = input.doing?.trim() || ASK_LIVE_LINE_COPY.doing[input.phase];
  const line = (stage: AskLiveLineStage, words: string, time: string): AskLiveLine =>
    ({ stage, words, time, text: `${words} ·${NBSP}${time}`, keepWorking: stage === 'twice' ? ASK_LIVE_LINE_COPY.keepWorking : null });
  if (usual === null) return line('elapsed', doing, clock);
  const elapsed = Number.isFinite(input.elapsedMs) ? Math.max(0, input.elapsedMs) : 0;
  if (elapsed <= usual) return line('timing', doing, `${clock}${NBSP}of${NBSP}${usualWords(usual)}`);
  if (elapsed <= usual * (input.grace ?? 1)) return line('elapsed', doing, clock);
  const late = `${clock},${NBSP}${ASK_LIVE_LINE_COPY.longer.replaceAll(' ', NBSP)}`;
  return line(elapsed >= usual * 2 ? 'twice' : 'past', input.still ?? ASK_LIVE_LINE_COPY.still[input.phase], late);
}
