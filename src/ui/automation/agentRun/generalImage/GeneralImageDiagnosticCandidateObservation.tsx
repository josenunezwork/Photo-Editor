import { useState } from 'react';
import type { GeneralImageDiagnosticCandidateRecord, GeneralImageDiagnosticCandidatePreviewTriplet, GeneralImageDiagnosticCandidateTarget } from '@/lib/automation/generalImage/diagnosticCandidateTypes';
import type { GeneralImagePreview, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { generalImageProgramFindingCopy } from './generalImageCopy';
import { GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_COPY as COPY } from './generalImageDiagnosticCandidateCopy';

const TERMINAL_PHASES = new Set<GeneralImageTaskView['phase']>(['idle', 'stopped', 'expired', 'failed', 'published']);

function matchesTarget(record: GeneralImageDiagnosticCandidateRecord, target: GeneralImageDiagnosticCandidateTarget | null | undefined): boolean {
  const basis = record.basis;
  return target !== null && target !== undefined && basis.outputId === target.outputId
    && basis.scopeDigest === target.scopeDigest && basis.observationRevision === target.observationRevision
    && basis.observedPixelDigest === target.observedPixelDigest && basis.observedPngDigest === target.observedPngDigest
    && record.sourceWidth === target.width && record.sourceHeight === target.height;
}

function matchesCrop(preview: GeneralImagePreview, record: GeneralImageDiagnosticCandidateRecord): boolean {
  const crop = preview.crop;
  return preview.dataUrl.startsWith('data:image/png;base64,')
    && preview.width === record.width && preview.height === record.height
    && crop !== undefined && crop.x === record.rect.x && crop.y === record.rect.y
    && crop.width === record.rect.width && crop.height === record.rect.height
    && crop.sourceWidth === record.sourceWidth && crop.sourceHeight === record.sourceHeight;
}

/** Read-only observation identity is independent of acceptance; the controller retires finished or disconnected tasks. */
export function GeneralImageDiagnosticCandidateObservation({ view }: Readonly<{ view: GeneralImageTaskView }>) {
  if (TERMINAL_PHASES.has(view.phase)) return null;
  const currentTask = (view.diagnosticCandidates ?? []).filter(record => record.taskId === view.taskId && record.intentEpoch === view.intentRevision);
  if (!currentTask.length) return null;
  const records = currentTask.filter(record => matchesTarget(record, view.diagnosticCandidateTarget));
  return <section aria-label={COPY.title} className="grid min-w-0 gap-2 border-t border-border pt-2">
    <h4 className="text-[12px] font-medium text-primary">{COPY.title}</h4>
    <p className="text-[11px] leading-4 text-secondary">{COPY.meaning}</p>
    <p className="text-[11px] leading-4 text-secondary">{COPY.viewing}</p>
    {records.length < currentTask.length ? <p className="text-[11px] leading-4 text-secondary">{COPY.stale}</p> : null}
    {records.map((record, index) => <DiagnosticTriplet key={`${record.taskId}-${record.intentEpoch}-${record.id}-${record.basis.observationRevision}-${record.rasterDigest}`}
      record={record} ordinal={index + 1} source={view.source}
      triplet={view.diagnosticCandidatePreviews?.find(triplet => triplet.recordId === record.id && triplet.basisId === record.basis.basisId)} />)}
  </section>;
}

function DiagnosticTriplet({ record, ordinal, source, triplet }: Readonly<{
  record: GeneralImageDiagnosticCandidateRecord;
  ordinal: number;
  source: GeneralImageTaskView['source'];
  triplet: GeneralImageDiagnosticCandidatePreviewTriplet | undefined;
}>) {
  const [fit, setFit] = useState(true);
  const original = source && source.width === record.sourceWidth && source.height === record.sourceHeight
    && triplet?.original.role === 'source' && triplet.original.assetId === source.id && matchesCrop(triplet.original, record) ? triplet.original : null;
  const observed = triplet?.observed.role === 'diagnostic-output' && triplet.observed.assetId === record.basis.basisId
    && matchesCrop(triplet.observed, record) ? triplet.observed : null;
  const map = triplet?.map.role === 'diagnostic-map' && triplet.map.assetId === record.id && matchesCrop(triplet.map, record) ? triplet.map : null;
  return <details className="min-w-0 rounded border border-border bg-panel-raised px-2">
    <summary className="focus-ring min-h-11 cursor-pointer rounded py-2 text-[12px] font-medium text-primary">{COPY.finding(ordinal)}</summary>
    <div className="grid min-w-0 gap-2 pb-2 text-[11px] leading-4 text-secondary">
      <dl className="grid gap-1"><dt className="text-primary">{COPY.toolLabel}</dt><dd className="whitespace-pre-wrap break-words">{record.label}</dd>
        <dt className="text-primary">{COPY.encoding}</dt><dd className="whitespace-pre-wrap break-words">{record.encoding}</dd></dl>
      <p>{COPY.sourceDimensions(record.sourceWidth, record.sourceHeight)}</p>
      <p>{COPY.crop(record.rect.x, record.rect.y, record.width, record.height)}</p>
      {original && observed && map ? <>
        <label className="flex min-h-11 w-fit items-center gap-2 text-[12px] text-primary"><input className="focus-ring" type="checkbox" checked={fit} onChange={event => setFit(event.target.checked)} />{COPY.fit}</label>
        <p>{COPY.resolution}</p>
        <div className="grid min-w-0 gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 15rem), 1fr))' }}>
          <DiagnosticImage preview={original} label={COPY.source} unavailable={COPY.sourceUnavailable} fit={fit} />
          <DiagnosticImage preview={observed} label={COPY.observed} unavailable={COPY.observedUnavailable} fit={fit} />
          <DiagnosticImage preview={map} label={COPY.map} unavailable={COPY.mapUnavailable} fit={fit} />
        </div>
      </> : <div className="grid gap-1"><p>{COPY.comparisonUnavailable}</p>{!original ? <p>{COPY.sourceUnavailable}</p> : null}{!observed ? <p>{COPY.observedUnavailable}</p> : null}{!map ? <p>{COPY.mapUnavailable}</p> : null}</div>}
      <p>{COPY.reportMeaning}</p>
      <dl className="grid gap-1"><dt className="text-primary">{COPY.report}</dt><dd className="whitespace-pre-wrap break-words">{generalImageProgramFindingCopy(record.report.summary, record.report.measurements)}</dd></dl>
      <details><summary className="focus-ring min-h-11 cursor-pointer rounded py-2 text-primary">{COPY.provenance}</summary>
        <dl className="grid gap-1 break-all">
          <dt className="text-primary">{COPY.task}</dt><dd>{record.taskId}</dd>
          <dt className="text-primary">{COPY.intent}</dt><dd>{record.intentEpoch}</dd>
          <dt className="text-primary">{COPY.diagnosticId}</dt><dd>{record.id}</dd>
          <dt className="text-primary">{COPY.outputId}</dt><dd>{record.basis.outputId}</dd>
          <dt className="text-primary">{COPY.observationRevision}</dt><dd>{record.basis.observationRevision}</dd>
          <dt className="text-primary">{COPY.basisId}</dt><dd>{record.basis.basisId}</dd>
          <dt className="text-primary">{COPY.scopeDigest}</dt><dd>{record.basis.scopeDigest}</dd>
          <dt className="text-primary">{COPY.sourceDigest}</dt><dd>{record.sourceDigest}</dd>
          <dt className="text-primary">{COPY.permissionDigest}</dt><dd>{record.permissionDigest ?? COPY.noPermission}</dd>
          <dt className="text-primary">{COPY.observedPixelDigest}</dt><dd>{record.basis.observedPixelDigest}</dd>
          <dt className="text-primary">{COPY.observedPngDigest}</dt><dd>{record.basis.observedPngDigest}</dd>
          <dt className="text-primary">{COPY.rasterDigest}</dt><dd>{record.rasterDigest}</dd>
        </dl>
      </details>
    </div>
  </details>;
}

function DiagnosticImage({ preview, label, unavailable, fit }: Readonly<{ preview: GeneralImagePreview; label: string; unavailable: string; fit: boolean }>) {
  const [failed, setFailed] = useState<GeneralImagePreview | null>(null);
  return <figure className="grid min-w-0 content-start gap-1"><figcaption className="text-[12px] text-primary">{label}</figcaption>
    {failed !== preview ? <div className="max-w-full overflow-auto"><img src={preview.dataUrl} alt={label} width={preview.width} height={preview.height}
      className={fit ? 'h-auto max-w-full' : 'max-w-none'} style={fit ? undefined : { width: preview.width, height: preview.height }}
      onError={() => setFailed(preview)} onLoad={event => { if (event.currentTarget.naturalWidth !== preview.width || event.currentTarget.naturalHeight !== preview.height) setFailed(preview); }} /></div>
      : <p>{unavailable}</p>}
  </figure>;
}
