import { useMemo } from 'react';
import { describeMethodResultNotes } from '@/lib/automation/generalImage/methodBrandMarks';
import { methodSampleTrialView } from '@/lib/automation/generalImage/methodSampleProof';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { Size } from '@/lib/marketplace/types';
import type { ProjectSampleTrial } from './projectMethodFlow';
import { isMuchSmallerProjectMethodResult } from './projectMethodSizing';
import { formatMethodResultCardMarks, PROJECT_METHODS_COPY as COPY, projectMethodSampleCheckText } from './projectMethodsCopy';
import { prepareMethodComparison, ProjectMethodComparison } from './ProjectMethodComparison';
import { BUTTON, PRIMARY, TOGGLE } from './projectMethodsStyles';

export function ProjectMethodSampleCard({ trial, photo: ref, targetSize, accepted, rejected, busy, onAccept, onReject, onReplace, fix, previousSettings }: {
  readonly trial: ProjectSampleTrial; readonly photo: LibraryDocumentRef | undefined; readonly accepted: boolean; readonly rejected: boolean; readonly busy: boolean;
  readonly targetSize?: Size;
  readonly fix?: { readonly label: string; readonly retry: () => void };
  readonly previousSettings?: boolean;
  readonly onAccept: () => void; readonly onReject: () => void; readonly onReplace: () => void;
}) {
  const title = ref?.title ?? trial.refId;
  const view = trial.trial ? methodSampleTrialView(trial.trial) : null;
  const result = trial.trial?.result;
  const candidate = result?.status === 'checks-passed' ? result.candidate : result?.draft;
  const checks = view?.checks ?? [];
  const issues = checks.filter(check => check.status === 'fail' || (candidate && check.status === 'unavailable'));
  const checkedAll = checks.length > 0 && checks.every(check => check.status === 'pass');
  const reason = fix ? COPY.sampleWouldEnlarge : trial.reason ?? COPY.noSampleResult;
  const passed = result?.status === 'checks-passed';
  const markNotFound = result?.status === 'needs-check' && Boolean(result.receipt?.failures?.includes('mark-not-found'));
  const markNotCheckedReason = result?.receipt?.markNotCheckedReason ?? null;
  const cardMarks = passed
    ? formatMethodResultCardMarks(describeMethodResultNotes(result.receipt.derived))
    : markNotFound || markNotCheckedReason
      ? formatMethodResultCardMarks({ markNotFound, markNotCheckedReason })
      : null;
  const cardNotes = cardMarks && cardMarks.visible.length ? cardMarks.visible.join(' · ') : null;
  const extraCardDetails = cardMarks ? [...cardMarks.overflow, ...cardMarks.details] : [];
  const bounds = passed ? result.receipt.measurements?.sourceBounds : undefined;
  const comparison = useMemo(() => candidate ? prepareMethodComparison(candidate, 512, bounds, passed) : null, [candidate, bounds, passed]);
  const original = trial.witness ?? ref;
  const larger = original && targetSize && (targetSize.width > original.width || targetSize.height > original.height);
  const smaller = original && targetSize && !larger && isMuchSmallerProjectMethodResult(original, targetSize);
  return <li className="grid min-w-0 grid-cols-1 content-start gap-2 rounded border border-border bg-panel-raised p-3" data-project-method-sample={trial.refId}
    data-project-method-sample-state={previousSettings ? 'previous-settings' : accepted ? 'accepted' : rejected ? 'rejected' : passed ? 'checks-passed' : 'needs-check'}>
    <ProjectMethodComparison afterFallback={COPY.noSampleResult} comparison={comparison} thumbnail={ref?.thumbnail} title={title} />
    {cardNotes ? <p className="text-[11px] text-secondary" data-project-method-card-notes="true">{cardNotes}</p> : null}
    {larger ? <p className="text-[11px] text-secondary">{COPY.largerThanOriginal(original.width, original.height)}
      {candidate ? ` ${COPY.largerCanvasPadding}` : ''}</p> : null}
    {smaller ? <p className="text-[11px] text-secondary">{COPY.smallerThanOriginal(original.width, original.height, targetSize.width, targetSize.height)}</p> : null}
    {checkedAll ? <details className="text-[11px] text-secondary" data-project-method-card-details={extraCardDetails.length ? 'true' : undefined}>
      <summary className="focus-ring w-fit cursor-pointer">{COPY.checksPassed(checks.length)}</summary>
      <ul className="mt-1 grid gap-1 pl-3">
        {extraCardDetails.map(detail => <li key={detail}>{detail}</li>)}
        {checks.map(check => <li key={check.metric}>{COPY.checkPassed(check.label)}</li>)}
      </ul>
    </details> : extraCardDetails.length ? <details className="text-[11px] text-secondary" data-project-method-card-details="true">
      <summary className="focus-ring w-fit cursor-pointer">{COPY.cardDetails}</summary>
      <ul className="mt-1 grid gap-1 pl-3">
        {extraCardDetails.map(detail => <li key={detail}>{detail}</li>)}
      </ul>
    </details> : null}
    {issues.length ? <ul className="grid gap-1 text-[12px] text-primary" data-project-method-sample-reason="true">
      {issues.map(check => <li key={check.metric}>{projectMethodSampleCheckText(check.metric, check.label, check.status === 'fail' ? 'fail' : 'unavailable')}</li>)}
    </ul> : !passed ? <p className="text-[12px] text-primary" data-project-method-sample-reason="true">{reason}</p> : null}
    {previousSettings ? <p className="text-[11px] text-secondary">{COPY.previousSampleSettings}</p> : passed ? <div className="flex flex-wrap items-center gap-2">
      <button aria-pressed={accepted} className={accepted ? TOGGLE : PRIMARY} disabled={busy} onClick={onAccept} type="button">{accepted ? COPY.accepted : COPY.accept}</button>
      <button aria-pressed={rejected} className={TOGGLE} disabled={busy} onClick={onReject} type="button">{rejected ? COPY.rejected : COPY.reject}</button>
      {rejected ? <><span className="text-[11px] text-secondary">{COPY.rejectedHelp}</span>
        <button className={BUTTON} disabled={busy} onClick={onReplace} type="button">{COPY.replace}</button></> : null}
    </div> : <div className="flex flex-wrap gap-2">
      {fix ? <button className={PRIMARY} disabled={busy} onClick={fix.retry} type="button">{fix.label}</button> : null}
      <button className={BUTTON} disabled={busy} onClick={onReplace} type="button">{COPY.replace}</button>
    </div>}
  </li>;
}
