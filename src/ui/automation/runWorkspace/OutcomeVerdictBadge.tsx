import { CheckCircle2, CircleAlert, CircleHelp } from 'lucide-react';

import type {
  AgentOutcomeEvaluationV1,
  AgentOutcomeExpectationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import {
  agentBpAsPercent,
  humanizeAgentOutcomeMetric,
} from '@/ui/automation/agentRun/agentProposalHumanization';
import {
  AGENT_OUTCOME_ADVISORY_COPY,
  AGENT_OUTCOME_FAIL_LABEL_COPY,
} from './copy';

/**
 * Compact closed-copy rendering of one parsed outcome assertion.
 *
 * Photographers reason in percent, so the expectation reads as percent with
 * at most one decimal (100 bp = 1%). Presentation only: the assertion itself,
 * the receipts, the journal, and every `data-*` attribute keep basis points —
 * the measurement IS bp-resolution and the audit trail must stay exact.
 *
 * IMP35 (slate 3.4, three-voice grammar): the old wording — "expected …" —
 * borrowed system-voice authority for a planner-authored prediction. Every
 * surface this line feeds now attributes the claim in words: the prediction
 * is the agent's; the measurement against it is made on this device.
 */

/** The bare metric-and-range clause, voice-free; callers supply the voice. */
function predictedRangeClause(
  assertion: AgentOutcomeExpectationV1['assertions'][number],
): string {
  const metric = humanizeAgentOutcomeMetric(assertion.metric);
  const lo = agentBpAsPercent(assertion.rangeBp[0]);
  const hi = agentBpAsPercent(assertion.rangeBp[1]);
  if (assertion.comparator === 'increase') return `${metric} +${lo} to +${hi}`;
  if (assertion.comparator === 'decrease') return `${metric} −${lo} to −${hi}`;
  if (assertion.comparator === 'within')
    return `${metric} between ${lo} and ${hi}`;
  return `${metric} staying within ${hi}`;
}

/** One assertion, spoken in the agent's voice, never the system's. */
export function expectationAssertionLine(
  assertion: AgentOutcomeExpectationV1['assertions'][number],
): string {
  return `Agent predicts ${predictedRangeClause(assertion)}`;
}

/**
 * All assertions as one voice-free clause list; the workspace prefixes it
 * with the attributed label ("Agent predicts: …") exactly once.
 */
export function expectationSummaryLine(
  expectation: AgentOutcomeExpectationV1,
): string {
  return expectation.assertions.map(predictedRangeClause).join('; ');
}

/**
 * IMP30 lane D — state colour is semantic and never the only carrier. Each
 * verdict maps to exactly one treatment from the agent-state table: a pass is
 * a neutral panel, a fail carries the destructive left border, and an
 * unverifiable check is a plain muted panel. All three also carry their own
 * icon and their own words, so the verdict survives a reader who cannot
 * separate the hues.
 *
 * Hue lives on the icon rather than the label on purpose. `--danger` measures
 * 3.39:1 as text on the dark panel (tokens.css says so explicitly), which is
 * why the codebase's own rule is that danger cards render prose in
 * `--text-primary`. A 4×4 glyph only needs the 3:1 non-text floor, which both
 * hues clear in both themes, so the colour rides there and the words stay
 * legible. The pre-IMP30 badge set its label in `emerald-200` on an
 * `emerald-400/10` wash: unreadable under the light theme.
 *
 * The literal `emerald-600` this used to hold was the workaround for there
 * being no success token. IMP31 added one — `--success` is theme-aware and
 * floored at 4.5:1 on every surface of both themes, so it is strictly safer
 * here than the single fixed emerald was, and it is now the shared value.
 */
const VERDICT_PRESENTATION: Readonly<
  Record<
    AgentOutcomeEvaluationV1['verdict'],
    Readonly<{
      Icon: typeof CheckCircle2;
      frame: string;
      label: string;
      icon: string;
    }>
  >
> = {
  pass: {
    Icon: CheckCircle2,
    frame: 'border-border bg-panel',
    label: 'text-primary',
    icon: 'text-success',
  },
  fail: {
    Icon: CircleAlert,
    frame: 'border-border border-l-2 border-l-danger bg-panel',
    label: 'text-primary',
    icon: 'text-danger',
  },
  unverifiable: {
    Icon: CircleHelp,
    frame: 'border-border bg-panel',
    label: 'text-secondary',
    icon: 'text-muted',
  },
};

/**
 * Advisory verdict badge for one evaluated outcome expectation. Enum copy
 * only; the badge never keeps, reverts, or authorizes anything by itself.
 */
export function OutcomeVerdictBadge({
  evaluation,
}: {
  readonly evaluation: AgentOutcomeEvaluationV1;
}) {
  const verdict = evaluation.verdict;
  const label =
    verdict === 'pass'
      ? 'Matched expectation'
      : verdict === 'fail'
        ? AGENT_OUTCOME_FAIL_LABEL_COPY
        : 'Not verifiable';
  const tone = VERDICT_PRESENTATION[verdict];
  const { Icon } = tone;
  return (
    <div
      className={`mt-3 flex items-start gap-2 rounded border px-3 py-2 ${tone.frame}`}
      data-agent-outcome-verdict={verdict}
      role="status"
    >
      <Icon
        aria-hidden="true"
        className={`mt-px h-4 w-4 shrink-0 ${tone.icon}`}
        strokeWidth={2}
      />
      <div className="min-w-0">
        <p className={`text-[12px] font-medium leading-4 ${tone.label}`}>{label}</p>
        <p className="mt-1 text-[11px] leading-4 text-muted">
          {AGENT_OUTCOME_ADVISORY_COPY}
        </p>
      </div>
    </div>
  );
}
