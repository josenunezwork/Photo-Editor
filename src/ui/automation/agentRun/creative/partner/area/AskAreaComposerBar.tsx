import { useEffect } from 'react';
import { Brush, MousePointerClick, X } from 'lucide-react';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { ASK_AREA_COPY } from './askAreaCopy';
import {
  cancelAskAreaPendingRequest,
  askAreaClearedBySize,
  clearAskMarkedArea,
  hasMarkedAskAreaBefore,
  toggleAskAreaToolMode,
  useActiveAskArea,
  useAskAreaSurfaceFocused,
} from './askAreaState';
import { useAskAreaSelectorDownload } from './askAreaSelectorDownload';
import { prefetchAskAreaSelector } from './askAreaSegmentation';

/** Hovering or focusing Point or Brush starts the object finder on its way, so the first click finds it warm. */
const warmSelector = () => { void prefetchAskAreaSelector(); };

export interface AskAreaComposerBarProps {
  readonly disabled?: boolean;
  readonly includeTools?: boolean;
}

/** Ghost tools inside the composer surface; the one that is on takes the accent wash, never coral. */
function toggleButtonClass(active: boolean): string {
  return `focus-ring ask-focus-ring inline-flex h-7 items-center gap-1 rounded px-2 text-[12px] font-medium leading-4 transition-colors duration-150 ease-pro disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:h-11 ${
    active
      ? 'bg-accent-surface text-primary'
      : 'text-secondary hover:bg-hover hover:text-primary'
  }`;
}

/**
 * Inline gesture buttons (`Point at Object` and `Brush Area`) mounted inside AskComposer's surface
 * tools row so marking an area is one click away without adding idle vertical height.
 */
export function AskAreaComposerTools({ disabled = false }: { readonly disabled?: boolean }) {
  const openDocument = useDocumentExceptEffectPreview();
  const area = useActiveAskArea(openDocument);
  if (!openDocument) return null;

  return (
    <div
      role="group"
      aria-label={ASK_AREA_COPY.areaControlsGroup}
      data-ask-area-tools="true"
      className="inline-flex shrink-0 items-center gap-0.5"
    >
      {/* A tool that is on says what to do in the hint below; its tooltip stays shut so Esc reaches the marking. */}
      <Tooltip content={ASK_AREA_COPY.pointToolTooltip} side="top" {...(area.toolMode === 'point' ? { open: false } : {})}>
        <button
          type="button"
          data-ask-area-tool="point"
          aria-label={ASK_AREA_COPY.pointToolLabel}
          aria-pressed={area.toolMode === 'point'}
          disabled={disabled || area.finding}
          className={toggleButtonClass(area.toolMode === 'point')}
          onPointerEnter={warmSelector}
          onFocus={warmSelector}
          onClick={(event) => { toggleAskAreaToolMode('point'); if (event.detail === 0) focusAskAreaSurface(); }}
        >
          <MousePointerClick size={14} aria-hidden="true" />
          <span>{ASK_AREA_COPY.pointToolShort}</span>
        </button>
      </Tooltip>
      <Tooltip content={ASK_AREA_COPY.brushToolTooltip} side="top" {...(area.toolMode === 'brush' ? { open: false } : {})}>
        <button
          type="button"
          data-ask-area-tool="brush"
          aria-label={ASK_AREA_COPY.brushToolLabel}
          aria-pressed={area.toolMode === 'brush'}
          disabled={disabled || area.finding}
          className={toggleButtonClass(area.toolMode === 'brush')}
          onPointerEnter={warmSelector}
          onFocus={warmSelector}
          onClick={(event) => { toggleAskAreaToolMode('brush'); if (event.detail === 0) focusAskAreaSurface(); }}
        >
          <Brush size={14} aria-hidden="true" />
          <span>{ASK_AREA_COPY.brushToolShort}</span>
        </button>
      </Tooltip>
    </div>
  );
}

/** A keyboard press of Point or Brush moves focus to the photo, where arrow keys mark a box. */
function focusAskAreaSurface(): void {
  requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-ask-area-surface]')?.focus({ preventScroll: true }));
}

/**
 * Shows the `"This area"` chip when an area is marked and a short live instruction while an area
 * gesture is active; renders nothing when idle with no marked area so vertical chrome stays unchanged.
 */
