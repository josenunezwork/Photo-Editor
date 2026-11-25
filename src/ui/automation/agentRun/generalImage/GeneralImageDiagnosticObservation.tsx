import { useState } from 'react';
import type { GeneralImageDiagnosticRasterRecord, GeneralImageDiagnosticRasterPreviewPair } from '@/lib/automation/generalImage/diagnosticRasterTypes';
import type { GeneralImagePreview, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { generalImageProgramFindingCopy } from './generalImageCopy';
import { GENERAL_IMAGE_DIAGNOSTIC_COPY as COPY } from './generalImageDiagnosticCopy';

const ENDED_PHASES = new Set<GeneralImageTaskView['phase']>(['idle', 'ready', 'partial', 'unsupported', 'stopped', 'expired', 'failed', 'published']);

function matchesCrop(preview: GeneralImagePreview, record: GeneralImageDiagnosticRasterRecord): boolean {
  const crop = preview.crop;
  return preview.dataUrl.startsWith('data:image/png;base64,')
    && preview.width === record.width && preview.height === record.height
    && crop !== undefined && crop.x === record.rect.x && crop.y === record.rect.y
    && crop.width === record.rect.width && crop.height === record.rect.height
    && crop.sourceWidth === record.sourceWidth && crop.sourceHeight === record.sourceHeight;
}

/** Displays controller-issued evidence only; it neither regenerates missing crops nor grants candidate authority. */
export function GeneralImageDiagnosticObservation({ view }: Readonly<{ view: GeneralImageTaskView }>) {
  if (ENDED_PHASES.has(view.phase)) return null;
  const records = (view.diagnosticRasters ?? []).filter(record => record.taskId === view.taskId && record.intentEpoch === view.intentRevision);
  if (!records.length) return null;
  return <section aria-label={COPY.title} className="grid min-w-0 gap-2 border-t border-border pt-2">
    <h4 className="text-[12px] font-medium text-primary">{COPY.title}</h4>
    <p className="text-[11px] leading-4 text-secondary">{COPY.meaning}</p>
    <p className="text-[11px] leading-4 text-secondary">{COPY.viewing}</p>
    {records.map((record, index) => <DiagnosticFinding key={`${record.taskId}-${record.intentEpoch}-${record.id}-${record.rasterDigest}`} record={record} ordinal={index + 1}
      source={view.source} pair={view.diagnosticRasterPreviews?.find(pair => pair.id === record.id)} />)}
  </section>;
}

function DiagnosticFinding({ record, ordinal, source, pair }: Readonly<{
  record: GeneralImageDiagnosticRasterRecord;
  ordinal: number;
  source: GeneralImageTaskView['source'];
  pair: GeneralImageDiagnosticRasterPreviewPair | undefined;
}>) {
  const [fit, setFit] = useState(true);
  const map = pair?.map.role === 'diagnostic' && pair.map.assetId === record.id && matchesCrop(pair.map, record) ? pair.map : null;
  const original = source && source.width === record.sourceWidth && source.height === record.sourceHeight
    && pair?.source?.role === 'source' && pair.source.assetId === source.id && matchesCrop(pair.source, record) ? pair.source : null;
  return <details className="min-w-0 rounded border border-border bg-panel-raised px-2">
    <summary className="focus-ring min-h-11 cursor-pointer rounded py-2 text-[12px] font-medium text-primary">{COPY.finding(ordinal)}</summary>
    <div className="grid min-w-0 gap-2 pb-2 text-[11px] leading-4 text-secondary">
      <dl className="grid gap-1"><dt className="text-primary">{COPY.toolLabel}</dt><dd className="whitespace-pre-wrap break-words">{record.label}</dd>
        <dt className="text-primary">{COPY.encoding}</dt><dd className="whitespace-pre-wrap break-words">{record.encoding}</dd></dl>
      <p>{COPY.sourceDimensions(record.sourceWidth, record.sourceHeight)}</p>
      <p>{COPY.crop(record.rect.x, record.rect.y, record.width, record.height)}</p>
      <label className="flex min-h-11 w-fit items-center gap-2 text-[12px] text-primary"><input className="focus-ring" type="checkbox" checked={fit} onChange={event => setFit(event.target.checked)} />{COPY.fit}</label>
      <p>{COPY.resolution}</p>
      <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
        <DiagnosticImage preview={original} label={COPY.source} unavailable={COPY.sourceUnavailable} fit={fit} />
        <DiagnosticImage preview={map} label={COPY.map} unavailable={COPY.mapUnavailable} fit={fit} />
      </div>
      <p>{COPY.reportMeaning}</p>
      <dl className="grid gap-1"><dt className="text-primary">{COPY.report}</dt><dd className="whitespace-pre-wrap break-words">{generalImageProgramFindingCopy(record.report.summary, record.report.measurements)}</dd></dl>
      <details><summary className="focus-ring min-h-11 cursor-pointer rounded py-2 text-primary">{COPY.provenance}</summary>
        <dl className="grid gap-1 break-all">
          <dt className="text-primary">{COPY.task}</dt><dd>{record.taskId}</dd>
          <dt className="text-primary">{COPY.intent}</dt><dd>{record.intentEpoch}</dd>
          <dt className="text-primary">{COPY.diagnosticId}</dt><dd>{record.id}</dd>
          <dt className="text-primary">{COPY.sourceDigest}</dt><dd>{record.sourceDigest}</dd>
          <dt className="text-primary">{COPY.permissionDigest}</dt><dd>{record.permissionDigest ?? COPY.noPermission}</dd>
          <dt className="text-primary">{COPY.rasterDigest}</dt><dd>{record.rasterDigest}</dd>
        </dl>
      </details>
    </div>
  </details>;
}

function DiagnosticImage({ preview, label, unavailable, fit }: Readonly<{ preview: GeneralImagePreview | null; label: string; unavailable: string; fit: boolean }>) {
  const [failed, setFailed] = useState<GeneralImagePreview | null>(null);
  return <figure className="grid min-w-0 content-start gap-1"><figcaption className="text-[12px] text-primary">{label}</figcaption>
    {preview && failed !== preview ? <div className="max-w-full overflow-auto"><img src={preview.dataUrl} alt={label} width={preview.width} height={preview.height}
      className={fit ? 'h-auto max-w-full' : 'max-w-none'} style={fit ? undefined : { width: preview.width, height: preview.height }}
      onError={() => setFailed(preview)} onLoad={event => { if (event.currentTarget.naturalWidth !== preview.width || event.currentTarget.naturalHeight !== preview.height) setFailed(preview); }} /></div>
      : <p>{unavailable}</p>}
  </figure>;
}
