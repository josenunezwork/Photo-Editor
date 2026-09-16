/**
 * The one-line warning summary a project import or export toasts.
 *
 * The toast leads with the most consequential warning's own sentence and keeps
 * the count as the tail. A pure count ('2 fidelity warnings · 1 compatibility
 * warning') tells the user what the warnings were counted as and never what any
 * of them said. The full list is retained verbatim in Recent notifications,
 * which is where a user goes to re-read it.
 *
 * Which warning leads, and how it is phrased, is per format:
 * `photoshopWarningSummary` and `openRasterWarningSummary` rank severity and
 * name layers by rules that genuinely differ. Only the budget is shared.
 */

const WARNING_SUMMARY_MAX_LENGTH = 160;

/** Truncates `lead` so that it plus the `+N more` tail fits the budget. */
export function warningSummaryLine(lead: string, remaining: number): string {
  const tail = remaining > 0 ? ` · +${remaining.toString()} more` : '';
  const room = WARNING_SUMMARY_MAX_LENGTH - tail.length;
  const head = lead.length > room ? `${lead.slice(0, Math.max(1, room - 1)).trimEnd()}…` : lead;

  return head + tail;
}
