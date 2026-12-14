import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { clsx } from 'clsx';
import { MAX_IMAGE_DATA_DIMENSION } from '@/lib/dimensions';
import { dimensionText } from '@/lib/shell/copyFormat';
import {
  exportScaleFromHeight, exportScaleFromWidth, exportScaleLabel, exportTargetDimensions,
  MAX_EXPORT_QUEUE_ITEMS, nextFreeExportScale, suggestedExportSuffix,
} from '@/lib/export/workspace';
import { Checkbox, DraftNumberInput, NumberInput, Tooltip, TooltipIconButton } from '@/ui/primitives';
import type { ExportQueueAction, ExportQueueDraft, ExportQueueRow } from './exportWorkspaceModel';
import { EXPORT_FLOW_COPY } from './exportFlowCopy';
import { ExportOptionsDisclosure } from './ExportOptionsDisclosure';
import { ClampNotice, clampNoticeText } from './SizeOnlyDialog';
import { EXPORT_WORKSPACE_COPY as COPY, exportActionLabel, exportQueueEditLabel, exportQueueIncludeLabel, exportQueueRemoveLabel, exportQueueSuffixLabel, exportUnavailableDimensionLabel } from './exportWorkspaceCopy';

const FOCUS_SURFACE_SELECTOR = '[data-gimpshop-focus-layer="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';
const UNAVAILABLE_SURFACE_SELECTOR = '[hidden], [inert], [aria-hidden="true"], [data-state="closed"]';

function ownsRemovalFocus(panel: HTMLElement, dialog: HTMLElement): boolean {
  if (!document.hasFocus() || document.visibilityState !== 'visible'
    || !panel.isConnected || !dialog.isConnected || !dialog.contains(panel)
    || panel.closest('[role="dialog"]') !== dialog || panel.closest(UNAVAILABLE_SURFACE_SELECTOR)) return false;
  const surfaces = Array.from(document.querySelectorAll<HTMLElement>(FOCUS_SURFACE_SELECTOR))
    .filter((surface) => !surface.closest(UNAVAILABLE_SURFACE_SELECTOR) && surface.getClientRects().length > 0);
  return surfaces.at(-1) === dialog;
}

interface RemovalFocusIntent {
  documentId: string | null;
  origin: HTMLElement;
  panel: HTMLElement;
  dialog: HTMLElement;
  target: HTMLElement;
  consume: () => boolean;
  retire: () => void;
}

/** Listeners exist only between a removal gesture and its layout commit. Any competing intent retires the handoff. */
function removalFocusIntent(panel: HTMLElement, target: HTMLElement, origin: HTMLElement, documentId: string | null): RemovalFocusIntent | null {
  const dialog = panel.closest<HTMLElement>('[role="dialog"]');
  if (!dialog || !ownsRemovalFocus(panel, dialog) || !panel.contains(target) || !target.isConnected) return null;
  let retired = false;
  const retire = () => {
    retired = true;
    document.removeEventListener('pointerdown', retire, true);
    document.removeEventListener('keydown', retire, true);
    document.removeEventListener('focusin', retire, true);
    document.removeEventListener('visibilitychange', retire);
    window.removeEventListener('blur', retire);
    observer.disconnect();
  };
  const losesSurface = (records: MutationRecord[]) => records.some((record) => {
    if (record.type === 'attributes') {
      return record.target instanceof Element
        && (record.target.contains(panel) || record.target.matches(FOCUS_SURFACE_SELECTOR)
          || record.attributeName === 'role' || record.attributeName === 'data-gimpshop-focus-layer');
    }
    return Array.from(record.removedNodes).some((node) => node.contains(dialog) || node.contains(panel) || node.contains(target))
      || Array.from(record.addedNodes).some((node) => node instanceof Element
        && (node.matches(FOCUS_SURFACE_SELECTOR) || node.querySelector(FOCUS_SURFACE_SELECTOR) !== null));
  });
  const observer = new MutationObserver((records) => { if (losesSurface(records)) retire(); });
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state', 'aria-hidden', 'hidden', 'inert', 'class', 'style', 'role', 'data-gimpshop-focus-layer'] });
  document.addEventListener('pointerdown', retire, true);
  document.addEventListener('keydown', retire, true);
  document.addEventListener('focusin', retire, true);
  document.addEventListener('visibilitychange', retire);
  window.addEventListener('blur', retire);
  return {
    documentId, origin, panel, dialog, target, retire,
    consume: () => {
      const valid = !retired && !losesSurface(observer.takeRecords());
      retire();
      return valid;
    },
  };
}

