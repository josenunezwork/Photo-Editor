import { PROJECT_STAGES, type ProjectStage } from './projectOverview';

// Strongest first: what is delivered reads as the filled part, what is only chosen as the empty track.
const ORDER = [...PROJECT_STAGES].reverse();
const FILL: Record<ProjectStage, string> = {
  delivered: 'bg-success', checked: 'bg-accent', edited: 'bg-accent-muted', chosen: 'bg-transparent',
};

/** A slim bar over the chosen photos, each drawn once at the furthest stage it reached. Decorative: the caller names it. */
export function ProjectStageBar({ parts }: { readonly parts: Readonly<Record<ProjectStage, number>> }) {
  return <span className="flex h-1 w-full overflow-hidden rounded-full bg-control-fill-hover">
    {ORDER.map(stage => parts[stage] > 0 ? <span key={stage} className={`h-full ${FILL[stage]}`} data-stage-part={stage}
      style={{ flexGrow: parts[stage], flexBasis: 0 }} /> : null)}
  </span>;
}
