import type { AgentRunContinuationSeedV1 } from "@/lib/automation/agent/agentRunContinuation";

const SUMMARY_COPY: Readonly<Record<string, string>> = Object.freeze({
  observed: "observations",
  proposed: "proposals",
  executed: "executions",
  validated: "validations",
  "review-required": "review checkpoints",
  "no-safe-action": "safe-stop findings",
  "invalid-observation": "invalid observations",
  "budget-exhausted": "budget limits",
  "validation-failed": "validation failures",
  "execution-failed": "execution failures",
  "capability-gap": "capability gaps",
});

export function RunContinuationSummary({ seed }: { readonly seed: AgentRunContinuationSeedV1 }) {
  const entries = [...seed.summaryCodes, ...seed.errorCodes];
  return (
    <ul className="mt-1 flex flex-wrap gap-1" data-testid="agent-run-continuation-summary">
      {entries.map((entry) => (
        <li className="rounded border border-border px-1.5 py-0.5 text-[10px] text-secondary" key={entry.code}>
          {entry.count} {SUMMARY_COPY[entry.code]}
        </li>
      ))}
      {seed.mutationCount > 0 ? (
        <li className="rounded border border-border px-1.5 py-0.5 text-[10px] text-secondary">
          {seed.mutationCount} local {seed.mutationCount === 1 ? "edit remains in History" : "edits remain in History"}
        </li>
      ) : null}
    </ul>
  );
}

/** Terminal-only invitation to draft a separate, fully fresh run. */
export function RunContinuationCard({ onContinue, seed }: { readonly onContinue: () => void; readonly seed: AgentRunContinuationSeedV1 }) {
  const outcome = seed.outcomeCode === "budget-exhausted" ? "The previous run reached its budget." : "The previous run needs more input.";
  return (
    <section aria-label="Continue in a new Agent Run" className="mt-2 rounded border border-accent-muted bg-accent-muted/20 p-2" data-testid="agent-run-continuation-card">
      <h3 className="text-[12px] font-medium text-primary">Start a New Agent Run</h3>
      <p className="mt-1 text-[11px] leading-4 text-secondary">{outcome} This creates a new run with a fresh budget. Review a new exact preview and consent again before anything is sent.</p>
      <RunContinuationSummary seed={seed} />
      <button className="focus-ring mt-2 min-h-11 w-full rounded border border-accent bg-accent px-2 text-[12px] font-medium text-white hover:bg-accent-hover" onClick={onContinue} type="button">Continue in a New Run</button>
    </section>
  );
}
