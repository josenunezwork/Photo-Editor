import { CircleCheck, CircleMinus, Clock, TriangleAlert, type LucideIcon } from 'lucide-react';

import { BusyMark } from '@/ui/automation/jobs/AutomationJobControlOutcome';
import { dimensionText } from '@/lib/shell/copyFormat';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';
import type { ExportRunRecord } from './exportWorkspaceModel';
import { exportBatchSavedSummary } from './exportBatchCopy';
import { EXPORT_WORKSPACE_COPY as COPY, exportActionLabel, exportRecoveryChoiceLabel } from './exportWorkspaceCopy';
import { EXPORT_FORMAT_SET_COPY, exportFileSettingSummary } from './exportFormatSetCopy';
import { EXPORT_SOURCE_REVIEW_COPY, exportReviewedSourceLabel } from './exportSourceReviewCopy';
import { exportByteLimitSummary } from './exportByteLimitCopy';
import type { ExportRemainingRevisionPlan } from './exportRemainingRevisionModel';
import { EXPORT_REMAINING_REVISION_COPY as REVISION_COPY, exportRemainingRevisionChange, exportRemainingRevisionSummary } from './exportRemainingRevisionCopy';

type ManifestStatusTone = 'done' | 'busy' | 'warn' | 'waiting' | 'skipped';
const STATUS_ICON: Record<Exclude<ManifestStatusTone, 'busy'>, { Icon: LucideIcon; className: string }> = {
  done: { Icon: CircleCheck, className: 'text-success' },
  warn: { Icon: TriangleAlert, className: 'text-warn' },
  waiting: { Icon: Clock, className: 'text-muted' },
  skipped: { Icon: CircleMinus, className: 'text-muted' },
};

/** The per-file status reads at a glance; the icon carries the same words as the line beside it. */
function ManifestStatus({ tone, label, prefix }: { tone: ManifestStatusTone; label: string; prefix: string }) {
  const icon = tone === 'busy' ? null : STATUS_ICON[tone];
  return <p className="flex items-center gap-1 text-secondary" data-export-file-status={tone}>
    <span className="inline-flex shrink-0" title={label}>{icon ? <icon.Icon aria-hidden="true" className={'h-3.5 w-3.5 ' + icon.className} /> : <BusyMark />}</span>
    <span>{prefix + label}</span>
  </p>;
}

