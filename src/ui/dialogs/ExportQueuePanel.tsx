import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { MoreHorizontal, Plus } from 'lucide-react';
import { Trash2 } from '@/ui/icons/startupIcons';
import { clsx } from 'clsx';
import { dimensionText } from '@/lib/shell/copyFormat';
import { EXPORT_SCALE_LIMITS, exportScaleForSide, exportSideRange, type ExportSizeLimits } from '@/lib/export/exportSizeLimits';
import {
  exportScaleLabel, exportTargetDimensions,
  MAX_EXPORT_QUEUE_ITEMS, nextFreeExportScale, suggestedExportSuffix,
} from '@/lib/export/workspace';
import {
  Checkbox, DraftNumberInput, Dropdown, IconButton, NumberInput, Tooltip, TooltipIconButton,
  type DropdownItem,
} from '@/ui/primitives';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import type { ExportQueueAction, ExportQueueDraft, ExportQueueRow } from './exportWorkspaceModel';
import { EXPORT_FLOW_COPY } from './exportFlowCopy';
import { ExportOptionsDisclosure } from './ExportOptionsDisclosure';
import { ClampNotice, heldClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import { EXPORT_WORKSPACE_COPY as COPY, exportActionLabel, exportQueueEditLabel, exportQueueIncludeLabel, exportQueueRemoveLabel, exportQueueSuffixLabel, exportScaleOverLimit, exportUnavailableDimensionLabel } from './exportWorkspaceCopy';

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
  /** What can be saved for this photo; null while its size is unknown or when it is too large to export. */
  limits: ExportSizeLimits | null;
  /** Why a size nobody typed here was moved to the limit. */
  limitNote?: string | null;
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

export function ExportQueuePanel({ queue, rows, deepColor, source, limits, limitNote = null, error, onEdit, scaleInputRef, documentId, open, widthSetLauncher, simple = false, showDimensions = true }: ExportQueuePanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  const removalFocusRef = useRef<RemovalFocusIntent | null>(null);
  // Why a typed size was moved into range; shown while that field still holds the number.
  const [sizeNotice, setSizeNotice] = useState<HeldClampNotice | null>(null);
  const activeTarget = deepColor ? rows[0] : queue.items.find((item) => item.id === queue.activeId);
  const dimensions = exportTargetDimensions(source.width, source.height, activeTarget?.scale ?? 1);
  const savable = limits ?? EXPORT_SCALE_LIMITS;
  const longEdge = Math.max(source.width ?? 1, source.height ?? 1);
  const scaleRange = { min: savable.minScale * 100, max: Math.round(savable.maxScale * 10_000) / 100 };
  const scalePercent = Math.round((activeTarget?.scale ?? 1) * 10_000) / 100;
  const sizeNoticeText = heldClampText(sizeNotice, {
    [EXPORT_FLOW_COPY.longEdge]: Math.max(dimensions.width ?? 0, dimensions.height ?? 0),
    [COPY.scale]: scalePercent, [COPY.width]: dimensions.width, [COPY.height]: dimensions.height,
  });
  const dimensionsAvailable = dimensions.width !== null && dimensions.height !== null;
  const addRefusal = deepColor ? COPY.deepLock : queue.items.length >= MAX_EXPORT_QUEUE_ITEMS ? COPY.queueFull : null;
  const removeRefusal = deepColor ? COPY.deepLock : queue.items.length === 1 ? COPY.keepOne : null;
  const allIncluded = queue.items.every((item) => item.included);
  const includedCount = queue.items.filter((item) => item.included).length;
  const uncheckedIds = queue.items.filter((item) => !item.included).map((item) => item.id);
  const onlyActiveIncluded = queue.items.every((item) => (item.id === queue.activeId ? item.included : !item.included));
  const canRemoveUnchecked = !deepColor && uncheckedIds.length > 0 && includedCount > 0;
  const moreItems: DropdownItem[] = [
    {
      label: COPY.includeAll,
      disabled: deepColor || allIncluded,
      disabledReason: deepColor ? COPY.deepLock : allIncluded ? 'Every size is already included' : undefined,
      onSelect: () => {
        if (!deepColor) onEdit({ type: 'include-all' });
      },
    },
    {
      label: 'Include only selected',
      disabled: deepColor || onlyActiveIncluded,
      disabledReason: deepColor ? COPY.deepLock : onlyActiveIncluded ? 'Only the selected size is included' : undefined,
      onSelect: () => {
        if (deepColor) return;
        const active = queue.items.find((item) => item.id === queue.activeId);
        if (active && !active.included) onEdit({ type: 'include', id: active.id, included: true });
        for (const item of queue.items) {
          if (item.id !== queue.activeId && item.included) onEdit({ type: 'include', id: item.id, included: false });
        }
      },
    },
    { label: '-' },
    {
      label: 'Remove unchecked',
      disabled: !canRemoveUnchecked,
      disabledReason: deepColor
        ? COPY.deepLock
        : uncheckedIds.length === 0
          ? 'All sizes are included'
          : COPY.keepOne,
      onSelect: () => {
        if (!canRemoveUnchecked) return;
        for (const id of uncheckedIds) onEdit({ type: 'remove', id });
      },
    },
  ];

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
    <section className="space-y-2.5" ref={panelRef}>
      {simple ? null : <>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.queueTitle}</h3>
            <span className="numeric inline-flex h-6 items-center rounded-full bg-control-fill px-2.5 text-[12px] font-medium tabular-nums text-secondary">
              {deepColor ? 1 : queue.items.length}/{MAX_EXPORT_QUEUE_ITEMS}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <Tooltip content={addRefusal ?? COPY.addSizeHint} side="left">
              <button
                aria-disabled={addRefusal ? 'true' : undefined}
                aria-label={addRefusal ? COPY.addSize + '. ' + addRefusal : undefined}
                className="btn btn-quiet focus-ring mo-press inline-flex h-7 items-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-[background-color,transform] duration-[var(--motion-fast)] ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:h-9"
                onClick={() => { if (!addRefusal) onEdit({ type: 'add', scale: nextFreeExportScale(queue.items, savable.maxScale) }); }}
                type="button"
              ><Plus aria-hidden="true" className="h-3.5 w-3.5" />{COPY.addSize}</button>
            </Tooltip>
            <Dropdown
              align="end"
              items={moreItems}
              trigger={(
                <IconButton
                  className="[@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-9"
                  label="More size actions"
                  size="sm"
                >
                  <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
                </IconButton>
              )}
              triggerTooltip="More size actions"
            />
          </div>
        </div>
        <p className="text-[11px] leading-4 text-muted">{deepColor ? COPY.deepQueue : COPY.inclusionHint}</p>
      </>}
      {showDimensions ? <div className="space-y-1">
        {/* Long edge is the one visible size field, with the output read-out beside it; Scale, Width
            and Height sit under one disclosure and share Long edge's label column. */}
        <div className="space-y-1 [&_label>span:first-child]:min-w-[4.5rem]">
        {dimensionsAvailable ? <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <DraftNumberInput
              disabled={deepColor} disabledTooltip={COPY.deepNative} inputRef={scaleInputRef} label={EXPORT_FLOW_COPY.longEdge} math unit="px"
              {...exportSideRange(longEdge, savable)} step={1} value={Math.max(dimensions.width!, dimensions.height!)}
              onClamp={(typed, committed) => setSizeNotice(heldClampNotice(EXPORT_FLOW_COPY.longEdge, typed, committed, 'px'))}
              onCommit={(value) => {
                setSizeNotice(null);
                if (!deepColor && source.width && source.height) {
                  onEdit({ type: 'scale', scale: exportScaleForSide(longEdge, value, savable), repeatLongEdge: Math.round(value) });
                }
              }}
            />
          </div>
          <output aria-label={EXPORT_FLOW_COPY.outputSize} className="numeric shrink-0 text-[11px] tabular-nums text-secondary" data-export-output-size="">
            {dimensionText(dimensions.width!, dimensions.height!)}
          </output>
        </div> : null}
        {dimensionsAvailable ? <ExportOptionsDisclosure title={EXPORT_FLOW_COPY.moreSizes}>
          <div className="space-y-1 [&_label>span:first-child]:min-w-[4.5rem]">
            <DraftNumberInput
              disabled={deepColor} disabledTooltip={COPY.deepNative}
              label={COPY.scale} {...scaleRange} math step={0.01}
              onClamp={(typed, committed) => setSizeNotice(heldClampNotice(COPY.scale, typed, committed, '%'))}
              onCommit={(value) => { setSizeNotice(null); if (!deepColor) onEdit({ type: 'scale', scale: value / 100 }); }}
              value={scalePercent}
            />
            <DraftNumberInput
              disabled={deepColor} disabledTooltip={COPY.deepNative} label={COPY.width} math unit="px"
              {...exportSideRange(source.width!, savable)} step={1} value={dimensions.width!}
              onClamp={(typed, committed) => setSizeNotice(heldClampNotice(COPY.width, typed, committed, 'px'))}
              onCommit={(value) => { setSizeNotice(null); if (!deepColor && source.width && source.height) onEdit({ type: 'scale', scale: exportScaleForSide(source.width, value, savable) }); }}
            />
            <DraftNumberInput
              disabled={deepColor} disabledTooltip={COPY.deepNative} label={COPY.height} math unit="px"
              {...exportSideRange(source.height!, savable)} step={1} value={dimensions.height!}
              onClamp={(typed, committed) => setSizeNotice(heldClampNotice(COPY.height, typed, committed, 'px'))}
              onCommit={(value) => { setSizeNotice(null); if (!deepColor && source.width && source.height) onEdit({ type: 'scale', scale: exportScaleForSide(source.height, value, savable) }); }}
            />
          </div>
        </ExportOptionsDisclosure> : <>
          {/* No pixel size to show: Scale is the only size that can still be set. */}
          <DraftNumberInput
            disabled={deepColor} disabledTooltip={COPY.deepNative} inputRef={scaleInputRef}
            label={COPY.scale} {...scaleRange} math step={0.01}
            onClamp={(typed, committed) => setSizeNotice(heldClampNotice(COPY.scale, typed, committed, '%'))}
            onCommit={(value) => { setSizeNotice(null); if (!deepColor) onEdit({ type: 'scale', scale: value / 100 }); }}
            value={scalePercent}
          />
          <NumberInput aria-label={exportUnavailableDimensionLabel(COPY.width, source.unavailableReason)} disabled disabledTooltip={source.unavailableReason} label={COPY.width} value={COPY.unavailable} />
          <NumberInput aria-label={exportUnavailableDimensionLabel(COPY.height, source.unavailableReason)} disabled disabledTooltip={source.unavailableReason} label={COPY.height} value={COPY.unavailable} />
        </>}
        </div>
      </div> : null}
      {showDimensions ? <ClampNotice text={sizeNoticeText ?? limitNote} /> : null}
      {showDimensions ? <p className="text-[11px] leading-4 text-muted">{EXPORT_FLOW_COPY.resampler}</p> : null}
      {showDimensions && !dimensionsAvailable ? <p className="text-[11px] leading-4 text-secondary" id="export-dimensions-unavailable">{source.unavailableReason}</p> : null}
      {simple ? null : <>
        <div className="flex flex-wrap items-center gap-1.5">
          {[0.5, 1, 2, 3].map((scale) => {
            // The reason rides the title and the description. aria-disabled, not disabled: the press
            // that adds this scale refuses the button while it has focus, and focus must stay on it.
            const refusal = addRefusal ?? (queue.items.some((item) => Math.abs(item.scale - scale) < 0.0001) ? COPY.duplicateScale
              : scale > savable.maxScale ? exportScaleOverLimit(exportScaleLabel(savable.maxScale)) : undefined);
            return (
              <button
                aria-description={refusal}
                aria-disabled={refusal ? 'true' : undefined}
                className="focus-ring inline-flex h-6 items-center gap-1.5 rounded-full bg-control-fill px-2.5 text-[12px] font-medium tabular-nums text-secondary transition-[background-color,color,transform] duration-[var(--motion-fast)] ease-pro hover:bg-control-fill-hover hover:text-primary active:scale-[.98] aria-disabled:cursor-default aria-disabled:bg-[var(--button-disabled-fill)] aria-disabled:text-[var(--button-disabled-text)] aria-disabled:hover:bg-[var(--button-disabled-fill)] aria-disabled:hover:text-[var(--button-disabled-text)] aria-disabled:active:scale-100 [@media(pointer:coarse)]:h-9"
                key={scale}
                onClick={() => { if (!refusal) onEdit({ type: 'add', scale }); }}
                title={refusal}
                type="button"
              >
                <Plus aria-hidden="true" className="h-3.5 w-3.5" />{exportScaleLabel(scale)}
              </button>
            );
          })}
        </div>
        <div
          aria-label={COPY.queueLabel}
          className="max-h-64 divide-y divide-hairline overflow-y-auto rounded-floating bg-control-fill"
          data-export-size-count={rows.length}
          role="list"
        >
          {rows.map((row, index) => {
            const descriptionId = 'export-size-description-' + row.id.toString();
            const selected = row.id === queue.activeId || deepColor;
            return (
              <div
                className={clsx(
                  'px-2.5 py-2 transition-colors duration-150 ease-pro first:rounded-t-floating last:rounded-b-floating',
                  row.error
                    ? 'bg-danger-surface'
                    : selected
                      ? 'bg-accent-surface'
                      : 'hover:bg-control-fill-hover',
                )}
                data-export-row-selected={selected ? 'true' : undefined}
                key={row.id}
                role="listitem"
              >
                <div className="grid grid-cols-[20px_minmax(0,1fr)_76px_28px] items-center gap-x-2 gap-y-0.5 [@media(pointer:coarse)]:grid-cols-[36px_minmax(0,1fr)_82px_36px]">
                  <span className="flex min-h-7 items-center justify-center [@media(pointer:coarse)]:min-h-9" title={deepColor ? COPY.deepNative : undefined}>
                    <Checkbox
                      aria-describedby={descriptionId}
                      aria-label={exportActionLabel(exportQueueIncludeLabel(index, row.width, row.height), deepColor ? COPY.deepNative : null)}
                      checked={row.included}
                      disabled={deepColor}
                      label={null}
                      onChange={(event) => { if (!deepColor) onEdit({ type: 'include', id: row.id, included: event.currentTarget.checked }); }}
                    />
                  </span>
                  <button
                    aria-describedby={descriptionId}
                    aria-label={exportQueueEditLabel(index, row.width, row.height)}
                    aria-pressed={selected}
                    className="focus-ring flex min-h-7 min-w-0 flex-wrap items-baseline gap-x-1.5 rounded px-1 py-0.5 text-left [@media(pointer:coarse)]:min-h-9"
                    data-export-edit-id={row.id}
                    onClick={() => { if (!deepColor) onEdit({ type: 'select', id: row.id }); }}
                    type="button"
                  >
                    <span className="numeric text-[13px] font-medium leading-4 tabular-nums text-primary">
                      {row.width && row.height ? dimensionText(row.width, row.height, '') : COPY.unavailable}
                    </span>
                    <span className="numeric text-[11px] leading-4 tabular-nums text-muted">
                      {exportScaleLabel(row.scale)}
                    </span>
                  </button>
                  <input
                    aria-describedby={descriptionId}
                    aria-invalid={Boolean(row.error)}
                    aria-label={exportQueueSuffixLabel(index)}
                    className="focus-ring h-7 min-w-0 w-full rounded border-0 bg-elevated px-2 font-mono text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover placeholder:text-muted disabled:cursor-default disabled:bg-[var(--button-disabled-fill)] disabled:text-[var(--button-disabled-text)] disabled:hover:bg-[var(--button-disabled-fill)] [@media(pointer:coarse)]:h-9"
                    disabled={deepColor}
                    maxLength={32}
                    onChange={(event) => onEdit({ type: 'suffix', id: row.id, suffix: event.currentTarget.value })}
                    placeholder={suggestedExportSuffix(row.scale)}
                    value={row.suffix}
                  />
                  <TooltipIconButton
                    disabled={Boolean(removeRefusal)}
                    label={exportQueueRemoveLabel(index, removeRefusal)}
                    side="left"
                    size="sm"
                    tooltip={removeRefusal ?? COPY.removeSize}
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
                    }}
                  >
                    <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                  </TooltipIconButton>
                  <div className="col-span-2 col-start-2 break-all px-1 text-[11px] leading-4 text-secondary" id={descriptionId}>
                    {row.fileName}
                    {row.error ? <p className="mt-0.5 font-medium text-primary">{row.error}</p> : null}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        {widthSetLauncher}
      </>}
      {error ? (
        <div
          className="rounded-floating bg-danger-surface px-3 py-2 text-[11px] leading-4 text-primary"
          role="alert"
        >
          {error}
        </div>
      ) : null}
    </section>
  );
}
