import { Checkbox } from '@/ui/primitives';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { ExportFormat } from '@/lib/export/encode';
import { EXPORT_COMPANION_FORMATS, type ExportCompanionFormat, type ExportFileDescriptor } from './exportFormatSetModel';
import {
  EXPORT_FORMAT_SET_COPY as COPY, exportCompanionFormatLabel, exportDeliveryFormatLabel,
  exportFileSettingSummary, exportPrimaryFormatLabel,
} from './exportFormatSetCopy';

export function ExportFormatSetPanel({ primary, formats, files, dimensionsAvailable, scope, error, disabled, onChange }: {
  primary: ExportCompanionFormat;
  formats: readonly ExportFormat[];
  files: readonly ExportFileDescriptor[];
  dimensionsAvailable: boolean;
  scope: string;
  error: string | null;
  disabled: boolean;
  onChange: (format: ExportCompanionFormat, included: boolean) => void;
}) {
  return <section className="space-y-2" aria-label={COPY.title}>
    <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted">{COPY.title}</h3>
    <p className="text-[11px] leading-4 text-muted">{COPY.hint}</p>
    <p className="sr-only" id="export-format-set-details">{COPY.details}</p>
    <div className="flex flex-wrap items-center gap-2" title={COPY.details}>
      <span className="rounded-full bg-accent-surface px-2.5 py-0.5 text-[11px] font-medium text-primary shadow-[inset_0_0_0_1px_var(--accent)]">{exportPrimaryFormatLabel(primary)}</span>
      {EXPORT_COMPANION_FORMATS.filter((format) => format !== primary).map((format) => <Checkbox key={format}
        checked={formats.includes(format)} disabled={disabled} aria-describedby="export-format-set-details"
        aria-label={exportCompanionFormatLabel(format) + (disabled ? '. ' + COPY.pending : '')}
        label={exportDeliveryFormatLabel(format)}
        onChange={(event) => onChange(format, event.currentTarget.checked)} />)}
    </div>
    <h4 className="text-[12px] font-medium text-primary">{COPY.plan}</h4>
    {error ? <p className="rounded-floating bg-danger-surface px-3 py-2 text-[11px] leading-4 text-primary" role="alert">{error}</p> : null}
    <ol className="max-h-64 space-y-1 overflow-y-auto">
      {files.map((file, index) => <li key={index} className="rounded-floating bg-control-fill px-3 py-2 text-[11px] leading-4">
        <p className="break-all text-primary">{file.fileName}</p>
        {dimensionsAvailable ? <p className="numeric text-muted">{dimensionText(file.width, file.height)}</p> : null}
        <p className="text-muted">{exportFileSettingSummary(scope, file)}</p>
        <p className="text-muted">{file.metadata ? COPY.metadataIncluded : COPY.noMetadata}</p>
      </li>)}
    </ol>
  </section>;
}
