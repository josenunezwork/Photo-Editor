import { Children, type ReactNode } from 'react';
import type { GeneralImageCandidate, GeneralImageTaskController, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GeneralImageRecovery } from './GeneralImageRecovery';
import { isCurrentGeneralImageReview } from './generalImageRecoveryContext';
import { GeneralImagePreviewImage } from './GeneralImagePreviewImage';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { candidateCompositionLabel, candidateLabel, candidateTitle, isCurrentAccepted } from './generalImageTaskSentences';

// The result and recovery parts the task panel draws.

/** One of the three parts a result reads in order; it leaves no element behind when it has nothing to say. */
export function ResultPart({ name, children }: Readonly<{ name: 'changed' | 'check' | 'actions'; children: ReactNode }>) {
  return Children.toArray(children).length === 0 ? null : <div data-general-image-result-part={name} className="contents">{children}</div>;
}

/** The task status; the working result it offers is selected only while it is still the current incumbent. */
export function TaskRecovery({ view, selected, error, controller, canRetry }: Readonly<{ view: GeneralImageTaskView; selected: GeneralImageCandidate | null; error: string | null; controller: GeneralImageTaskController | null; canRetry: boolean }>) {
  return <GeneralImageRecovery view={view} selected={selected} error={error} canRetry={canRetry} onSelect={candidateId => {
    const current = controller?.getSnapshot();
    const candidate = current?.candidates.find(item => item.id === candidateId);
    if (current?.taskId === view.taskId && !current.transitionPending && candidate
      && candidate.id === current.incumbentCandidateId && isCurrentGeneralImageReview(candidate, current)) controller?.selectCandidate(candidateId);
  }} />;
}

export function CandidateStrip({ view, selected, onSelect }: Readonly<{
  view: GeneralImageTaskView; selected: GeneralImageCandidate | null;
  onSelect: (candidateId: string) => void;
}>) {
  if (view.candidates.length === 0) return null;
  return (
    <section aria-label={COPY.candidates} className="grid gap-2">
      <h4 className="text-[12px] font-medium text-primary">{COPY.candidates}</h4>
      <div className="grid grid-flow-col auto-cols-[minmax(132px,1fr)] gap-2 overflow-x-auto pb-1">
        {view.candidates.map(candidate => (
          <button type="button" key={candidate.id} aria-pressed={selected?.id === candidate.id}
            data-general-image-candidate={candidate.id} disabled={view.imageVariantsPending}
            className={`focus-ring grid min-h-7 gap-2 rounded p-3 text-left transition-colors duration-150 ease-pro [@media(pointer:coarse)]:min-h-11 ${selected?.id === candidate.id ? 'bg-accent-surface' : 'bg-panel-raised hover:bg-hover'}`}
            onClick={() => onSelect(candidate.id)}>
            <div className="flex items-center gap-2"><GeneralImagePreviewImage pixels={candidate.pixels} assetId={candidate.id} role="candidate" className="h-14 w-14 shrink-0" alt="" />
              <span className="min-w-0"><span className="block text-[12px] font-medium text-primary">{candidateTitle(candidate, view.candidates)}</span><span className="block break-words text-[11px] leading-4 text-secondary">{candidate.summary}</span></span></div>
            <span className="break-words text-[11px] leading-4 text-secondary">{candidateCompositionLabel(candidate)}</span>
            <span className="break-words text-[11px] leading-4 text-secondary">{candidateLabel(candidate, view, selected)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function Outcome({ view, selected, review, keptUndone }: Readonly<{ view: GeneralImageTaskView; selected: GeneralImageCandidate | null; review: string | null; keptUndone: boolean }>) {
  if (keptUndone) return null;
  const current = selected && isCurrentAccepted(selected, view) ? selected.metRequirementIds.length : 0;
  const kept = view.steps.length;
  const open = view.requirements.filter(requirement => requirement.status === 'open' || requirement.status === 'declined').length;
  const parts = [review, current ? COPY.currentRequirements(current) : null, kept ? COPY.historicalKeeps(kept) : null, open ? COPY.openRequirements(open) : null].filter(Boolean);
  if (parts.length === 0) return null;
  return <section aria-label={COPY.outcome} className="grid gap-1">
    <h4 className="sr-only">{COPY.outcome}</h4>
    <p className="break-words text-[12px] leading-5 text-primary">{parts.join(' ')}</p>
  </section>;
}
