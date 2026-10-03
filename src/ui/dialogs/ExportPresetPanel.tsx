import { Save, Trash2 } from 'lucide-react';
import { exportScaleLabel } from '@/lib/export/workspace';
import { Select, TooltipIconButton } from '@/ui/primitives';
import type { ExportQueueRow, ScopedExportWorkspacePreset } from './exportWorkspaceModel';
import {
  EXPORT_WORKSPACE_COPY as COPY, exportBackdropSummary, exportPresetDeleteLabel,
  exportPresetReplacePrompt, exportSettingSummary, exportSuffixSummary,
} from './exportWorkspaceCopy';

interface ExportPresetPanelProps {
  picker: { options: { value: string; label: string }[]; value: string; selectedName: string | null; empty: boolean };
  candidate: ScopedExportWorkspacePreset | null;
  retainedRows: ExportQueueRow[];
  deepColor: boolean;
  dimensionsUnavailableReason: string | null;
  error: string | null;
  name: string;
  status: string;
  replacementName: string | null;
  actions: { apply: (name: string) => void; delete: () => void; name: (name: string) => void; save: () => void; replace: () => void; cancel: () => void };
}

export function ExportPresetPanel({ picker, candidate, retainedRows, deepColor, dimensionsUnavailableReason, error, name, status, replacementName, actions }: ExportPresetPanelProps) {
  return (
    <section className="space-y-2 rounded border border-border bg-input p-3">
      <div className="text-[10px] font-semibold uppercase tracking-normal text-muted">{COPY.presetTitle}</div>
      <div className="grid grid-cols-[minmax(0,1fr)_28px] gap-1">
        <Select disabled={picker.empty} disabledTooltip={COPY.presetEmpty} label="Saved export preset" onChange={actions.apply} options={picker.options} value={picker.value} />
        <TooltipIconButton disabled={!picker.selectedName} label={exportPresetDeleteLabel(picker.selectedName)} onClick={actions.delete} side="bottom" size="sm" tooltip={exportPresetDeleteLabel(picker.selectedName)}>
          <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-1">
        {/* No form owner: composition cannot implicitly submit an export. */}
        <input aria-label={COPY.presetName} className="focus-ring h-7 min-w-0 rounded border border-border bg-panel px-2 text-[11px] text-primary placeholder:text-muted [@media(pointer:coarse)]:h-9"
          form="" maxLength={40} onChange={(event) => actions.name(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            if (event.key === 'Enter') { event.preventDefault(); actions.save(); }
          }} placeholder={COPY.presetPlaceholder} value={name} />
        <button className="focus-ring inline-flex h-7 items-center gap-1 rounded border border-border bg-panel px-2 text-[11px] text-secondary hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:h-9"
          disabled={!name.trim() || Boolean(error) || Boolean(dimensionsUnavailableReason)} onClick={actions.save} type="button"><Save aria-hidden="true" className="h-3.5 w-3.5" />{COPY.save}</button>
      </div>
      <p className="text-[10px] leading-4 text-muted">{COPY.presetExclusions}</p>
      {candidate ? <div className="space-y-1 rounded border border-border bg-panel p-2 text-[10px] leading-4 text-secondary">
        <p>{exportSettingSummary(candidate.scope, candidate.format, candidate.background, candidate.quality)}</p>
        <p>{exportBackdropSummary(candidate.previewBackdrop)}</p>
        {deepColor ? <p className="font-medium text-primary">{COPY.retainedQueue}</p> : null}
        <ul>{retainedRows.map((row) => <li className="break-all" key={row.id}>
          {exportSuffixSummary(exportScaleLabel(row.scale), row.suffix)}
          {row.error ? <span className="block text-primary">{row.error}</span> : null}
        </li>)}</ul>
      </div> : deepColor ? <div className="space-y-1 rounded border border-border bg-panel p-2 text-[10px] leading-4 text-secondary">
        <p>{COPY.retainedQueue}</p>
        <ul>{retainedRows.map((row) => <li className="break-all" key={row.id}>{exportSuffixSummary(exportScaleLabel(row.scale), row.suffix)}{row.error ? <span className="block text-primary">{row.error}</span> : null}</li>)}</ul>
      </div> : null}
      {dimensionsUnavailableReason ? <p className="text-[10px] leading-4 text-secondary">{dimensionsUnavailableReason}</p> : null}
      {error ? <p className="text-[10px] leading-4 text-primary">{COPY.invalidPreset} {deepColor ? COPY.retainedRepair : ''}</p> : null}
      {replacementName ? <div className="space-y-2 rounded border border-warn-border bg-warn-surface p-2 text-[11px] text-primary">
        <p>{exportPresetReplacePrompt(replacementName)}</p>
        <div className="flex flex-wrap gap-2">
          <button className="focus-ring min-h-8 rounded border border-border bg-panel px-2 hover:bg-hover [@media(pointer:coarse)]:min-h-11" onClick={actions.replace} type="button">{COPY.replace}</button>
          <button className="focus-ring min-h-8 rounded border border-border bg-panel px-2 hover:bg-hover [@media(pointer:coarse)]:min-h-11" onClick={actions.cancel} type="button">{COPY.cancel}</button>
        </div>
      </div> : null}
      <div aria-live="polite" className="min-h-4 text-[10px] text-muted">{status}</div>
    </section>
  );
}
