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
