import type { Ref } from "react";

import type { ActiveLayerOpacityCandidateSession } from "@/app/parameterCandidateCoordinator";

import { AgentCandidateContactSheet } from "../AgentCandidateContactSheet";

type AgentCandidateComparisonPanelProps = Readonly<{
  generating: boolean;
  generateButtonRef: Ref<HTMLButtonElement>;
  onApplied: (result: Readonly<{ opacity: number }>) => void;
  onDiscard: () => void;
  onGenerate: () => void;
  session: ActiveLayerOpacityCandidateSession | null;
}>;

/** The local-only starter for bounded active-layer opacity candidates. */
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
      className="mt-2 rounded border border-border bg-panel p-3"
    >
      <p className="text-[12px] text-primary">
        Compare bounded local opacity candidates
      </p>
      <p className="mt-1 text-[11px] text-muted">
        Generate previews locally, then choose and apply one exact candidate.
      </p>
      <button
        className="focus-ring mt-2 min-h-11 rounded border border-border px-3 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
        disabled={Boolean(session) || generating}
        onClick={onGenerate}
        ref={generateButtonRef}
        type="button"
      >
        {generating ? "Generating Candidates…" : "Generate Candidates"}
      </button>
      {generating ? (
        <p className="mt-1 text-[11px] text-secondary" role="status">
          Generating local candidate previews…
        </p>
      ) : null}
      {session ? (
        <div className="mt-3">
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
