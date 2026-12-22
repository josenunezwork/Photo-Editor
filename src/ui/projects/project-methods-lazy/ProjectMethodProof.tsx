import { useId, useMemo, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { describeMethodResultNotes } from '@/lib/automation/generalImage/methodBrandMarks';
import { methodSampleTrialView } from '@/lib/automation/generalImage/methodSampleProof';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { Size } from '@/lib/marketplace/types';
import type { CapabilityMaskPreviewResult } from './projectMethodCapabilityMaskPreview';
import type { ProjectSampleTrial } from './projectMethodFlow';
import { isMuchSmallerProjectMethodResult } from './projectMethodSizing';
import { formatMethodResultCardMarks, PROJECT_METHODS_COPY as COPY, projectMethodSampleCheckText } from './projectMethodsCopy';
import { prepareMethodComparison, ProjectMethodComparison } from './ProjectMethodComparison';
import { ProjectMethodMaskLegend } from './ProjectMethodMaskLegend';
import { BUTTON, GHOST_TOGGLE, TINTED } from './projectMethodsStyles';
import { RgbaView } from './RgbaView';
import { hasNativeSamplePixels, ProjectMethodSampleInspector } from './ProjectMethodSampleInspector';

export interface ProjectMethodSampleMaskInspector {
  readonly toggleLabel: string;
  readonly includeProductOverlap: boolean;
  readonly loadMask: () => Promise<CapabilityMaskPreviewResult | null>;
}

export function ProjectMethodSampleCard({ trial, photo: ref, targetSize, accepted, rejected, busy, onAccept, onReject, onReplace, replaceLabel = COPY.replace, fix, substitute, previousSettings, maskInspector }: {
  readonly trial: ProjectSampleTrial; readonly photo: LibraryDocumentRef | undefined; readonly accepted: boolean; readonly rejected: boolean; readonly busy: boolean;
  readonly targetSize?: Size;
  readonly fix?: { readonly label: string; readonly retry: () => void; readonly reason?: string; readonly help?: string };
  readonly substitute?: { readonly label: string; readonly retry?: () => void };
  readonly previousSettings?: boolean;
  readonly maskInspector?: ProjectMethodSampleMaskInspector;
  readonly onAccept: (button: HTMLButtonElement) => void; readonly onReject: () => void;
  readonly onReplace?: () => void; readonly replaceLabel?: string;
}) {
  const fixHelpId = useId();
  const [maskView, setMaskView] = useState<'original' | 'mask'>('original');
  const [maskState, setMaskState] = useState<
    | { readonly status: 'idle' }
    | { readonly status: 'loading' }
    | { readonly status: 'ready'; readonly preview: CapabilityMaskPreviewResult }
    | { readonly status: 'unavailable' }
  >({ status: 'idle' });
  const title = ref?.title ?? trial.refId;
  const view = trial.trial ? methodSampleTrialView(trial.trial) : null;
  const result = trial.trial?.result;
  const candidate = result?.status === 'checks-passed' ? result.candidate : result?.draft;
  const checks = view?.checks ?? [];
  const issues = checks.filter(check => check.status === 'fail' || (candidate && check.status === 'unavailable'));
  const checkedAll = checks.length > 0 && checks.every(check => check.status === 'pass');
  const reason = fix?.reason ?? trial.reason ?? COPY.noSampleResult;
  const passed = result?.status === 'checks-passed';
  const markNotFound = result?.status === 'needs-check' && Boolean(result.receipt?.failures?.includes('mark-not-found'));
  const markNotCheckedReason = result?.receipt?.markNotCheckedReason ?? null;
  const cardMarks = passed
    ? formatMethodResultCardMarks({
        ...describeMethodResultNotes(result.receipt.derived),
        appliedCapabilities: result.receipt.appliedCapabilities,
      })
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
  // Inspect is offered only for a passing sample whose full-size result is already in memory. The open view is
  // tied to that exact candidate, so a retry or replacement closes it before paint.
  const inspectable = passed && hasNativeSamplePixels(candidate) ? candidate : null;
  const [inspecting, setInspecting] = useState<typeof candidate | null>(null);
  if (inspecting && inspecting !== inspectable) setInspecting(null);
  const inspectOpener = useRef<HTMLButtonElement | null>(null);
  const openInspector = inspectable ? (opener: HTMLButtonElement) => { inspectOpener.current = opener; setInspecting(inspectable); } : undefined;
  const replaceButton = onReplace ? <button className={BUTTON} disabled={busy} onClick={onReplace} type="button">{replaceLabel}</button> : null;

  const openMaskView = () => {
    setMaskView('mask');
    if (!maskInspector || maskState.status === 'loading' || maskState.status === 'ready') return;
    setMaskState({ status: 'loading' });
    void maskInspector.loadMask()
      .then(preview => setMaskState(preview ? { status: 'ready', preview } : { status: 'unavailable' }))
      .catch(() => setMaskState({ status: 'unavailable' }));
  };

  // The verdict reads from across the grid: a thin accent ring marks the samples that count towards Save Look.
  return <li className={`grid min-w-0 grid-cols-1 content-start gap-2 rounded bg-panel-raised p-3 ${accepted && !previousSettings ? 'ring-1 ring-accent' : ''}`} data-project-method-sample={trial.refId}
    data-project-method-sample-state={previousSettings ? 'previous-settings' : accepted ? 'accepted' : rejected ? 'rejected' : passed ? 'checks-passed' : 'needs-check'}>
    {!passed && maskInspector ? (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[12px] font-medium text-primary" title={title}>{title}</span>
        <div aria-label={COPY.viewLabel(title)} className="flex shrink-0 items-center gap-1" data-project-method-mask-toggle={trial.refId} role="group">
          <button
            aria-pressed={maskView === 'original'}
            className="btn btn-ghost focus-ring mo-press min-h-6 rounded px-2 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary aria-pressed:bg-accent-surface-strong aria-pressed:text-primary"
            onClick={() => setMaskView('original')}
            type="button"
          >
            {COPY.cardMaskViewOriginal}
          </button>
          <button
            aria-pressed={maskView === 'mask'}
            className="btn btn-ghost focus-ring mo-press min-h-6 rounded px-2 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary aria-pressed:bg-accent-surface-strong aria-pressed:text-primary"
            onClick={openMaskView}
            type="button"
          >
            {maskInspector.toggleLabel}
          </button>
        </div>
      </div>
    ) : null}
    {!passed && maskInspector && maskView === 'mask' ? (
      <figure className="grid min-w-0 grid-cols-1 gap-1" data-project-method-mask-frame={trial.refId}>
        <div className="flex h-36 items-center justify-center overflow-hidden rounded bg-inset">
          {maskState.status === 'ready' ? (
            <RgbaView className="max-h-full max-w-full object-contain" label={`${title} ${maskInspector.toggleLabel}`} pixels={maskState.preview.pixels} />
          ) : (
            <span className="px-2 text-center text-[11px] text-secondary" role="status">
              {maskState.status === 'unavailable' ? COPY.cardMaskUnavailable : COPY.cardMaskLoading}
            </span>
          )}
        </div>
        {maskState.status === 'ready' ? (
          <ProjectMethodMaskLegend
            photoId={trial.refId}
            showOverlap={maskInspector.includeProductOverlap || maskState.preview.hasProductOverlap}
          />
        ) : null}
      </figure>
    ) : (
      <ProjectMethodComparison afterFallback={COPY.noSampleResult} comparison={comparison} onInspect={openInspector} thumbnail={ref?.thumbnail} title={title} />
    )}
    {inspecting && inspecting === inspectable ? <ProjectMethodSampleInspector candidate={inspecting} onClose={() => setInspecting(null)}
      returnFocus={() => inspectOpener.current?.isConnected ? inspectOpener.current : null} title={title} /> : null}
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
      <button aria-pressed={accepted} className={`${TINTED} aria-pressed:bg-accent-surface-strong aria-pressed:text-primary`} disabled={busy} onClick={event => onAccept(event.currentTarget)} type="button">
        {accepted ? <Check aria-hidden="true" className="h-3.5 w-3.5" /> : null}{accepted ? COPY.accepted : COPY.accept}</button>
      <button aria-pressed={rejected} className={GHOST_TOGGLE} disabled={busy} onClick={onReject} type="button">{rejected ? COPY.rejected : COPY.reject}</button>
      {rejected ? replaceButton : null}
    </div> : <>
      {substitute && !substitute.retry ? <p className="text-[11px] text-secondary" role="status">{substitute.label}</p> : null}
      {fix?.help ? <p className="text-[11px] text-secondary" id={fixHelpId}>{fix.help}</p> : null}
      {substitute?.retry || fix || replaceButton ? <div className="flex flex-wrap gap-2">
        {substitute?.retry ? <button className={`${TINTED} min-w-0 max-w-full whitespace-normal break-words`} disabled={busy} onClick={substitute.retry} type="button">{substitute.label}</button> : null}
        {fix ? <button aria-describedby={fix.help ? fixHelpId : undefined} className={substitute?.retry ? BUTTON : TINTED} disabled={busy} onClick={fix.retry} type="button">{fix.label}</button> : null}
        {replaceButton}
      </div> : null}
    </>}
  </li>;
}
