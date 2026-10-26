import type { GeneralImageCandidate, GeneralImageRequirement, GeneralImageStep } from '@/lib/automation/generalImage/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';

export interface GeneralImageAssignmentLedgerProps {
  readonly requirements: readonly GeneralImageRequirement[];
  readonly selectedCandidate: GeneralImageCandidate | null;
  readonly steps: readonly GeneralImageStep[];
}

function requirementStatus(requirement: GeneralImageRequirement, selectedCandidate: GeneralImageCandidate | null): string {
  if (requirement.status === 'met' && selectedCandidate?.metRequirementIds.includes(requirement.id)) return COPY.requirementMet;
  if (requirement.status === 'kept' && requirement.step !== null) return COPY.requirementKept(requirement.step);
  if (requirement.status === 'kept') return COPY.requirementUnattributed;
  if (requirement.status === 'declined') return COPY.requirementDeclined;
  return COPY.requirementOpen;
}

function stepRequirementText(step: GeneralImageStep, requirements: readonly GeneralImageRequirement[]): string {
  const texts = step.requirementIds
    .map(id => requirements.find(requirement => requirement.id === id)?.text)
    .filter((text): text is string => text !== undefined);
  return texts.length === 0 ? COPY.noRequirementsAttributed : texts.join(' ');
}

function basisText(step: GeneralImageStep): string {
  return step.basis === 'model' ? COPY.modelBasis : COPY.humanBasis;
}

function formText(step: GeneralImageStep): string {
  return step.form === 'overlay' ? COPY.overlay : COPY.replacement;
}

/** Shows present candidate claims separately from immutable native keep receipts. */
export function GeneralImageAssignmentLedger({ requirements, selectedCandidate, steps }: Readonly<GeneralImageAssignmentLedgerProps>) {
  return <div className="grid gap-2">
    <section aria-label={COPY.requirements} className="grid gap-2 rounded border border-border p-2">
      <h4 className="text-[12px] font-medium text-primary">{COPY.requirements}</h4>
      {requirements.length === 0 ? <p className="text-[11px] leading-4 text-secondary">{COPY.noRequirements}</p> : <ul className="grid gap-2">
        {requirements.map(requirement => <li key={requirement.id} className="grid gap-1 rounded border border-border bg-panel-raised p-2">
          <span className="text-[12px] text-primary break-words">{requirement.text}</span>
          <span className="text-[11px] text-secondary">{requirementStatus(requirement, selectedCandidate)}</span>
        </li>)}
      </ul>}
    </section>
    <section aria-label={COPY.keptSteps} className="grid gap-2 rounded border border-border p-2">
      <h4 className="text-[12px] font-medium text-primary">{COPY.keptSteps}</h4>
      {steps.length === 0 ? <p className="text-[11px] leading-4 text-secondary">{COPY.noKeptSteps}</p> : <ol className="grid gap-2">
        {steps.map(step => <li key={step.historyEntryId} className="grid gap-1 rounded border border-border bg-panel-raised p-2">
          <div className="flex flex-wrap gap-x-2 gap-y-1 text-[12px] text-primary"><span>{COPY.keptStep(step.step)}</span><span className="text-secondary">{basisText(step)} · {formText(step)} · {countNoun(step.changedPixels, 'changed pixel')}</span></div>
          <p className="text-[11px] leading-4 text-secondary break-words">{stepRequirementText(step, requirements)}</p>
        </li>)}
      </ol>}
    </section>
  </div>;
}
