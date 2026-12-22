/** How long a request runs before its working line shows how long it has taken. Fast answers never see a clock. */
export const ASK_WORKING_CLOCK_AFTER_MS = 5000;

/** The quiet elapsed time beside Ask's working line, as `m:ss` like the engine's live line: '0:06', '1:05'. */
export function askWorkingElapsed(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** The sentences of an on-device request's four steps, in order, word for word as `askStageCopy` says them (a test pins the two together). */
export const ASK_WORKING_STEPS: readonly string[] = Object.freeze(['Reading your request', 'Planning the edit', 'Drafting the change', 'Checking the draft']);
