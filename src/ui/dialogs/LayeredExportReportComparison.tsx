import type { ReactNode } from 'react';
import { FileOutput, TriangleAlert } from 'lucide-react';
import type { LayeredExportDetails } from '@/lib/project/layeredExportWorkflow';
import { formatBytes } from '@/lib/document/documentStats';
import { dimensionText } from '@/lib/shell/copyFormat';
import {
  DIALOG_SECTION_LABEL_CLASS,
  DialogChecklist,
  DialogDetails,
  DialogStatRow,
  type DialogFact,
} from '@/ui/primitives/dialogParts';
import { LAYERED_EXPORT_DIALOG_COPY as COPY } from './layeredExportCopy';

const SUPPORT_DETAILS_SUMMARY = 'Details for support';

function ExportReport({
  comparing,
  details,
  reference,
  supportFooter,
}: {
  comparing: boolean;
  details: LayeredExportDetails;
  reference: boolean;
  supportFooter?: ReactNode;
}) {
  const title = reference ? COPY.referenceReport : COPY.currentPreparedFile;
  const stats = [
    { label: COPY.fileSize, value: formatBytes(details.bytes) },
    { label: COPY.dimensions, value: dimensionText(details.width, details.height, '') },
    { label: 'Warnings', value: details.warnings.length.toString() },
  ];
  const facts: DialogFact[] = [
    {
      label: details.fidelity === 'full' ? COPY.full : COPY.lossy,
      tone: details.fidelity === 'full' ? 'success' : 'warn',
    },
    {
      glyph: FileOutput,
      label: details.fileName,
      tone: 'muted',
      value: COPY.formatName(details.mode),
    },
    ...(details.mode === 'flattened-openraster'
      ? [{ label: 'Flattened into one raster layer', tone: 'muted' as const }]
      : []),
  ];

  return (
    <section aria-label={title} className="min-w-0 space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className={DIALOG_SECTION_LABEL_CLASS}>{title}</h3>
        {reference ? <span className="text-[11px] text-muted">Historical snapshot</span> : null}
      </div>

      <DialogStatRow label={title} stats={stats} />
      <DialogChecklist facts={facts} label={`${title} summary`} />

      {details.warnings.length > 0 ? (
        <div className="space-y-2">
          <h4 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.warnings(details.warnings.length)}</h4>
          <ul
            aria-label={COPY.reportWarnings(reference, details.warnings.length)}
            className="max-h-52 divide-y divide-hairline overflow-y-auto rounded-floating bg-warn-surface text-[12px] text-primary"
            tabIndex={0}
          >
            {details.warnings.map((warning, index) => (
              <li
                className="flex items-start gap-2 break-words px-3 py-2 leading-5"
                key={`${warning.code}-${index.toString()}`}
              >
                <TriangleAlert
                  aria-hidden="true"
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn"
                  strokeWidth={2}
                />
                <div className="min-w-0 flex-1">
                  {warning.layerName
                    && !warning.message.includes('"' + warning.layerName + '"')
                    && !warning.message.includes('“' + warning.layerName + '”')
                    ? <span className="font-medium">{warning.layerName}: </span>
                    : null}
                  {warning.message}
                  {warning.path || warning.layerId ? (
                    <div className="mt-1">
                      <DialogDetails summary={COPY.warningDetails}>
                        <div className="space-y-0.5 rounded bg-elevated/70 px-2.5 py-1.5 text-[11px] leading-4 text-secondary">
                          {warning.layerId ? (
                            <p className="break-all font-mono">{COPY.layerIdentifier}: {warning.layerId}</p>
                          ) : null}
                          {warning.path ? (
                            <p className="break-all font-mono">{COPY.warningPath}: {warning.path}</p>
                          ) : null}
                        </div>
                      </DialogDetails>
                    </div>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Internal revision numbers, source metadata, and comparison caveats stay out of the main view. */}
      <DialogDetails summary={SUPPORT_DETAILS_SUMMARY}>
        <div className="space-y-2.5 rounded-floating bg-control-fill p-3 text-[11px] leading-4 text-secondary">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
            <dt className="text-muted">{COPY.capturedSource}</dt>
            <dd className="min-w-0 break-words text-primary">
              {details.documentName} · {COPY.capturedRevision(details.documentRevision)}
            </dd>
            <dt className="text-muted">{COPY.preparedFile}</dt>
            <dd className="min-w-0 break-all text-primary">{details.fileName}</dd>
            <dt className="text-muted">{COPY.dimensions}</dt>
            <dd className="tabular-nums text-primary">{dimensionText(details.width, details.height)}</dd>
          </dl>
          {details.mode === 'flattened-openraster' ? <p>{COPY.flattened}</p> : null}
          {reference ? <p>{COPY.historicalReport}</p> : null}
          {comparing && !reference ? <p>{COPY.comparisonHelp}</p> : null}
          {supportFooter ?? null}
        </div>
      </DialogDetails>
    </section>
  );
}

export function LayeredExportReportComparison({
  current,
  reference,
  supportFooter,
}: {
  current: LayeredExportDetails | null;
  reference: LayeredExportDetails | null;
  supportFooter?: ReactNode;
}) {
  if (!current && !reference) return null;
  const comparing = Boolean(current && reference);
  return (
    <div className={comparing ? 'grid grid-cols-1 gap-4 min-[760px]:grid-cols-2' : 'grid grid-cols-1 gap-3'}>
      {current ? (
        <ExportReport
          comparing={comparing}
          details={current}
          key="current"
          reference={false}
          supportFooter={supportFooter}
        />
      ) : null}
      {reference ? (
        <ExportReport
          comparing={comparing}
          details={reference}
          key="reference"
          reference
        />
      ) : null}
    </div>
  );
}
