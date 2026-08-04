import type {
  AgentOutcomeEvaluationV1,
  AgentOutcomeExpectationV1,
} from "@/lib/automation/agent/agentOutcomeAssertion";
import { humanizeAgentCode as humanize } from "../agentProposalHumanization";

/** Compact closed-copy rendering of one parsed outcome assertion. */
export function expectationAssertionLine(
  assertion: AgentOutcomeExpectationV1["assertions"][number],
): string {
  const metric = humanize(assertion.metric);
  const lo = assertion.rangeBp[0];
  const hi = assertion.rangeBp[1];
  if (assertion.comparator === "increase") return `${metric} increases ${lo}–${hi} bp`;
  if (assertion.comparator === "decrease") return `${metric} decreases ${lo}–${hi} bp`;
  if (assertion.comparator === "within") return `${metric} within ${lo}–${hi} bp`;
  return `${metric} unchanged within ${hi} bp`;
}

export function expectationSummaryLine(
  expectation: AgentOutcomeExpectationV1,
): string {
  return expectation.assertions.map(expectationAssertionLine).join("; ");
}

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
    verdict === "pass"
      ? "Matched expectation"
      : verdict === "fail"
        ? "Did not match expectation — undo recommended"
        : "Not verifiable";
  const tone =
    verdict === "pass"
      ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-200"
      : verdict === "fail"
        ? "border-yellow-400/35 bg-yellow-400/10 text-yellow-100"
        : "border-border bg-panel text-secondary";
  return (
    <p
      className={"mt-2 rounded border px-2 py-1 text-[11px] leading-4 " + tone}
      data-agent-outcome-verdict={verdict}
      role="status"
    >
      <span className="font-medium">{label}</span>
      <span className="mt-0.5 block text-[10px] leading-4 opacity-80">
        This check is advisory. It never keeps or reverts an edit by itself.
      </span>
    </p>
  );
}
