import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { AskStatusGlyph } from '@/ui/primitives/askStatusGlyphs';
import { GENERAL_IMAGE_RECOVERY_COPY as COPY } from './generalImageRecoveryCopy';
import { GENERAL_IMAGE_COPY as TASK_COPY } from './generalImageCopy';
import { generalImagePlainNote } from './generalImagePlainNotes';
import { currentGeneralImageWorkingResult, generalImageFailureCause, generalImageRecoveryGuidance, hasEarlierGeneralImageCritique, hasUnmetGeneralImageRequirements, generalImageRecoveryReview, hasUnmetGeneralImageMethodRequirements, isCurrentGeneralImageReview } from './generalImageRecoveryContext';

export function GeneralImageRequestContext({ view }: Readonly<{ view: GeneralImageTaskView }>) {
  const working = currentGeneralImageWorkingResult(view);
  const plainUnmet = view.unmet.flatMap(text => generalImagePlainNote(text) ?? []);
  return <dl className="grid gap-1 break-words text-[12px] leading-5 text-secondary">
    <dt className="font-medium text-primary">{COPY.submittedGoal}</dt><dd>{view.goal}</dd>
    <dt className="font-medium text-primary">{COPY.workingResult}</dt><dd>{working?.summary ?? COPY.noWorkingResult}{working && hasUnmetGeneralImageRequirements(view) ? <p>{COPY.workingResultPartial}</p> : null}</dd>
    {plainUnmet.length ? <><dt className="font-medium text-primary">{COPY.unmet}</dt><dd><ul className="list-disc pl-4">{plainUnmet.map((text, index) => <li key={index}>{text}</li>)}</ul></dd></> : null}
  </dl>;
}

/**
 * The request's status: what failed in one sentence, then the next step, then the evidence. Blockers and candidate
 * critiques keep separate labels because they describe different evidence. The region is named for assistive
 * technology; it has no visible heading.
 */
export function GeneralImageRecovery({ view, selected, error, onSelect, canRetry = false }: Readonly<{
  view: GeneralImageTaskView; selected: GeneralImageCandidate | null; error: string | null;
  onSelect: (candidateId: string) => void;
  /** Whether the panel offers Try Again, so the next step names only a button that is there. */
  canRetry?: boolean;
}>) {
  const working = currentGeneralImageWorkingResult(view);
  const guidance = generalImageRecoveryGuidance(view, canRetry);
  // Closed sentences only: a failed request names its recorded terminal reason; any other blocker says an action did
  // not go through. Neither forwards error text.
  const cause = generalImageFailureCause(view) ?? (view.error || error ? COPY.safeError : null);
  // The controller records a refused turn's sentence as the summary and as an unmet item; it is said once, as the cause.
  // Scene-model and measurement wording stays in the diagnostic; a known internal sentence is said plainly.
  const plainSummary = generalImagePlainNote(view.summary);
  const summary = plainSummary && view.summary !== selected?.reviewSummary && view.summary !== cause ? plainSummary : null;
  const unmet = view.unmet.filter(text => text !== cause && text !== view.summary).flatMap(text => generalImagePlainNote(text) ?? []).filter(text => text !== summary);
  const reviewStatus = generalImageRecoveryReview(selected, view);
  const rejected = view.candidates.filter(candidate => candidate.review === 'rejected' || candidate.review === 'revise');
  // One surface: the status sits flat in Details, with dividers instead of boxes inside it.
  return <section aria-label={COPY.taskStatus} className="grid gap-2 py-2">
    {cause ? <p className="break-words text-[13px] font-medium leading-5 text-primary">{cause}</p> : null}
    {guidance ? <p className="break-words text-[12px] leading-4 text-primary">{guidance}</p> : null}
    <dl className="grid gap-1 break-words text-[12px] leading-4 text-secondary">
      {summary ? <><dt className="text-[11px] leading-4 text-secondary">{COPY.taskSummary}</dt><dd>{summary}</dd></> : null}
      {unmet.length ? <><dt className="text-[11px] leading-4 text-secondary">{COPY.unmet}</dt><dd><ul role="list" className="grid gap-1">{unmet.map((text, index) => <li key={index} className="flex items-start gap-1.5"><AskStatusGlyph state="open" size={12} className="mt-0.5 shrink-0 text-muted" />{text}</li>)}</ul></dd></> : null}
      {reviewStatus ? <><dt className="text-[11px] leading-4 text-secondary">{COPY.reviewStatus}</dt><dd>{reviewStatus}</dd></> : null}
      {selected?.reviewSummary ? <><dt className="text-[11px] leading-4 text-secondary">{COPY.candidateCritique}</dt><dd>{hasEarlierGeneralImageCritique(selected, view) ? <p>{COPY.earlierDirectionReview}</p> : selected.review === 'accepted' && !isCurrentGeneralImageReview(selected, view) ? <p>{TASK_COPY.reviewOutdated}</p> : null}{selected.reviewSummary}</dd></> : null}
    </dl>
    {hasUnmetGeneralImageMethodRequirements(view) ? <p className="text-[12px] leading-4 text-secondary">{COPY.methodRequirementsUnmet}</p> : null}
    {working && hasUnmetGeneralImageRequirements(view) ? <p className="text-[12px] leading-4 text-secondary">{COPY.workingResultPartial}</p> : null}
    {working ? <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={view.imageVariantsPending || view.transitionPending || ['planning', 'experimenting', 'reviewing', 'publishing', 'held'].includes(view.phase)} onClick={() => onSelect(working.id)}>{COPY.viewWorking}</button> : null}
    {rejected.length ? <details><summary className="focus-ring flex min-h-7 cursor-pointer items-center rounded px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill [@media(pointer:coarse)]:min-h-11">{COPY.rejectedCritiques}</summary><div className="grid gap-2">{rejected.map(candidate => <article key={candidate.id} className="grid gap-1 border-t border-border pt-2 text-[12px] leading-4 text-secondary"><h5 className="font-medium text-primary">{candidate.id}</h5><p>{candidate.summary}</p><p>{candidate.reviewSummary || TASK_COPY.resultNeedsChanges}</p>{hasEarlierGeneralImageCritique(candidate, view) ? <p>{COPY.earlierDirectionReview}</p> : null}</article>)}</div></details> : null}
  </section>;
}
