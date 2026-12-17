/** How long a request runs before its working line shows how long it has taken. Fast answers never see a clock. */
export const ASK_WORKING_CLOCK_AFTER_MS = 5000;

/** The quiet elapsed time beside Ask's working line: '6 s' … '59 s', then '1 min 5 s'. */
export function askWorkingElapsed(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  if (whole < 60) return `${whole} s`;
  return `${Math.floor(whole / 60)} min ${whole % 60} s`;
}
