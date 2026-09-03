import {
  AGENT_RUN_TERMINAL_TONE_LABELS,
  agentRunTerminalTone,
  type AgentRunTerminalToneV1 as TerminalStatusTone,
} from '@/lib/automation/agent/run/agentRunInsights';

export type { TerminalStatusTone };
export { agentRunTerminalTone as terminalStatusTone };

export const TONE_HEADINGS: Readonly<Record<TerminalStatusTone, string>> =
  AGENT_RUN_TERMINAL_TONE_LABELS;

/** Row classes remain UI-only; status classification stays in the agent core. */
export const TONE_ROW_CLASSES: Readonly<Record<TerminalStatusTone, string>> =
  Object.freeze({
    completed: 'border-border bg-panel text-secondary',
    stopped: 'border-warn-border bg-warn-surface text-primary',
    // `border-danger/60 bg-danger/10` emitted NO CSS: Tailwind 3 cannot apply
    // an opacity modifier to a bare var(--token) colour, so a failed run's row
    // rendered as ordinary chrome with no attention signal at all. (The
    // `stopped` row above did render — literal palette colours DO take
    // modifiers — but at one fixed value for both themes, so its
    // `text-yellow-100` measured 1.03:1 on the light panel. IMP31 moved it to
    // the theme-aware `--warn` family.)
    // Danger rides the border, where WCAG's 3:1 non-text threshold applies and
    // --danger passes on every surface; the text stays on a 4.5:1-compliant
    // token rather than --danger, which fails as text at 4.00/3.59/3.28.
    attention: 'border-danger bg-panel text-primary',
    update: 'border-border bg-panel text-secondary',
  });

/**
 * The same tone rendered as a single chart colour, resolved through
 * `currentColor` by inline SVG fills.
 *
 * IMP30 R0-P4 moved this out of `AgentRunInsightsPanel.tsx`, where it was a
 * private second map over the same enum. It stays a *separate* map rather than
 * folding into {@link TONE_ROW_CLASSES}: a row needs a border/background/text
 * triple and may render two tones as the same neutral chrome, while a chart
 * series needs exactly one colour token and must keep every tone visually
 * distinct. Adding a tone to the enum now fails to compile in one file.
 */
export const TONE_CHART_TEXT_CLASSES: Readonly<
  Record<TerminalStatusTone, string>
> = Object.freeze({
  completed: 'text-accent',
  stopped: 'text-warn',
  attention: 'text-danger',
  update: 'text-muted',
});
