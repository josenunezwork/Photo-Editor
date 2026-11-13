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
  return <section className="space-y-2 rounded border border-border bg-input p-3" aria-label={COPY.title}>
    <h3 className="text-[12px] font-semibold text-primary">{COPY.title}</h3>
    <p className="text-[10px] leading-4 text-secondary">{COPY.hint}</p>
    <p className="sr-only" id="export-format-set-details">{COPY.details}</p>
    <div className="flex flex-wrap items-center gap-2" title={COPY.details}>
      <span className="rounded border border-accent-muted bg-accent-surface px-2 py-1 text-[11px] text-primary">{exportPrimaryFormatLabel(primary)}</span>
      {EXPORT_COMPANION_FORMATS.filter((format) => format !== primary).map((format) => <label key={format}
        className="flex min-h-9 items-center gap-2 rounded border border-border bg-panel px-2 text-[11px] text-primary hover:bg-hover">
        <input type="checkbox" checked={formats.includes(format)} disabled={disabled} aria-describedby="export-format-set-details"
          aria-label={exportCompanionFormatLabel(format) + (disabled ? '. ' + COPY.pending : '')}
          className="focus-ring h-4 w-4 accent-action disabled:cursor-not-allowed disabled:opacity-40"
          onChange={(event) => onChange(format, event.currentTarget.checked)} />
        {exportDeliveryFormatLabel(format)}
      </label>)}
    </div>
    <h4 className="text-[11px] font-semibold text-primary">{COPY.plan}</h4>
    {error ? <p className="rounded border border-danger bg-danger-surface px-2 py-1 text-[10px] leading-4 text-primary" role="alert">{error}</p> : null}
    <ol className="max-h-64 space-y-1 overflow-y-auto">
      {files.map((file, index) => <li key={index} className="rounded border border-border bg-panel p-2 text-[10px] leading-4">
        <p className="break-all text-primary">{file.fileName}</p>
        {dimensionsAvailable ? <p className="numeric text-secondary">{dimensionText(file.width, file.height)}</p> : null}
        <p className="text-secondary">{exportFileSettingSummary(scope, file)}</p>
        <p className="text-secondary">{file.metadata ? COPY.metadataIncluded : COPY.noMetadata}</p>
      </li>)}
    </ol>
  </section>;
}
