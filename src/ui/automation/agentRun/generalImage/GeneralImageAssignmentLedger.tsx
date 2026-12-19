import { AskStatusGlyph, type AskStatusState } from '@/ui/primitives/askStatusGlyphs';
import type { GeneralImageCandidate, GeneralImageRequirement, GeneralImageStep } from '@/lib/automation/generalImage/types';
import type { LedgerProps } from './generalImageWorkspaceTypes';
import { GENERAL_IMAGE_LEDGER_COPY as COPY, generalImageFormCopy, generalImageReviewGlyphLabel } from './generalImageLedgerCopy';

function currentClaimCandidate(selected: GeneralImageCandidate | null, candidates: readonly GeneralImageCandidate[], intentRevision: number, pendingDirection: LedgerProps['pendingDirection']): GeneralImageCandidate | null {
  if (selected === null || selected.review !== 'accepted' || pendingDirection !== null || selected.reviewRevision !== intentRevision) return null;
  return candidates.some(candidate => candidate.id === selected.id) ? selected : null;
}

function keptReceiptFor(requirement: GeneralImageRequirement, selected: GeneralImageCandidate | null, candidates: readonly GeneralImageCandidate[], steps: readonly GeneralImageStep[], pendingDirection: LedgerProps['pendingDirection']): GeneralImageStep | null {
  if (selected === null || pendingDirection !== null || requirement.status !== 'kept' || requirement.step === null || !candidates.some(candidate => candidate.id === selected.id)) return null;
  return steps.find(step => step.step === requirement.step && step.candidateId === selected.id && step.basis === 'human') ?? null;
}

function requirementState(requirement: GeneralImageRequirement, candidate: GeneralImageCandidate | null, keptReceipt: GeneralImageStep | null, activeRequirementIds: readonly string[], localProofCurrent: boolean): Readonly<{ label: string; iconTone: string; glyph: AskStatusState; orbit?: true }> {
  if (activeRequirementIds.includes(requirement.id)) return { label: COPY.attempting, iconTone: 'text-warn', glyph: 'pending', orbit: true };
  if (localProofCurrent && requirement.basis === 'host' && requirement.status === 'met') return { label: COPY.localProofMet, iconTone: 'text-success', glyph: 'met' };
  if (candidate?.metRequirementIds.includes(requirement.id)) return { label: COPY.met, iconTone: 'text-success', glyph: 'met' };
  if (keptReceipt !== null) return { label: COPY.kept(keptReceipt.step), iconTone: 'text-success', glyph: 'met' };
  if (candidate === null && requirement.status === 'met') return { label: COPY.metNeedsReview, iconTone: 'text-warn', glyph: 'review' };
  return { label: COPY.open, iconTone: 'text-muted', glyph: 'open' };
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
  return <div className="grid gap-4">
    <section aria-label={COPY.requirements} className="grid gap-2 border-t border-border pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-[12px] font-medium text-primary">{COPY.requirements}</h4>{/* Plain words with the status glyph: a bordered pill here looked like a button. */}{candidateLabel ? <span data-general-image-ledger-selected="accepted" className="inline-flex items-center gap-1 text-[11px] leading-4 text-secondary"><AskStatusGlyph state="met" className="shrink-0 text-success" />{candidateLabel}</span> : selectedCandidate ? <span data-general-image-ledger-selected="selected" className="text-[11px] leading-4 text-secondary">{COPY.selectedCandidate}</span> : null}</div>
      {requirements.length === 0 ? <p className="p-6 text-center text-[11px] leading-4 text-secondary">{COPY.noRequirements}</p> : <ul className="divide-y divide-border">
        {requirements.map(requirement => { const keptReceipt = keptReceiptFor(requirement, selectedCandidate, candidates, steps, pendingDirection); const localProofCurrent = selectedCandidate !== null && pendingDirection === null && (selectedCandidate.review !== 'accepted' || selectedCandidate.reviewRevision === intentRevision) && candidates.some(item => item.id === selectedCandidate.id); const state = requirementState(requirement, candidate, keptReceipt, activeRequirementIds, localProofCurrent); const proofLabel = requirement.proof?.kind === 'method-tested' || requirement.proof?.kind === 'method-reused' ? COPY.localMethodProof : requirement.basis === 'model' ? COPY.modelBasis : requirement.basis === 'human' ? COPY.humanBasis : COPY.visualProof; return <li key={requirement.id} className="grid grid-cols-[auto_1fr] gap-x-2 py-2"><AskStatusGlyph state={state.glyph} {...(state.orbit ? { motion: 'orbit' as const } : {})} className={`mt-0.5 shrink-0 ${state.iconTone}`} /><div className="min-w-0"><span className="break-words text-[12px] text-primary">{requirement.text}</span><span className="mt-0.5 block text-[11px] text-secondary"><span>{state.label}</span> · <span>{proofLabel}</span></span></div></li>; })}
      </ul>}
      {staleSelected ? <p className="border-l-2 border-l-warn-border pl-2 text-[11px] leading-4 text-primary">{COPY.staleReview}</p> : !candidate && selectedCandidate === null ? <p className="text-[11px] leading-4 text-secondary">{COPY.noCurrentCandidate}</p> : null}
    </section>
    <section aria-label={COPY.keptSteps} className="grid gap-2 border-t border-border pt-3">
      <h4 className="text-[12px] font-medium text-primary">{COPY.keptSteps}</h4>
      {steps.length === 0 ? <p className="p-6 text-center text-[11px] leading-4 text-secondary">{COPY.noKeptSteps}</p> : <ol className="divide-y divide-border">
        {steps.map(step => <li key={step.historyEntryId} className="grid gap-2 py-2">
          <div className="flex min-w-0 items-center gap-2">{step.previewDataUrl ? <img alt={COPY.stepPreview(step.step)} className="h-10 w-12 shrink-0 rounded border border-border object-contain" src={step.previewDataUrl} /> : null}<div className="min-w-0"><p className="text-[12px] font-medium text-primary">{COPY.keptStep(step.step)}</p><p className="break-words text-[11px] leading-4 tabular-nums text-secondary">{step.basis === 'model' ? COPY.modelBasis : COPY.humanBasis} · {generalImageFormCopy(step.form)} · {COPY.changedPixels(step.changedPixels)}</p></div></div>
          <details><summary className="focus-ring flex min-h-11 cursor-pointer items-center rounded px-2 text-[11px] text-primary transition-colors duration-150 ease-pro hover:bg-button-fill">{COPY.showStepDetails(step.step)}</summary><div className="grid gap-1 px-2 pb-2"><p className="text-[11px] font-medium text-primary">{COPY.attribution}</p><p className="break-words text-[11px] leading-4 text-secondary">{stepRequirementText(step, requirements)}</p></div></details>
        </li>)}
      </ol>}
      {steps.length > 0 ? <p className="text-[11px] leading-4 text-secondary">{COPY.historicalReceipts}</p> : null}
    </section>
  </div>;
}

export { generalImageReviewGlyphLabel };
