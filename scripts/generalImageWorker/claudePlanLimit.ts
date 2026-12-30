/** The sentences the CLI writes for a used-up plan; a server throttle ("not your usage limit") starts with none of them. */
export const LIMIT_SENTENCE = /^(?:you['\u2019]ve (?:hit|reached) your (?:[^.\n]{0,60} )?limit\b|you['\u2019]re out of (?:extra usage|usage credits)\b|your org(?:anization)? is out of usage\b|(?:claude (?:ai |code )?)?usage limit reached\b)/i;

/** Whether a run of the `claude` command that gave no answer ended because the plan has nothing left. The Mac app's shell reads no more than this of it. */
export function isPlanUsedUp(stdout: string): boolean {
  let isRefused = false;
  for (const line of stdout.split('\n')) {
    let event: { type?: unknown; api_error?: unknown; is_error?: unknown; result?: unknown; rate_limit_info?: { status?: unknown; isUsingOverage?: unknown } } | null;
    try { event = JSON.parse(line) as typeof event; } catch { continue; }
    if (event?.api_error === 'usage_limit_reached') return true;
    if (event?.type === 'rate_limit_event') isRefused ||= event.rate_limit_info?.status === 'rejected' && event.rate_limit_info.isUsingOverage !== true;
    if (event?.type === 'result' && event.is_error === true) return isRefused || (typeof event.result === 'string' && LIMIT_SENTENCE.test(event.result.trimStart()));
  }
  return isRefused;
}

const DAY_MS = 86_400_000, MOST_MS = 8 * DAY_MS, SENTENCE_TIME = /\bresets (?:at )?(\d{1,2})(?::(\d{2}))? ?([ap])m\b/iu;
/** When the plan starts again, by Claude's own word: the time in the records that refused, or the hour in its sentence ("resets 2:10pm"), which is the Mac's own. Null: it did not say. */
export function planBackAt(stdout: string, now: number): number | null {
  const refused = new Map<unknown, unknown>();
  let hour: RegExpExecArray | null = null;
  for (const line of stdout.split('\n')) {
    let event: { type?: unknown; result?: unknown; rate_limit_info?: { status?: unknown; resetsAt?: unknown; rateLimitType?: unknown } } | null;
    try { event = JSON.parse(line) as typeof event; } catch { continue; }
    if (event?.type === 'rate_limit_event') { const info = event.rate_limit_info; if (info?.status === 'rejected') refused.set(info.rateLimitType, info.resetsAt); else refused.delete(info?.rateLimitType); }
    if (event?.type === 'result' && typeof event.result === 'string' && LIMIT_SENTENCE.test(event.result.trimStart())) hour = SENTENCE_TIME.exec(event.result.slice(0, 200));
  }
  // It is back only when every window that refused is.
  const times = [...refused.values()].map((at) => (typeof at === 'number' ? at * 1000 : NaN)), last = times.length ? Math.max(...times) : NaN;
  if (last > now && last < now + MOST_MS) return last;
  if (!hour || Number(hour[1]) > 12 || Number(hour[2] ?? 0) > 59) return null;
  const at = new Date(now);
  at.setHours(Number(hour[1]) % 12 + (hour[3]!.toLowerCase() === 'p' ? 12 : 0), Number(hour[2] ?? 0), 0, 0);
  if (at.getTime() <= now) at.setDate(at.getDate() + 1);
  return at.getTime();
}
