/**
 * Shared duration formatting for Agent Run wall-clock spans.
 *
 * Lives under `runWorkspace/` on purpose: `vite.config.ts` routes
 * `/src/ui/automation/runWorkspace/` and `/src/ui/automation/agentRun/` into the
 * on-demand Agent Run chunk. A helper parked anywhere else would be pulled into
 * the precached entry weight instead.
 *
 * ## Deliberate divergence from the insights panel's `formatMs`
 * `AgentRunInsightsPanel.tsx` keeps its own `formatMs`, and that is **not** an
 * oversight. The two formatters answer different questions and disagree on real
 * inputs (1,050 ms → `1s` here, `1.1s` there):
 *
 * - `formatDurationMs` formats a whole run's elapsed time, which can reach
 *   minutes or hours, so it rounds to whole seconds and carries `m`/`h` tiers.
 * - `formatMs` formats provider latency, which lives in the 0.1–3 s band and
 *   never reaches a minute, so it keeps one decimal place and stops at seconds.
 *
 * Converging them would either drop a significant digit from every latency
 * reading or bolt hour tiers onto a number that cannot reach one. Both
 * behaviours are pinned by tests; change either only on purpose.
 */
export function formatDurationMs(ms: number): string {
  if (ms < 1_000) return `${ms} ms`;
  const totalSeconds = Math.round(ms / 1_000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60)
    return `${totalMinutes}m ${(totalSeconds % 60).toString().padStart(2, '0')}s`;
  const hours = Math.floor(totalMinutes / 60);
  return `${hours}h ${(totalMinutes % 60).toString().padStart(2, '0')}m`;
}
