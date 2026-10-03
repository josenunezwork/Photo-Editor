import { dimensionText } from '@/lib/shell/copyFormat';
import type { ExportRunRecord } from './exportWorkspaceModel';
import { EXPORT_WORKSPACE_COPY as COPY, exportManifestCount, exportSettingSummary } from './exportWorkspaceCopy';
import { EXPORT_SOURCE_REVIEW_COPY, exportReviewedSourceLabel } from './exportSourceReviewCopy';

export function ExportRunManifest({ run, stopRequested }: { run: ExportRunRecord; stopRequested: boolean }) {
  return (
    <section aria-label={COPY.manifestTitle} className="space-y-2 rounded border border-accent-muted bg-panel p-3">
      <h3 className="text-[12px] font-semibold text-primary">{COPY.manifestTitle} · {exportManifestCount(run.total)}</h3>
      <p className="text-[10px] leading-4 text-muted">{COPY.manifestHint}</p>
      <p className="break-words text-[10px] leading-4 text-secondary">{exportReviewedSourceLabel(run.source)}</p>
      <p className="text-[10px] leading-4 text-secondary">{exportSettingSummary(run.scope, run.format, run.background, run.quality, run.bitDepth)}</p>
      {run.metadata ? <dl className="space-y-1 break-words text-[10px] text-secondary">
        {Object.entries(run.metadata).map(([name, value]) => value ? <div key={name}><dt className="font-medium capitalize">{name}</dt><dd className="whitespace-pre-wrap">{value}</dd></div> : null)}
      </dl> : <p className="text-[10px] text-muted">{COPY.noMetadata}</p>}
      <ol className="space-y-1">
        {run.targets.map((target, index) => {
          const status = index < run.completed ? COPY.downloadRequested
            : run.outcome === 'running' ? index === run.completed ? stopRequested ? COPY.stopping : COPY.encoding : COPY.waiting
              : run.outcome === 'failed' ? index === run.completed ? COPY.unconfirmed : COPY.notAttempted
                : COPY.notRequested;
          return <li className="rounded border border-border bg-input p-2 text-[10px] leading-4" key={index}>
            <p className="break-all text-primary">{target.fileName}</p>
            <p className="text-secondary">{COPY.planned}: {dimensionText(target.width, target.height)}</p>
            <p className="text-secondary">{status}</p>
          </li>;
        })}
      </ol>
      {run.outcome === 'failed' ? <p className="text-[10px] leading-4 text-primary">{COPY.uncertainHint}</p> : null}
      {run.outcome === 'source-changed' ? <p className="text-[10px] leading-4 text-primary">{EXPORT_SOURCE_REVIEW_COPY.stopped}</p> : null}
    </section>
  );
}
