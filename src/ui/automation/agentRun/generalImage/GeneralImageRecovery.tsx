import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_RECOVERY_COPY as COPY } from './generalImageRecoveryCopy';
import { GENERAL_IMAGE_COPY as TASK_COPY } from './generalImageCopy';
import { currentGeneralImageWorkingResult, generalImageRecoveryGuidance, hasEarlierGeneralImageCritique, hasUnmetGeneralImageRequirements, generalImageRecoveryReview, hasUnmetGeneralImageMethodRequirements, isCurrentGeneralImageReview } from './generalImageRecoveryContext';

export function GeneralImageRequestContext({ view }: Readonly<{ view: GeneralImageTaskView }>) {
  const working = currentGeneralImageWorkingResult(view);
  return <dl className="grid gap-1 break-words text-[12px] leading-5 text-secondary">
    <dt className="font-medium text-primary">{COPY.submittedGoal}</dt><dd>{view.goal}</dd>
    <dt className="font-medium text-primary">{COPY.workingResult}</dt><dd>{working?.summary ?? COPY.noWorkingResult}{working && hasUnmetGeneralImageRequirements(view) ? <p>{COPY.workingResultPartial}</p> : null}</dd>
    {view.unmet.length ? <><dt className="font-medium text-primary">{COPY.unmet}</dt><dd><ul className="list-disc pl-4">{view.unmet.map((text, index) => <li key={index}>{text}</li>)}</ul></dd></> : null}
  </dl>;
}

/** Task blockers and candidate critiques have separate labels because they describe different evidence. */
export function GeneralImageRecovery({ view, selected, error, onSelect }: Readonly<{
  view: GeneralImageTaskView; selected: GeneralImageCandidate | null; error: string | null;
  onSelect: (candidateId: string) => void;
}>) {
  const working = currentGeneralImageWorkingResult(view);
  const guidance = generalImageRecoveryGuidance(view);
  const reviewStatus = generalImageRecoveryReview(selected, view);
  const rejected = view.candidates.filter(candidate => candidate.review === 'rejected' || candidate.review === 'revise');
  return <section aria-label={COPY.taskStatus} className="grid gap-2 border-t border-border py-2">
    <h4 className="text-[12px] font-medium text-primary">{COPY.taskStatus}</h4>
    <dl className="grid gap-1 break-words text-[12px] leading-5 text-secondary">
      {view.error || error ? <><dt className="font-medium text-primary">{COPY.taskError}</dt><dd>{COPY.safeError}</dd></> : null}
      {view.summary && view.summary !== selected?.reviewSummary ? <><dt className="font-medium text-primary">{COPY.taskSummary}</dt><dd>{view.summary}</dd></> : null}
      {view.unmet.length ? <><dt className="font-medium text-primary">{COPY.unmet}</dt><dd><ul className="list-disc pl-4">{view.unmet.map((text, index) => <li key={index}>{text}</li>)}</ul></dd></> : null}
      {reviewStatus ? <><dt className="font-medium text-primary">{COPY.reviewStatus}</dt><dd>{reviewStatus}</dd></> : null}
      {selected?.reviewSummary ? <><dt className="font-medium text-primary">{COPY.candidateCritique}</dt><dd>{hasEarlierGeneralImageCritique(selected, view) ? <p>{COPY.earlierDirectionReview}</p> : selected.review === 'accepted' && !isCurrentGeneralImageReview(selected, view) ? <p>{TASK_COPY.reviewOutdated}</p> : null}{selected.reviewSummary}</dd></> : null}
    </dl>
    {hasUnmetGeneralImageMethodRequirements(view) ? <p className="text-[12px] leading-5 text-secondary">{COPY.methodRequirementsUnmet}</p> : null}
    {guidance ? <div className="grid gap-1 rounded border border-border p-2 text-[12px] leading-5 text-secondary"><h5 className="font-medium text-primary">{COPY.nextStep}</h5><p>{guidance}</p></div> : null}
    {working && hasUnmetGeneralImageRequirements(view) ? <p className="text-[12px] leading-5 text-secondary">{COPY.workingResultPartial}</p> : null}
    {working ? <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11 w-fit`} disabled={view.imageVariantsPending || view.transitionPending || ['planning', 'experimenting', 'reviewing', 'publishing', 'held'].includes(view.phase)} onClick={() => onSelect(working.id)}>{COPY.viewWorking}</button> : null}
    {rejected.length ? <details><summary className="focus-ring flex min-h-11 cursor-pointer items-center text-[12px] font-medium text-primary">{COPY.rejectedCritiques}</summary><div className="grid gap-2">{rejected.map(candidate => <article key={candidate.id} className="grid gap-1 rounded border border-border p-2 text-[12px] leading-5 text-secondary"><h5 className="font-medium text-primary">{candidate.id}</h5><p>{candidate.summary}</p><p>{candidate.reviewSummary || TASK_COPY.modelRequestedChanges}</p>{hasEarlierGeneralImageCritique(candidate, view) ? <p>{COPY.earlierDirectionReview}</p> : null}</article>)}</div></details> : null}
  </section>;
}
