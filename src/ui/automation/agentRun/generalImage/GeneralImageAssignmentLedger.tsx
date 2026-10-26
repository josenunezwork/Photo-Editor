import { CheckCircle2, Circle, CircleDashed, Clock3 } from 'lucide-react';
import type { GeneralImageCandidate, GeneralImageRequirement, GeneralImageStep } from '@/lib/automation/generalImage/types';
import type { LedgerProps } from './generalImageWorkspaceTypes';
import { GENERAL_IMAGE_LEDGER_COPY as COPY, generalImageFormCopy, generalImageReviewGlyphLabel } from './generalImageLedgerCopy';

function currentClaimCandidate(selected: GeneralImageCandidate | null, candidates: readonly GeneralImageCandidate[], intentRevision: number, pendingDirection: LedgerProps['pendingDirection']): GeneralImageCandidate | null {
  if (selected === null || selected.review !== 'accepted' || pendingDirection !== null || selected.reviewRevision !== intentRevision) return null;
  return candidates.some(candidate => candidate.id === selected.id) ? selected : null;
}

function requirementState(requirement: GeneralImageRequirement, candidate: GeneralImageCandidate | null, activeRequirementIds: readonly string[]): Readonly<{ label: string; tone: 'open' | 'success' | 'warn'; Icon: typeof Circle }> {
  if (activeRequirementIds.includes(requirement.id)) return { label: COPY.attempting, tone: 'warn', Icon: Clock3 };
  if (candidate?.metRequirementIds.includes(requirement.id)) return { label: COPY.met, tone: 'success', Icon: CheckCircle2 };
  if (candidate === null && requirement.status === 'met') return { label: COPY.metNeedsReview, tone: 'warn', Icon: CircleDashed };
  return { label: COPY.open, tone: 'open', Icon: Circle };
}

function stepRequirementText(step: GeneralImageStep, requirements: readonly GeneralImageRequirement[]): string {
  const texts = step.requirementIds
    .map(id => requirements.find(requirement => requirement.id === id)?.text)
    .filter((text): text is string => text !== undefined);
  return texts.length === 0 ? COPY.noRequirementsAttributed : texts.join(' ');
}

/** Shows present candidate claims separately from immutable native keep receipts. */
export function GeneralImageAssignmentLedger({ requirements, activeRequirementIds, candidates, selectedCandidate, incumbentCandidateId, steps, intentRevision, pendingDirection }: Readonly<LedgerProps>) {
  const candidate = currentClaimCandidate(selectedCandidate, candidates, intentRevision, pendingDirection);
  const staleSelected = selectedCandidate?.review === 'accepted' && selectedCandidate.reviewRevision !== null && candidate === null;
  const candidateLabel = candidate === null ? null : candidate.id === incumbentCandidateId ? COPY.workingResult : COPY.selectedAlternate;
  return <div className="grid gap-2">
    <section aria-label={COPY.requirements} className="grid gap-2 rounded border border-border bg-panel p-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-[12px] font-medium text-primary">{COPY.requirements}</h4>{candidateLabel ? <span className="rounded border border-success-border bg-success-surface px-2 py-1 text-[11px] text-primary">{candidateLabel}</span> : selectedCandidate ? <span className="rounded border border-border bg-panel-raised px-2 py-1 text-[11px] text-secondary">{COPY.selectedCandidate}</span> : null}</div>
      {requirements.length === 0 ? <p className="text-[11px] leading-4 text-secondary">{COPY.noRequirements}</p> : <ul className="grid gap-2">
        {requirements.map(requirement => { const state = requirementState(requirement, candidate, activeRequirementIds); const Icon = state.Icon; const tone = state.tone === 'success' ? 'border-l-success-border border-y-border border-r-border bg-success-surface' : state.tone === 'warn' ? 'border-l-warn-border border-y-border border-r-border bg-warn-surface' : 'border-l-border-strong border-y-border border-r-border bg-panel-raised'; return <li key={requirement.id} className={`grid gap-1 rounded border border-l-2 p-2 ${tone}`}><span className="break-words text-[12px] text-primary">{requirement.text}</span><span className="flex flex-wrap items-center gap-1.5 text-[11px] text-secondary"><Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />{state.label}</span></li>; })}
      </ul>}
      {staleSelected ? <p className="rounded border border-l-2 border-l-warn-border border-y-border border-r-border bg-warn-surface p-2 text-[11px] leading-4 text-primary">{COPY.staleReview}</p> : !candidate && selectedCandidate === null ? <p className="text-[11px] leading-4 text-secondary">{COPY.noCurrentCandidate}</p> : null}
    </section>
    <section aria-label={COPY.keptSteps} className="grid gap-2 rounded border border-border bg-panel p-3">
      <h4 className="text-[12px] font-medium text-primary">{COPY.keptSteps}</h4>
      {steps.length === 0 ? <p className="text-[11px] leading-4 text-secondary">{COPY.noKeptSteps}</p> : <ol className="grid gap-2">
        {steps.map(step => <li key={step.historyEntryId} className="grid gap-2 rounded border border-l-2 border-l-success-border border-y-border border-r-border bg-panel-raised p-2">
          <div className="flex min-w-0 items-center gap-2">{step.previewDataUrl ? <img alt={COPY.stepPreview(step.step)} className="h-10 w-12 shrink-0 rounded border border-border object-contain" src={step.previewDataUrl} /> : null}<div className="min-w-0"><p className="text-[12px] font-medium text-primary">{COPY.keptStep(step.step)}</p><p className="break-words text-[11px] leading-4 text-secondary">{step.basis === 'model' ? COPY.modelBasis : COPY.humanBasis} · {generalImageFormCopy(step.form)} · {COPY.changedPixels(step.changedPixels)}</p></div></div>
          <details><summary className="focus-ring flex min-h-11 cursor-pointer items-center rounded px-2 text-[11px] text-primary hover:bg-hover">{COPY.showStepDetails(step.step)}</summary><div className="grid gap-1 px-2 pb-2"><p className="text-[11px] font-medium text-primary">{COPY.attribution}</p><p className="break-words text-[11px] leading-4 text-secondary">{stepRequirementText(step, requirements)}</p></div></details>
        </li>)}
      </ol>}
      {steps.length > 0 ? <p className="text-[11px] leading-4 text-secondary">{COPY.historicalReceipts}</p> : null}
    </section>
  </div>;
}

export { generalImageReviewGlyphLabel };
