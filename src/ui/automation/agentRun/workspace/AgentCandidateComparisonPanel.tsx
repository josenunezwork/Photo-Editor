import type { Ref } from 'react';

import type { ActiveLayerOpacityCandidateSession } from '@/automationRuntime/parameterCandidateCoordinator';

import { AgentCandidateContactSheet } from '@/ui/automation/agentRun/AgentCandidateContactSheet';

type AgentCandidateComparisonPanelProps = Readonly<{
  generating: boolean;
  generateButtonRef: Ref<HTMLButtonElement>;
  onApplied: (result: Readonly<{ opacity: number }>) => void;
  onDiscard: () => void;
  onGenerate: () => void;
  session: ActiveLayerOpacityCandidateSession | null;
}>;

/**
 * The local-only starter for bounded active-layer opacity candidates.
 *
 * IMP30 lane D presentation. Generating candidates commits nothing, so this
 * card stays neutral; the only change is the foundation's type scale (a card
 * title at 13px over 12px body) and the 4px spacing steps.
 */
export function AgentCandidateComparisonPanel({
  generating,
  generateButtonRef,
  onApplied,
  onDiscard,
  onGenerate,
  session,
}: AgentCandidateComparisonPanelProps) {
  return (
    <section
      aria-busy={generating}
      className="mt-3 rounded border border-border bg-panel p-4"
    >
      <p className="text-[13px] font-medium leading-5 text-primary">
        Compare bounded local opacity candidates
      </p>
      <p className="mt-2 text-[12px] leading-5 text-muted">
        Generate previews locally, then choose and apply one exact candidate.
      </p>
      <button
        className="focus-ring mt-3 min-h-11 rounded border border-border bg-panel-raised px-3 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
        disabled={Boolean(session) || generating}
        onClick={onGenerate}
        ref={generateButtonRef}
        type="button"
      >
        {generating ? 'Generating Candidates…' : 'Generate Candidates'}
      </button>
      {generating ? (
        <p className="mt-2 text-[12px] leading-5 text-secondary" role="status">
          Generating local candidate previews…
        </p>
      ) : null}
      {session ? (
        <div className="mt-4">
          <AgentCandidateContactSheet
            session={session}
            onApplied={onApplied}
            onDiscard={onDiscard}
          />
        </div>
      ) : null}
    </section>
  );
}
