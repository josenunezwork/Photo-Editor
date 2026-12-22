import { useRef } from 'react';
import { Save } from 'lucide-react';
import { Trash2 } from '@/ui/icons/startupIcons';
import { exportScaleLabel } from '@/lib/export/workspace';
import type { ExportPresetInventory } from '@/lib/export/exportPresetInventory';
import { Select, TooltipIconButton } from '@/ui/primitives';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import type { ExportPresetReplacement, ExportQueueRow, ScopedExportWorkspacePreset } from './exportWorkspaceModel';
import {
  EXPORT_WORKSPACE_COPY as COPY, exportActionLabel, exportPresetDeleteLabel, exportSuffixSummary,
} from './exportWorkspaceCopy';
import {
  EXPORT_PRESET_INVENTORY_COPY as INVENTORY_COPY, exportPresetInventoryNotice, exportPresetReviewPrompt,
} from './exportPresetInventoryCopy';
import { ExportPresetDeliverySummary } from './ExportPresetDeliverySummary';

interface ExportPresetPanelProps {
  picker: { options: { value: string; label: string }[]; value: string; selectedName: string | null; empty: boolean };
  candidate: ScopedExportWorkspacePreset | null;
  selectedPreset: ScopedExportWorkspacePreset | null;
  retainedRows: ExportQueueRow[];
  deepColor: boolean;
  dimensionsUnavailableReason: string | null;
  error: string | null;
  name: string;
  status: string;
  inventory: ExportPresetInventory;
  replacement: ExportPresetReplacement | null;
  sessionSelected: boolean;
  conflict: boolean;
  previousSelection: boolean;
  actions: { apply: (name: string) => void; delete: () => void; name: (name: string) => void; save: () => void; replace: () => void; cancel: () => void; refresh: () => void };
}