export function ExportRunManifest({ run, stopRequested, recoveryDisabledReason, revision = null, onDecision }: {
  run: ExportRunRecord;
  stopRequested: boolean;
  recoveryDisabledReason: string | null;
  revision?: ExportRemainingRevisionPlan | null;
  onDecision: (index: number, decision: 'retry' | 'omit') => void;
}) {
  return (
    <section aria-description={COPY.manifestDetails} aria-label={COPY.manifestTitle} className="space-y-2 rounded-floating bg-control-fill p-3">
      {/* The selected/queued count is the footer's fact; the title does not repeat it. */}
      <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.manifestTitle}</h3>
      <p className="text-[11px] text-primary">{exportBatchSavedSummary(run.completed, run.total)}</p>
      <p className="text-[11px] leading-4 text-muted" title={COPY.manifestDetails}>{COPY.manifestHint}</p>
      <p className="break-words text-[11px] leading-4 text-secondary">{exportReviewedSourceLabel(run.source)}</p>
      {run.metadata ? <dl className="space-y-1 break-words text-[11px] text-secondary">
        {Object.entries(run.metadata).map(([name, value]) => value ? <div key={name}><dt className="font-medium capitalize">{name}</dt><dd className="whitespace-pre-wrap">{value}</dd></div> : null)}
      </dl> : <p className="text-[11px] text-muted">{COPY.noMetadata}</p>}
      {revision ? <div className="space-y-1 rounded-floating bg-accent-surface p-2.5 text-[11px] leading-4 text-secondary">
        <h4 className="font-semibold text-primary">{REVISION_COPY.title}</h4>
        <p>{exportRemainingRevisionSummary(revision.remainingCount, revision.changes.length)}</p>
        <p>{REVISION_COPY.hint}</p>
        {revision.changes.length === 0 ? <p>{REVISION_COPY.noEffectiveChange}</p> : null}
        {revision.blockedByUncertainty ? <p className="text-primary">{REVISION_COPY.uncertain}</p> : null}
      </div> : null}
      <ol className="space-y-1">
        {run.targets.map((target, index) => {
          const file = run.files[index]!;
          const change = revision?.changes.find((entry) => entry.index === index);
          const uncertain = file.hadUnconfirmedRequest && file.status !== 'download-requested';
          const [status, tone]: [string, ManifestStatusTone] = file.status === 'download-requested' ? [COPY.downloadRequested, 'done']
            : run.outcome === 'running' && index === run.activeIndex ? [stopRequested ? COPY.stopping : COPY.encoding, 'busy']
              : file.status === 'request-unconfirmed' ? [COPY.unconfirmed, 'warn']
                : run.outcome === 'running' && file.decision !== 'omit' ? [COPY.waiting, 'waiting'] : [COPY.notRequested, 'skipped'];
          return <li className="rounded bg-elevated p-2 text-[11px] leading-4" key={index}>
            <p className="break-all text-primary">{file.fileName}</p>
            <p className="text-secondary">{COPY.planned}: {dimensionText(target.width, target.height)}</p>
            <p className="font-medium text-secondary">{file.status === 'download-requested' || file.decision === 'omit'
              ? REVISION_COPY.historicalSettings : REVISION_COPY.currentSettings}</p>
            <p className="text-secondary">{exportFileSettingSummary(run.scope, target)}</p>
            <p className="text-secondary">{target.metadata ? EXPORT_FORMAT_SET_COPY.metadataIncluded : COPY.noMetadata}</p>
            <p className="text-secondary">{exportByteLimitSummary(target.maxBytes)}</p>
            {change ? <p className="text-primary">{REVISION_COPY.proposal}: {exportRemainingRevisionChange(change)}</p> : null}
            <ManifestStatus label={status} prefix={file.hadUnconfirmedRequest && file.status === 'not-requested' ? COPY.latestAttempt + ': ' : ''} tone={tone} />
            {file.reason ? <p className="break-words text-primary">{file.sourceChanged ? EXPORT_SOURCE_REVIEW_COPY.stopped : file.reason}</p> : null}
            {file.hadUnconfirmedRequest ? <p className="text-secondary">{COPY.earlierUnconfirmed}</p> : null}
            {uncertain ? <div className="mt-2 space-y-2">
              <p className="text-primary">{COPY.uncertainHint}</p>
              <div className="flex flex-wrap gap-2">
                {(['retry', 'omit'] as const).map((decision) => {
                  const label = decision === 'retry' ? COPY.retryFile : COPY.omitFile;
                  return <button
                    key={decision} type="button" aria-pressed={file.decision === decision}
                    aria-label={exportActionLabel(exportRecoveryChoiceLabel(label, file.fileName), recoveryDisabledReason)}
                    disabled={recoveryDisabledReason !== null}
                    className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded bg-control-fill px-2.5 text-[12px] font-medium text-primary transition-colors hover:bg-control-fill-hover aria-pressed:bg-accent-surface aria-pressed:shadow-[inset_0_0_0_1.5px_var(--accent)] disabled:cursor-not-allowed disabled:opacity-40`}
                    onClick={() => onDecision(index, decision)}
                  >{label}</button>;
                })}
              </div>
              {file.decision ? <p className="text-primary">{file.decision === 'retry' ? COPY.retryChosen : COPY.omitChosen}</p> : null}
              <p className="text-secondary">{COPY.decisionHint}</p>
            </div> : null}
          </li>;
        })}
      </ol>
      {run.outcome === 'source-changed' ? <p className="text-[11px] leading-4 text-primary">{EXPORT_SOURCE_REVIEW_COPY.stopped}</p> : null}
    </section>
  );
}
