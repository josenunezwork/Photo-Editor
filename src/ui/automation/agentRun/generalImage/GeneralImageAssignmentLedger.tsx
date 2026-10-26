import { CheckCircle2, Circle, CircleAlert, CircleDashed, Clock3 } from 'lucide-react';
import type { GeneralImageCandidate, GeneralImageRequirement, GeneralImageStep } from '@/lib/automation/generalImage/types';
import type { LedgerProps } from './generalImageWorkspaceTypes';
import { GENERAL_IMAGE_LEDGER_COPY as COPY, generalImageFormCopy, generalImageRequirementStatusCopy, generalImageReviewGlyphLabel } from './generalImageLedgerCopy';

type LedgerCompatibilityProps = Omit<LedgerProps, 'activeRequirementIds' | 'candidates' | 'intentRevision' | 'pendingDirection'> & Partial<Pick<LedgerProps, 'activeRequirementIds' | 'candidates' | 'intentRevision' | 'pendingDirection'>>;

function currentClaimCandidate(selected: GeneralImageCandidate | null, candidates: readonly GeneralImageCandidate[], intentRevision: number, pendingDirection: LedgerProps['pendingDirection']): GeneralImageCandidate | null {
  if (selected === null || pendingDirection !== null || selected.reviewRevision !== intentRevision) return null;
  return candidates.some(candidate => candidate.id === selected.id) ? selected : null;
}

function requirementState(requirement: GeneralImageRequirement, candidate: GeneralImageCandidate | null, activeRequirementIds: readonly string[]): Readonly<{ label: string; tone: 'open' | 'success' | 'warn' | 'danger'; Icon: typeof Circle }> {
  if (activeRequirementIds.includes(requirement.id)) return { label: COPY.attempting, tone: 'warn', Icon: Clock3 };
  if (requirement.status === 'kept' && requirement.step !== null) return { label: COPY.kept(requirement.step), tone: 'success', Icon: CheckCircle2 };
  if (requirement.status === 'declined') return { label: COPY.declined, tone: 'danger', Icon: CircleAlert };
  if (requirement.status === 'met' && candidate?.metRequirementIds.includes(requirement.id)) return { label: COPY.met, tone: 'success', Icon: CheckCircle2 };
  if (requirement.status === 'met') return { label: COPY.metNeedsReview, tone: 'warn', Icon: CircleDashed };
  return { label: generalImageRequirementStatusCopy(requirement.status), tone: 'open', Icon: Circle };
}

function stepRequirementText(step: GeneralImageStep, requirements: readonly GeneralImageRequirement[]): string {
  const texts = step.requirementIds
    .map(id => requirements.find(requirement => requirement.id === id)?.text)
    .filter((text): text is string => text !== undefined);
  return texts.length === 0 ? COPY.noRequirementsAttributed : texts.join(' ');
}

/** Shows present candidate claims separately from immutable native keep receipts. */
export function GeneralImageAssignmentLedger({ requirements, activeRequirementIds = [], candidates: suppliedCandidates, selectedCandidate, steps, intentRevision: suppliedIntentRevision, pendingDirection = null }: Readonly<LedgerCompatibilityProps>) {
  const candidates = suppliedCandidates ?? (selectedCandidate === null ? [] : [selectedCandidate]);
  const legacyCaller = suppliedIntentRevision === undefined;
  const intentRevision = suppliedIntentRevision ?? 0;
  const candidate = legacyCaller && pendingDirection === null ? selectedCandidate : currentClaimCandidate(selectedCandidate, candidates, intentRevision, pendingDirection);
  const staleSelected = selectedCandidate !== null && candidate === null;
  return <div className="grid gap-2">
    <section aria-label={COPY.requirements} className="grid gap-2 rounded border border-border bg-panel p-3">
      <h4 className="text-[12px] font-medium text-primary">{COPY.requirements}</h4>
      {requirements.length === 0 ? <p className="text-[11px] leading-4 text-secondary">{COPY.noRequirements}</p> : <ul className="grid gap-2">
        {requirements.map(requirement => { const state = requirementState(requirement, candidate, activeRequirementIds); const Icon = state.Icon; const tone = state.tone === 'success' ? 'border-success-border bg-success-surface' : state.tone === 'warn' ? 'border-warn-border bg-warn-surface' : state.tone === 'danger' ? 'border-danger bg-danger-surface' : 'border-border bg-panel-raised'; return <li key={requirement.id} className={`grid gap-1 rounded border p-2 ${tone}`}><span className="break-words text-[12px] text-primary">{requirement.text}</span><span className="flex flex-wrap items-center gap-1.5 text-[11px] text-secondary"><Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />{state.label}</span></li>; })}
      </ul>}
      {staleSelected ? <p className="rounded border border-warn-border bg-warn-surface p-2 text-[11px] leading-4 text-primary">{COPY.staleReview}</p> : null}
    </section>
    <section aria-label={COPY.keptSteps} className="grid gap-2 rounded border border-border bg-panel p-3">
      <h4 className="text-[12px] font-medium text-primary">{COPY.keptSteps}</h4>
      {steps.length === 0 ? <p className="text-[11px] leading-4 text-secondary">{COPY.noKeptSteps}</p> : <ol className="grid gap-2">
        {steps.map(step => <li key={step.historyEntryId} className="grid gap-2 rounded border border-success-border bg-success-surface p-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="text-[12px] font-medium text-primary">{COPY.keptStep(step.step)}</span><span className="text-[11px] text-secondary">{step.basis === 'model' ? COPY.modelBasis : COPY.humanBasis} · {generalImageFormCopy(step.form)} · {COPY.changedPixels(step.changedPixels)}</span></div>
          {step.previewDataUrl ? <img alt={COPY.stepPreview(step.step)} className="max-h-28 w-full rounded border border-border object-contain" src={step.previewDataUrl} /> : null}
          <p className="break-words text-[11px] leading-4 text-secondary">{stepRequirementText(step, requirements)}</p>
        </li>)}
      </ol>}
    </section>
  </div>;
}

export { generalImageReviewGlyphLabel };