export function ExportPresetPanel({ picker, candidate, selectedPreset, retainedRows, deepColor, dimensionsUnavailableReason, error, name, status, inventory, replacement, sessionSelected, conflict, previousSelection, actions }: ExportPresetPanelProps) {
  const nameInputRef = useRef<HTMLInputElement>(null);
  const notice = exportPresetInventoryNotice(inventory);
  const deleteLabel = exportPresetDeleteLabel(picker.selectedName, sessionSelected);
  const saveRefusal = error ?? dimensionsUnavailableReason ?? (name.trim() ? null : COPY.nameRequired);
  const finishDecision = (trigger: HTMLButtonElement, action: () => void) => {
    action();
    if (document.activeElement === trigger && nameInputRef.current?.isConnected) {
      nameInputRef.current.focus({ preventScroll: true });
    }
  };
  return (
    <section className="space-y-2.5 rounded-floating bg-control-fill p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.presetTitle}</div>
        <button className="btn btn-ghost focus-ring mo-press min-h-7 rounded px-2 text-[12px] font-medium text-secondary hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11"
          onClick={actions.refresh} type="button">{inventory.kind === 'readable' ? INVENTORY_COPY.refresh : INVENTORY_COPY.retry}</button>
      </div>
      {notice ? <p className="rounded-floating bg-warn-surface p-2.5 text-[12px] leading-4 text-primary">{notice}</p> : null}
      <div className="grid grid-cols-[minmax(0,1fr)_28px] gap-1">
        <Select disabled={picker.empty} disabledTooltip={notice || COPY.presetEmpty} label={INVENTORY_COPY.label} onChange={actions.apply} options={picker.options} value={picker.value} />
        <TooltipIconButton disabled={!picker.selectedName} label={deleteLabel} onClick={(event) => finishDecision(event.currentTarget, actions.delete)} side="bottom" size="sm" tooltip={deleteLabel}>
          <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
      </div>
      {conflict ? <p className="text-[11px] leading-4 text-secondary">{INVENTORY_COPY.conflict}</p> : null}
      {previousSelection ? <p className="text-[11px] leading-4 text-secondary">{INVENTORY_COPY.previous}</p> : null}
      {selectedPreset ? <div className="space-y-1 rounded-floating bg-elevated p-2.5">
        <p className="text-[11px] font-medium text-primary">{COPY.savedDelivery}</p>
        <ExportPresetDeliverySummary preset={selectedPreset} />
      </div> : null}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-1">
        {/* No form owner: composition cannot implicitly submit an export. */}
        <input ref={nameInputRef} aria-label={COPY.presetName} className="focus-ring h-8 min-w-0 rounded bg-elevated px-2.5 text-[12px] text-primary transition-colors duration-150 ease-pro placeholder:text-muted [@media(pointer:coarse)]:h-11"
          form="" maxLength={40} onChange={(event) => actions.name(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            if (event.key === 'Enter') { event.preventDefault(); actions.save(); }
          }} placeholder={COPY.presetPlaceholder} value={name} />
        <button aria-describedby="export-preset-details" aria-label={saveRefusal ? exportActionLabel(COPY.save, saveRefusal) : undefined}
          className="btn btn-quiet focus-ring mo-press inline-flex h-8 items-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11"
          disabled={saveRefusal !== null} onClick={actions.save} title={saveRefusal ?? COPY.presetExclusions} type="button"><Save aria-hidden="true" className="h-3.5 w-3.5" />{COPY.save}</button>
      </div>
      {/* What a preset stores is longer than one sentence, so it describes Save rather than standing beside it. */}
      <p className="sr-only" id="export-preset-details">{COPY.presetExclusions} {INVENTORY_COPY.concurrency}</p>
      {/* What Save would store is the form above it, so only what the form cannot show is restated here. */}
      {candidate ? deepColor || retainedRows.some((row) => row.error) ? <div className="space-y-1 rounded-floating bg-elevated p-2.5 text-[11px] leading-4 text-secondary">
        {deepColor ? <p className="font-medium text-primary">{COPY.retainedQueue}</p> : null}
        {retainedRows.filter((row) => row.error).map((row) => <p className="break-all text-primary" key={row.id}>{row.error}</p>)}
      </div> : null : deepColor ? <div className="space-y-1 rounded-floating bg-elevated p-2.5 text-[11px] leading-4 text-secondary">
        <p>{COPY.retainedQueue}</p>
        <ul>{retainedRows.map((row) => <li className="break-all" key={row.id}>{exportSuffixSummary(exportScaleLabel(row.scale), row.suffix)}{row.error ? <span className="block text-primary">{row.error}</span> : null}</li>)}</ul>
      </div> : null}
      {dimensionsUnavailableReason ? <p className="text-[11px] leading-4 text-secondary">{dimensionsUnavailableReason}</p> : null}
      {error ? <p className="text-[11px] leading-4 text-primary">{error} {deepColor ? COPY.retainedRepair : ''}</p> : null}
      {replacement ? <div className="space-y-2 rounded-floating bg-warn-surface p-2.5 text-[12px] text-primary">
        <p>{exportPresetReviewPrompt(replacement.candidate.name, Boolean(replacement.stored), replacement.session !== null)}</p>
        <p className="text-[11px] font-medium">{COPY.replacementDelivery}</p>
        <ExportPresetDeliverySummary preset={replacement.candidate} />
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-quiet focus-ring mo-press min-h-8 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11" onClick={(event) => finishDecision(event.currentTarget, actions.replace)} type="button">{COPY.replace}</button>
          <button className="btn btn-ghost focus-ring mo-press min-h-8 rounded px-2.5 text-[12px] font-medium text-secondary hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11" onClick={(event) => finishDecision(event.currentTarget, actions.cancel)} type="button">{COPY.cancel}</button>
        </div>
      </div> : null}
      <div aria-atomic="true" aria-live="polite" className="min-h-4 text-[11px] text-muted">{status}</div>
    </section>
  );
}