interface ExportQueuePanelProps {
  queue: ExportQueueDraft;
  rows: ExportQueueRow[];
  deepColor: boolean;
  source: { width: number | null; height: number | null; unavailableReason: string };
  error: string | null;
  onEdit: (action: ExportQueueAction) => void;
  scaleInputRef: RefObject<HTMLInputElement>;
  documentId: string | null;
  open: boolean;
  widthSetLauncher?: ReactNode;
  /** Essentials' simple form: the active size's Scale, Width and Height, without the queue around them. */
  simple?: boolean;
  showDimensions?: boolean;
}

export function ExportQueuePanel({ queue, rows, deepColor, source, error, onEdit, scaleInputRef, documentId, open, widthSetLauncher, simple = false, showDimensions = true }: ExportQueuePanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  const removalFocusRef = useRef<RemovalFocusIntent | null>(null);
  // Why a typed size was moved into range; the next size commit clears it.
  const [sizeNotice, setSizeNotice] = useState<string | null>(null);
  const activeTarget = deepColor ? rows[0] : queue.items.find((item) => item.id === queue.activeId);
  const dimensions = exportTargetDimensions(source.width, source.height, activeTarget?.scale ?? 1);
  const dimensionsAvailable = dimensions.width !== null && dimensions.height !== null;
  const addRefusal = deepColor ? COPY.deepLock : queue.items.length >= MAX_EXPORT_QUEUE_ITEMS ? COPY.queueFull : null;
  const removeRefusal = deepColor ? COPY.deepLock : queue.items.length === 1 ? COPY.keepOne : null;

  useLayoutEffect(() => {
    const intent = removalFocusRef.current;
    removalFocusRef.current = null;
    if (!intent) return;
    const current = intent.consume();
    if (!current || !open || intent.documentId !== documentId || deepColor
      || panelRef.current !== intent.panel || !ownsRemovalFocus(intent.panel, intent.dialog)
      || !intent.target.isConnected || !intent.panel.contains(intent.target)
      || intent.target.closest('[role="dialog"]') !== intent.dialog
      || intent.target.closest(UNAVAILABLE_SURFACE_SELECTOR)
      || intent.target.getClientRects().length === 0) return;
    if (document.activeElement !== document.body && document.activeElement !== intent.origin) return;
    intent.target.focus();
  }, [queue, open, documentId, deepColor]);

  useLayoutEffect(() => () => {
    removalFocusRef.current?.retire();
    removalFocusRef.current = null;
  }, []);

  return (
    <section className="space-y-2 rounded border border-border bg-input p-3" ref={panelRef}>
      {simple ? null : <><div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-normal text-muted">{COPY.queueTitle}</span>
        <div className="flex items-center gap-2">
          <span className="numeric text-[10px] text-secondary">{deepColor ? 1 : queue.items.length}/{MAX_EXPORT_QUEUE_ITEMS}</span>
          <Tooltip content={addRefusal ?? COPY.addSizeHint} side="left">
            <button
              aria-disabled={addRefusal ? 'true' : undefined}
              aria-label={addRefusal ? COPY.addSize + '. ' + addRefusal : undefined}
              className="focus-ring inline-flex h-6 items-center gap-1 rounded border border-border bg-panel px-2 text-[10px] text-secondary hover:bg-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:h-9"
              onClick={() => { if (!addRefusal) onEdit({ type: 'add', scale: nextFreeExportScale(queue.items) }); }}
              type="button"
            ><Plus aria-hidden="true" className="h-3 w-3" />{COPY.addSize}</button>
          </Tooltip>
        </div>
      </div>
      <div className="flex items-start justify-between gap-2">
        {!deepColor ? <p className="text-[10px] leading-4 text-muted">{COPY.inclusionHint}</p> : null}
        <button
          aria-label={deepColor ? COPY.includeAll + '. ' + COPY.deepLock : undefined}
          className="focus-ring inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded border border-border bg-panel px-2 text-[10px] text-secondary hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:h-9"
          disabled={deepColor} onClick={() => { if (!deepColor) onEdit({ type: 'include-all' }); }}
          title={deepColor ? COPY.deepLock : COPY.includeAllHint} type="button"
        >{COPY.includeAll}</button>
      </div>
      {widthSetLauncher}</>}
      {showDimensions ? <div className="space-y-1">
        {/* Long edge is the one visible size field, with the output read-out beside it; Scale, Width
            and Height sit under one disclosure and share Long edge's label column. */}
        <div className="space-y-1 [&_label>span:first-child]:min-w-[4.5rem]">
        {dimensionsAvailable ? <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <DraftNumberInput
              disabled={deepColor} disabledTooltip={COPY.deepNative} inputRef={scaleInputRef} label={EXPORT_FLOW_COPY.longEdge}
              max={MAX_IMAGE_DATA_DIMENSION} min={1} step={1} value={Math.max(dimensions.width!, dimensions.height!)}
              onClamp={(typed, committed) => setSizeNotice(clampNoticeText(EXPORT_FLOW_COPY.longEdge, typed, committed, 'px'))}
              onCommit={(value) => {
                setSizeNotice(null);
                if (!deepColor && source.width && source.height) {
                  onEdit({ type: 'scale', scale: value / Math.max(source.width, source.height), repeatLongEdge: Math.round(value) });
                }
              }}
            />
          </div>
          <output aria-label={EXPORT_FLOW_COPY.outputSize} className="numeric shrink-0 text-[11px] text-secondary" data-export-output-size="">
            {dimensionText(dimensions.width!, dimensions.height!)}
          </output>
        </div> : null}
        {dimensionsAvailable ? <ExportOptionsDisclosure title={EXPORT_FLOW_COPY.moreSizes}>
          <div className="space-y-1 [&_label>span:first-child]:min-w-[4.5rem]">
            <DraftNumberInput
              disabled={deepColor} disabledTooltip={COPY.deepNative}
              label={COPY.scale} max={800} min={1} step={0.01}
              onClamp={(typed, committed) => setSizeNotice(clampNoticeText(COPY.scale, typed, committed, '%'))}
              onCommit={(value) => { setSizeNotice(null); if (!deepColor) onEdit({ type: 'scale', scale: value / 100 }); }}
              value={Math.round((activeTarget?.scale ?? 1) * 10_000) / 100}
            />
            <DraftNumberInput
              disabled={deepColor} disabledTooltip={COPY.deepNative} label={COPY.width}
              max={MAX_IMAGE_DATA_DIMENSION} min={1} step={1} value={dimensions.width!}
              onClamp={(typed, committed) => setSizeNotice(clampNoticeText(COPY.width, typed, committed, 'px'))}
              onCommit={(value) => { setSizeNotice(null); if (!deepColor && source.width && source.height) onEdit({ type: 'scale', scale: exportScaleFromWidth(source.width, value) }); }}
            />
            <DraftNumberInput
              disabled={deepColor} disabledTooltip={COPY.deepNative} label={COPY.height}
              max={MAX_IMAGE_DATA_DIMENSION} min={1} step={1} value={dimensions.height!}
              onClamp={(typed, committed) => setSizeNotice(clampNoticeText(COPY.height, typed, committed, 'px'))}
              onCommit={(value) => { setSizeNotice(null); if (!deepColor && source.width && source.height) onEdit({ type: 'scale', scale: exportScaleFromHeight(source.height, value) }); }}
            />
          </div>
        </ExportOptionsDisclosure> : <>
          {/* No pixel size to show: Scale is the only size that can still be set. */}
          <DraftNumberInput
            disabled={deepColor} disabledTooltip={COPY.deepNative} inputRef={scaleInputRef}
            label={COPY.scale} max={800} min={1} step={0.01}
            onClamp={(typed, committed) => setSizeNotice(clampNoticeText(COPY.scale, typed, committed, '%'))}
              onCommit={(value) => { setSizeNotice(null); if (!deepColor) onEdit({ type: 'scale', scale: value / 100 }); }}
            value={Math.round((activeTarget?.scale ?? 1) * 10_000) / 100}
          />
          <NumberInput aria-label={exportUnavailableDimensionLabel(COPY.width, source.unavailableReason)} disabled disabledTooltip={source.unavailableReason} label={COPY.width} value={COPY.unavailable} />
          <NumberInput aria-label={exportUnavailableDimensionLabel(COPY.height, source.unavailableReason)} disabled disabledTooltip={source.unavailableReason} label={COPY.height} value={COPY.unavailable} />
        </>}
        </div>
      </div> : null}
      {showDimensions ? <ClampNotice text={sizeNotice} /> : null}
      {showDimensions ? <p className="text-[10px] leading-4 text-secondary">{EXPORT_FLOW_COPY.resampler}</p> : null}
      {showDimensions && !dimensionsAvailable ? <p className="text-[10px] leading-4 text-secondary" id="export-dimensions-unavailable">{source.unavailableReason}</p> : null}
      {simple ? null : <><p className="text-[10px] leading-4 text-muted">{deepColor ? COPY.deepQueue : COPY.linkedDimensions}</p>
      <div className="flex flex-wrap gap-1">
        {[0.5, 1, 2, 3].map((scale) => {
          // The reason rides the title and the description. aria-disabled, not disabled: the press
          // that adds this scale refuses the button while it has focus, and focus must stay on it.
          const refusal = addRefusal ?? (queue.items.some((item) => Math.abs(item.scale - scale) < 0.0001) ? COPY.duplicateScale : undefined);
          return <button aria-description={refusal} aria-disabled={refusal ? 'true' : undefined} className="focus-ring inline-flex h-6 items-center gap-1 rounded border border-border bg-panel px-2 text-[10px] text-secondary hover:bg-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:h-9"
            key={scale} title={refusal}
            onClick={() => { if (!refusal) onEdit({ type: 'add', scale }); }} type="button">
            <Plus aria-hidden="true" className="h-3 w-3" />{exportScaleLabel(scale)}
          </button>;
        })}
      </div>
      <div aria-label={COPY.queueLabel} className="max-h-64 space-y-1 overflow-y-auto pr-1" data-export-size-count={rows.length} role="list">
        {rows.map((row, index) => {
          const descriptionId = 'export-size-description-' + row.id.toString();
          return (
            <div className={clsx('rounded border px-1.5 py-1', row.error ? 'border-danger bg-danger-surface' : row.id === queue.activeId || deepColor ? 'border-accent-muted bg-active' : 'border-border bg-panel')} key={row.id} role="listitem">
              <div className="grid grid-cols-[28px_minmax(0,1fr)_82px_28px] items-center gap-1 [@media(pointer:coarse)]:grid-cols-[36px_minmax(0,1fr)_82px_28px]">
                <span className="flex min-h-7 items-center justify-center [@media(pointer:coarse)]:min-h-9" title={deepColor ? COPY.deepNative : undefined}>
                  <Checkbox aria-describedby={descriptionId} aria-label={exportActionLabel(exportQueueIncludeLabel(index, row.width, row.height), deepColor ? COPY.deepNative : null)}
                    checked={row.included} disabled={deepColor} label={null}
                    onChange={(event) => { if (!deepColor) onEdit({ type: 'include', id: row.id, included: event.currentTarget.checked }); }} />
                </span>
                <button aria-describedby={descriptionId} aria-label={exportQueueEditLabel(index, row.width, row.height)} aria-pressed={deepColor || row.id === queue.activeId}
                  className="focus-ring min-h-7 min-w-0 rounded px-1 py-0.5 text-left [@media(pointer:coarse)]:min-h-9" data-export-edit-id={row.id}
                  onClick={() => { if (!deepColor) onEdit({ type: 'select', id: row.id }); }} type="button">
                  <span className="numeric block text-[11px] text-primary">{row.width && row.height ? dimensionText(row.width, row.height, '') : COPY.unavailable}</span>
                  <span className="block text-[9px] text-muted">{exportScaleLabel(row.scale)}</span>
                </button>
                <input aria-describedby={descriptionId} aria-invalid={Boolean(row.error)} aria-label={exportQueueSuffixLabel(index)}
                  className="focus-ring h-7 min-w-0 rounded border border-border bg-input px-1.5 font-mono text-[10px] text-secondary placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:h-9"
                  disabled={deepColor} maxLength={32} onChange={(event) => onEdit({ type: 'suffix', id: row.id, suffix: event.currentTarget.value })}
                  placeholder={suggestedExportSuffix(row.scale)} value={row.suffix} />
                <TooltipIconButton disabled={Boolean(removeRefusal)} label={exportQueueRemoveLabel(index, removeRefusal)} side="left" size="sm" tooltip={removeRefusal ?? COPY.removeSize}
                  onClick={(event) => {
                    removalFocusRef.current?.retire();
                    removalFocusRef.current = null;
                    const nearest = queue.items[index + 1] ?? queue.items[index - 1];
                    const panel = panelRef.current;
                    const target = nearest ? panel?.querySelector<HTMLButtonElement>(`[data-export-edit-id="${nearest.id}"]`) : null;
                    if (panel && target && event.currentTarget === document.activeElement) {
                      removalFocusRef.current = removalFocusIntent(panel, target, event.currentTarget, documentId);
                    }
                    onEdit({ type: 'remove', id: row.id });
                  }}><Trash2 aria-hidden="true" className="h-3 w-3" /></TooltipIconButton>
              </div>
              <div className="break-all px-1 text-[10px] leading-4 text-secondary" id={descriptionId}>
                {row.fileName}{row.error ? <p className="text-primary">{row.error}</p> : null}
              </div>
            </div>
          );
        })}
      </div></>}
      {error ? <div className="rounded border border-danger bg-danger-surface px-2 py-1.5 text-[10px] leading-4 text-primary" role="alert">{error}</div> : null}
    </section>
  );
}
