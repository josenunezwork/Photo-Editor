import type { AgentRunContinuationSeedV1 } from '@/lib/automation/agent/agentRunContinuation';

const SUMMARY_COPY: Readonly<Record<string, string>> = Object.freeze({
  observed: 'observations',
  proposed: 'proposals',
  executed: 'executions',
  validated: 'validations',
  'review-required': 'review checkpoints',
  'no-safe-action': 'safe-stop findings',
  'invalid-observation': 'invalid observations',
  'budget-exhausted': 'budget limits',
  'validation-failed': 'validation failures',
  'execution-failed': 'execution failures',
  'capability-gap': 'capability gaps',
});

const MUTATION_COPY: Readonly<Record<string, string>> = Object.freeze({
  'gimpshop.add_adjustment': 'adjustment',
  'gimpshop.add_text_layer': 'text layer',
  'gimpshop.apply_portable_look': 'look',
  'gimpshop.apply_recipe': 'photo action',
  'gimpshop.manage_effect': 'effect',
  'gimpshop.manage_layer_mask': 'mask',
  'gimpshop.manage_layer_stack': 'layer stack',
  'gimpshop.manage_selection': 'selection',
  'gimpshop.resize_canvas': 'canvas resize',
  'gimpshop.revert_last_agent_change': 'agent change revert',
  'gimpshop.set_layer_properties': 'layer properties',
  'gimpshop.transform_layer': 'layer transform',
  'gimpshop.transform_raster_layer': 'raster flip',
});

function mutationDigestCopy(seed: AgentRunContinuationSeedV1): string | null {
  if (seed.mutationDigest.length === 0) return null;
  const edits = seed.mutationDigest.map((entry) => MUTATION_COPY[entry.tool] ?? 'edit');
  return `Previous segment: ${edits.length} ${edits.length === 1 ? 'edit' : 'edits'} — ${edits.join(', ')}.`;
}

export function RunContinuationSummary({ seed }: { readonly seed: AgentRunContinuationSeedV1 }) {
  const entries = [...seed.summaryCodes, ...seed.errorCodes];
  const digest = mutationDigestCopy(seed);
  return (
    <div className="mt-2">
      {digest ? <p className="text-[12px] leading-5 text-secondary" data-testid="agent-run-continuation-digest">{digest}</p> : null}
      <ul className="mt-2 flex flex-wrap gap-2" data-testid="agent-run-continuation-summary">
        {entries.map((entry) => (
          <li className="numeric rounded border border-border px-2 py-1 text-[11px] text-secondary" key={entry.code}>
            {entry.count} {SUMMARY_COPY[entry.code]}
          </li>
        ))}
        {seed.mutationCount > 0 ? (
          <li className="numeric rounded border border-border px-2 py-1 text-[11px] text-secondary">
            {seed.mutationCount} local {seed.mutationCount === 1 ? 'edit remains in History' : 'edits remain in History'}
          </li>
        ) : null}
      </ul>
    </div>
  );
}

/** Terminal-only invitation to draft a separate, fully fresh run. */
export function RunContinuationCard({ onContinue, seed }: { readonly onContinue: () => void; readonly seed: AgentRunContinuationSeedV1 }) {
  const outcome = seed.outcomeCode === 'budget-exhausted' ? 'The previous run reached its budget.' : 'The previous run needs more input.';
  return (
    <section aria-label="Continue in a new Agent Run" className="mt-2 rounded border border-accent-muted bg-accent-surface p-3" data-testid="agent-run-continuation-card">
      <h3 className="text-[13px] font-medium text-primary">Start a New Agent Run</h3>
      <p className="mt-2 text-[12px] leading-5 text-secondary">{outcome} This creates a new run with a fresh budget. Review a new exact preview and consent again before anything is sent.</p>
      <RunContinuationSummary seed={seed} />
      <button className="focus-ring mt-3 min-h-11 w-full rounded border border-action-border bg-action ring-1 ring-inset ring-action-border px-2 text-[13px] font-medium text-white hover:bg-action-hover" onClick={onContinue} type="button">Continue in a New Run</button>
    </section>
  );
}
