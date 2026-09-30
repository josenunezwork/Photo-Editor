import type { Ref } from 'react';

import type { AgentRunContinuationSeedV1 } from '@/lib/automation/agent/run/agentRunContinuation';
import { countNoun } from '@/lib/shell/copyFormat';
import {
  MAX_AGENT_SEGMENT_TRAIN_UNSERVED_CLAUSES,
  type AgentSegmentUnservedClauseV1,
} from '@/lib/automation/agent/run/agentSegmentTrain';

export const AGENT_RUN_CONTINUATION_SUMMARY_COPY: Readonly<Record<string, string>> = Object.freeze({
  observed: 'observation',
  proposed: 'proposal',
  executed: 'execution',
  validated: 'validation',
  'review-required': 'review checkpoint',
  'no-safe-action': 'safe-stop finding',
  'invalid-observation': 'invalid observation',
  'budget-exhausted': 'budget limit',
  'validation-failed': 'validation failure',
  'execution-failed': 'execution failure',
  'capability-gap': 'capability gap',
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
  return `Previous segment: ${countNoun(edits.length, 'edit')} — ${edits.join(', ')}.`;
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
            {countNoun(entry.count, AGENT_RUN_CONTINUATION_SUMMARY_COPY[entry.code] ?? 'entry')}
          </li>
        ))}
        {seed.mutationCount > 0 ? (
          <li className="numeric rounded border border-border px-2 py-1 text-[11px] text-secondary">
            {countNoun(seed.mutationCount, 'local edit remains in History', 'local edits remain in History')}
          </li>
        ) : null}
      </ul>
    </div>
  );
}

/**
 * AX19 — the ADR 0024 remainder, display-only. The clause text is the
 * operator's own goal language (ADR 0027 clause synthesis), so it may render
 * locally and must never ride the wire continuation. The list is bounded and
 * makes no claim the next run knows anything beyond what it shows.
 */
export function RunContinuationUnservedClauses({ clauses }: { readonly clauses: readonly AgentSegmentUnservedClauseV1[] }) {
  const bounded = clauses.slice(0, MAX_AGENT_SEGMENT_TRAIN_UNSERVED_CLAUSES);
  if (bounded.length === 0) return null;
  return (
    <div className="mt-2" data-testid="agent-run-continuation-unserved">
      <h4 className="text-[12px] font-medium text-primary">Not done in the last segment</h4>
      <ul className="mt-1 grid gap-1">
        {bounded.map((clause, index) => (
          <li className="rounded border border-border bg-panel px-2 py-1 text-[11px] leading-4 text-secondary [overflow-wrap:anywhere]" key={`${String(index)}-${clause.text}`}>
            <span className="text-primary">{clause.text}</span>
            {' — '}
            {clause.reason}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Terminal-only invitation to draft a separate, fully fresh run. */
export function RunContinuationCard({ buttonRef, onContinue, seed, unservedClauses = null }: { readonly buttonRef?: Ref<HTMLButtonElement>; readonly onContinue: () => void; readonly seed: AgentRunContinuationSeedV1; readonly unservedClauses?: readonly AgentSegmentUnservedClauseV1[] | null }) {
  const outcome = seed.outcomeCode === 'budget-exhausted' ? 'The previous run reached its budget.' : 'The previous run needs more input.';
  return (
    <section aria-label="Continue in a new Agent Run" className="mt-2 rounded border border-accent-muted bg-accent-surface p-3" data-testid="agent-run-continuation-card">
      <h3 className="text-[13px] font-medium text-primary">Start a New Agent Run</h3>
      <p className="mt-2 text-[12px] leading-5 text-secondary">{outcome} This creates a new run with a fresh budget. Review a new exact preview and consent again before anything is sent.</p>
      <RunContinuationSummary seed={seed} />
      {unservedClauses ? <RunContinuationUnservedClauses clauses={unservedClauses} /> : null}
      <button className="focus-ring mt-3 min-h-11 w-full rounded border border-action-border bg-action ring-1 ring-inset ring-action-border px-2 text-[13px] font-medium text-white hover:bg-action-hover" data-agent-run-primary-action="true" onClick={onContinue} ref={buttonRef} type="button">Continue in a New Run</button>
    </section>
  );
}