export function AskAreaComposerBar({
  disabled = false,
  includeTools = false,
}: AskAreaComposerBarProps) {
  const openDocument = useDocumentExceptEffectPreview();
  const area = useActiveAskArea(openDocument);
  const rawDownload = useAskAreaSelectorDownload();
  const surfaceFocused = useAskAreaSurfaceFocused();
  const hasPhoto = openDocument !== null;
  // Ask is open with a photo: the object finder loads in idle time on a machine that can run it, unless the person
  // asked the browser to save data.
  useEffect(() => {
    if (!hasPhoto) return undefined;
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
    if (saveData) return undefined;
    const idle = globalThis.requestIdleCallback;
    if (typeof idle !== 'function') {
      const timer = setTimeout(warmSelector, 1500);
      return () => clearTimeout(timer);
    }
    const handle = idle(warmSelector, { timeout: 4000 });
    return () => globalThis.cancelIdleCallback?.(handle);
  }, [hasPhoto]);
  if (!openDocument) return null;

  // An idle-time download stays quiet; it shows (short status and Cancel) once a tool is armed or a mark waits on it.
  const download = rawDownload && (area.toolMode !== 'idle' || area.finding) ? rawDownload : null;
  const percent = download ? Math.floor((100 * download.loaded) / Math.max(1, download.total)) : 0;
  const toolHint = download
    ? ASK_AREA_COPY.selectorDownload(percent)
    : area.finding
    ? ASK_AREA_COPY.findingObject
    : area.pendingRequest !== null && area.toolMode !== 'idle'
      ? ASK_AREA_COPY.pendingDragHint(area.pendingRequest.prompt)
      : area.toolMode !== 'idle' && surfaceFocused
        ? ASK_AREA_COPY.keyboardMark
        : area.toolMode === 'point'
          ? ASK_AREA_COPY.pointHint
          : area.toolMode === 'brush'
            ? (area.hasArea ? ASK_AREA_COPY.brushRefineHint : ASK_AREA_COPY.brushHint)
            : null;
  const sizeNotice = !area.hasArea && askAreaClearedBySize(openDocument);
  // Until the first mark on this device, the bar says what marking is for, wherever the tools themselves sit.
  const firstRunHint = !area.hasArea && area.toolMode === 'idle' && !hasMarkedAskAreaBefore();
  const shownHint = toolHint ?? (sizeNotice ? ASK_AREA_COPY.clearedBySize : firstRunHint ? ASK_AREA_COPY.firstRunHint : null);

  if (!includeTools && !area.hasArea && shownHint === null) {
    return null;
  }

  return (
    <div className="grid gap-1" data-ask-area-bar="true">
      {area.hasArea || includeTools ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {area.hasArea ? (
            <span
              data-ask-area-chip="true"
              data-ask-area-source={area.source ?? 'ask'}
              className="inline-flex min-h-6 items-center gap-1 rounded-full border border-ask bg-ask-muted py-0.5 pl-2.5 pr-1 text-[12px] font-medium leading-4 text-primary"
            >
              <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-ask" />
              <span>{ASK_AREA_COPY.thisArea}</span>
              <button
                type="button"
                aria-label={ASK_AREA_COPY.removeArea}
                title={ASK_AREA_COPY.removeAreaTooltip}
                disabled={disabled}
                className="focus-ring ask-focus-ring inline-flex h-5 w-5 items-center justify-center rounded-full text-primary hover:bg-hover disabled:opacity-50"
                onClick={() => clearAskMarkedArea(openDocument)}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </span>
          ) : null}
          {includeTools ? <AskAreaComposerTools disabled={disabled} /> : null}
        </div>
      ) : null}
      {shownHint ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* The first-run hint is a standing instruction, not news: only live hints are announced. */}
          <p role={toolHint !== null || sizeNotice ? 'status' : undefined} data-ask-area-hint="true" className="text-[11px] leading-4 text-secondary">
            {shownHint}
          </p>
          {download ? (
            // The visible progress is the arc round the click on the photo; this one is for assistive technology.
            <span
              role="progressbar"
              data-ask-area-selector-progress="true"
              aria-label={ASK_AREA_COPY.selectorDownloadLabel}
              aria-valuemin={0}
              aria-valuemax={download.total}
              aria-valuenow={download.loaded}
              className="sr-only"
            />
          ) : null}
          {download ? (
            <button
              type="button"
              data-ask-area-selector-cancel="true"
              title={ASK_AREA_COPY.selectorCancelTooltip}
              className="focus-ring ask-focus-ring inline-flex min-h-5 items-center rounded px-1.5 py-0.5 text-[11px] leading-4 text-secondary hover:bg-hover hover:text-primary"
              onClick={() => download.cancel()}
            >
              {ASK_AREA_COPY.cancelPendingDrag}
            </button>
          ) : area.pendingRequest !== null && area.toolMode !== 'idle' ? (
            <button
              type="button"
              data-ask-area-cancel="true"
              className="focus-ring ask-focus-ring inline-flex min-h-5 items-center rounded px-1.5 py-0.5 text-[11px] leading-4 text-secondary hover:bg-hover hover:text-primary"
              onClick={() => cancelAskAreaPendingRequest()}
            >
              {ASK_AREA_COPY.cancelPendingDrag}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The composer's question while an area is active, so the box itself says the request is about that area;
 * null when there is none and the composer keeps its ordinary question.
 */
export function useAskAreaComposerQuestion(enabled: boolean): string | null {
  const openDocument = useDocumentExceptEffectPreview();
  const area = useActiveAskArea(enabled ? openDocument : null);
  return area.hasArea ? ASK_AREA_COPY.composerQuestion : null;
}
