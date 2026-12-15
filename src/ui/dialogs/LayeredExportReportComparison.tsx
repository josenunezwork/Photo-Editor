import type { LayeredExportDetails } from '@/lib/project/layeredExportWorkflow';
import { formatBytes } from '@/lib/document/documentStats';
import { dimensionText } from '@/lib/shell/copyFormat';
import { LAYERED_EXPORT_DIALOG_COPY as COPY } from './layeredExportCopy';

function ExportReport({ details, reference }: { details: LayeredExportDetails; reference: boolean }) {
  const title = reference ? COPY.referenceReport : COPY.currentPreparedFile;
  return <section aria-label={title} className="min-w-0 space-y-3 rounded border border-border bg-input p-3">
    <h3 className="text-[12px] font-medium text-primary">{title}</h3>
    {reference ? <p className="text-[11px] leading-5 text-secondary">{COPY.historicalReport}</p> : null}
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[12px]">
      <dt className="text-secondary">{COPY.capturedSource}</dt><dd className="min-w-0 break-words text-primary">{details.documentName}<span className="block text-[11px] text-secondary">{COPY.capturedRevision(details.documentRevision)}</span></dd>
      <dt className="text-secondary">{COPY.preparedFile}</dt><dd className="min-w-0 break-words text-primary">{details.fileName}</dd>
      <dt className="text-secondary">{COPY.format}</dt><dd className="min-w-0 break-words text-primary">{COPY.formatName(details.mode)}</dd>
      <dt className="text-secondary">{COPY.dimensions}</dt><dd className="numeric min-w-0 break-words text-primary">{dimensionText(details.width, details.height)}</dd>
      <dt className="text-secondary">{COPY.fileSize}</dt><dd className="numeric text-primary">{formatBytes(details.bytes)}</dd>
      <dt className="text-secondary">{COPY.fidelity}</dt><dd className="min-w-0 break-words text-primary">{details.fidelity === 'full' ? COPY.full : COPY.lossy}</dd>
    </dl>
    {details.mode === 'flattened-openraster' ? <p className="text-[12px] text-secondary">{COPY.flattened}</p> : null}
    {details.warnings.length > 0 ? <div className="space-y-2">
      <h4 className="text-[12px] font-medium text-primary">{COPY.warnings(details.warnings.length)}</h4>
      <ul className="max-h-52 space-y-2 overflow-y-auto rounded border border-warn-border bg-warn-surface p-3 text-[12px] text-primary" tabIndex={0} aria-label={COPY.reportWarnings(reference, details.warnings.length)}>
        {details.warnings.map((warning, index) => <li key={`${warning.code}-${index.toString()}`} className="break-words">
          {warning.layerName && !warning.message.includes('"' + warning.layerName + '"') && !warning.message.includes('“' + warning.layerName + '”')
            ? <span className="font-medium">{warning.layerName}: </span> : null}{warning.message}
          {warning.path || warning.layerId ? <details className="mt-1 text-[11px] text-secondary">
            <summary className="focus-ring cursor-pointer">{COPY.warningDetails}</summary>
            {warning.layerId ? <p className="break-all">{COPY.layerIdentifier}: {warning.layerId}</p> : null}
            {warning.path ? <p className="break-all">{COPY.warningPath}: {warning.path}</p> : null}
          </details> : null}
        </li>)}
      </ul>
    </div> : <p className="text-[12px] text-secondary">{COPY.noWarnings}</p>}
  </section>;
}

export function LayeredExportReportComparison({ current, reference }: {
  current: LayeredExportDetails | null;
  reference: LayeredExportDetails | null;
}) {
  if (!current && !reference) return null;
  return <div className="space-y-3">
    {reference ? <p className="text-[12px] leading-5 text-secondary">{COPY.comparisonHelp}</p> : null}
    <div className={current && reference ? 'grid grid-cols-1 gap-3 min-[760px]:grid-cols-2' : 'grid grid-cols-1 gap-3'}>
      {current ? <ExportReport key="current" details={current} reference={false} /> : null}
      {reference ? <ExportReport key="reference" details={reference} reference /> : null}
    </div>
  </div>;
}
