import { WaitBlock } from '@/ui/primitives/Waiting';
import { useCallback, useRef, type ReactNode } from 'react';

import { ImageIcon } from 'lucide-react';

import { isAnyLinkedSource } from '@/lib/library/linkedSource';
import { hasLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { CullPreviewCanvas } from './CullPreviewCanvas';
import { documentSourceBadge } from './detailModel';
import type { useCullPaneZoom } from './useCullPaneZoom';
import type { useCullPreviewWorkflow } from './useCullPreviewWorkflow';
import { useLibraryThumbnail } from './useLibraryThumbnailSource';
import {
  CULL_PREVIEW_LOADING,
  CULL_PREVIEW_LOAD,
  CULL_PREVIEW_LOAD_LABEL,
  CULL_PREVIEW_RETRY,
  CULL_PREVIEW_RETRY_LABEL,
  CULL_PREVIEW_KEYS,
  CULL_PREVIEW_STORED_THUMBNAIL,
  CULL_PREVIEW_UNAVAILABLE,
  CULL_PREVIEW_RASTER,
  CULL_PREVIEW_FITTED,
  CULL_PREVIEW_ZOOMED,
  CULL_PREVIEW_ZOOMED_INACTIVE,
  CULL_PREVIEW_ZOOMED_KEYS,
} from './cullPreviewCopy';
import { BusyMark } from '@/ui/primitives/BusyMark';

export function CullPreviewPane({
  current,
  preview,
  zoom,
  arrivalHighlighted,
  onFocusedControlRemoved,
  onPan,
  onPointerInside,
  onZoom,
  side,
  focused,
  heading,
  note,
  select,
  selectLabel,
}: {
  current: LibraryDocumentRef;
  preview: ReturnType<typeof useCullPreviewWorkflow>;
  zoom: ReturnType<typeof useCullPaneZoom>;
  arrivalHighlighted: boolean;
  onFocusedControlRemoved: (control: HTMLButtonElement) => void;
  /** The view moved, by a drag, the wheel or the zoom itself. */
  onPan?: () => void;
  onPointerInside?: (inside: boolean) => void;
  onZoom: () => void;
  side?: 'reference' | 'challenger';
  focused?: boolean;
  heading?: ReactNode;
  /** Takes the place of the key line, and of the loading line, for as long as the caller gives it. */
  note?: string;
  select?: () => void;
  selectLabel?: string;
}) {
  const {
    pointerRef: zoomPointerRef, position: zoomPosition, viewportRef: previewViewportRef, zoomed,
  } = zoom;
  const previewControlRef = useRef<HTMLButtonElement | null>(null);
  const bindPreviewControl = useCallback((element: HTMLButtonElement | null) => {
    const previous = previewControlRef.current;
    previewControlRef.current = element;
    if (!element && previous && document.activeElement === previous) onFocusedControlRemoved(previous);
  }, [onFocusedControlRemoved]);
  const { source: storedThumbnail, pending: thumbnailPending } = useLibraryThumbnail(current.thumbnail);
  const hasStoredThumbnail = hasLibraryThumbnail(current.thumbnail);
  const isSnapshot = current.source.kind === 'snapshot';
  const isHandle = isAnyLinkedSource(current.source);
  const isPlaceholder = current.source.kind === 'placeholder';
  // A linked photo counts as waiting from its first frame, before its read has started.
  const waiting = preview.loading || (isHandle && !preview.pixels && !preview.error);
  // The marking keys work on a photo that lives elsewhere too, so its row is not left empty.
  const showHint = note !== undefined || (!waiting && (preview.pixels !== null || isPlaceholder));
  const hint = note ?? (side
    ? zoomed
      ? focused ? CULL_PREVIEW_ZOOMED : CULL_PREVIEW_ZOOMED_INACTIVE
      : focused ? CULL_PREVIEW_RASTER : CULL_PREVIEW_FITTED
    : zoomed ? CULL_PREVIEW_ZOOMED_KEYS : CULL_PREVIEW_KEYS);

  return (
    <section
      className={side
        ? `flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden rounded border p-1.5 ${focused ? 'border-accent ring-1 ring-accent' : 'border-border'}`
        : 'flex min-h-0 w-full flex-1 flex-col items-center gap-3'}
      data-cull-pane={side}
      data-cull-pane-document={side ? current.id : undefined}
      data-cull-pane-focused={side ? focused : undefined}
    >
      {heading}
      <div
        className="relative min-h-0 w-full flex-1 overflow-auto rounded"
        data-cull-arrival-highlight={arrivalHighlighted ? 'true' : undefined}
        data-cull-preview-viewport="true"
        onClick={preview.pixels ? undefined : select}
        onPointerLeave={() => {
          zoomPointerRef.current.hover = null;
          onPointerInside?.(false);
        }}
        onPointerMove={(event) => {
          zoomPointerRef.current.hover = { clientX: event.clientX, clientY: event.clientY };
          onPointerInside?.(true);
        }}
        onScroll={onPan}
        ref={previewViewportRef}
      >
        {preview.pixels ? (
          <CullPreviewCanvas
            documentId={current.id}
            fullSize={preview.showingDisplayFallback && preview.pixels.width < current.width ? current : undefined}
            onSelect={select}
            onToggleZoom={onZoom}
            pixels={preview.pixels}
            pointerRef={zoomPointerRef}
            position={zoomPosition}
            selectLabel={selectLabel}
            viewportRef={previewViewportRef}
            zoomed={zoomed}
          />
        ) : storedThumbnail ? (
          <img
            alt=""
            className="absolute inset-0 h-full w-full object-contain"
            data-cull-preview-thumbnail="true"
            src={storedThumbnail}
          />
        ) : waiting || thumbnailPending ? <WaitBlock className="wait-quiet h-40 w-56" /> : (
          <div className="grid h-40 w-56 place-items-center rounded bg-input text-muted">
            <ImageIcon aria-hidden="true" className="h-10 w-10" />
          </div>
        )}
        {/* Around the picture, not the stage: a frame on the black stage reads as keyboard focus. */}
        {arrivalHighlighted && !zoomed ? <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center [container-type:size]">
          <div className="ring-2 ring-inset ring-accent" style={{ aspectRatio: `${current.width} / ${current.height}`, width: `min(100cqw, ${100 * current.width / current.height}cqh)` }} />
        </div> : null}
      </div>
      <div className="flex max-w-full shrink-0 flex-col items-center gap-2 text-center">
        {/* One fixed row in every state: a caption that grew or shrank would resize the photo on each step. */}
        <div className="flex h-5 max-w-full items-center justify-center text-[11px] leading-4 text-on-canvas">
          {showHint ? (
            // Not a live region: the same hint under every photo must not be re-announced on each arrow press.
            <span className="truncate" data-cull-preview-kind="true">{hint}</span>
          ) : null}
          <span aria-live="polite" className="truncate" data-cull-preview-status="true" role="status">
            {waiting && note === undefined ? (
              <span className="wait-quiet inline-flex items-center gap-1.5" data-cull-preview-loading="true">
                <span aria-hidden="true" className="inline-flex"><BusyMark size={14} /></span>
                {CULL_PREVIEW_LOADING}
              </span>
            ) : showHint ? null
              : hasStoredThumbnail ? CULL_PREVIEW_STORED_THUMBNAIL
                : isSnapshot && !preview.error ? CULL_PREVIEW_UNAVAILABLE
                  : null}
          </span>
        </div>
        {isHandle && preview.error ? (
          <button
            aria-disabled={preview.loading || preview.pixels !== null}
            aria-label={CULL_PREVIEW_LOAD_LABEL}
            className="focus-ring inline-flex min-h-7 items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-2.5 py-1 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-action hover:ring-1 hover:ring-inset hover:ring-action-border hover:text-on-action aria-disabled:cursor-wait aria-disabled:opacity-60 [@media(pointer:coarse)]:min-h-11"
            data-cull-load-preview="true"
            onClick={() => { if (!preview.loading && !preview.pixels) void preview.loadFullPreview(); }}
            ref={bindPreviewControl}
            type="button"
          >
            <ImageIcon aria-hidden="true" className="h-3.5 w-3.5" />
            {CULL_PREVIEW_LOAD}
          </button>
        ) : isSnapshot && preview.retryOffered ? (
          <button
            aria-disabled={preview.loading || preview.pixels !== null}
            aria-label={CULL_PREVIEW_RETRY_LABEL}
            className="btn btn-quiet focus-ring mo-press rounded border border-transparent bg-button-fill px-2.5 py-1 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
            data-cull-retry-preview="true"
            onClick={() => { if (!preview.loading && !preview.pixels) preview.retrySnapshot(); }}
            ref={bindPreviewControl}
            type="button"
          >
            {CULL_PREVIEW_RETRY}
          </button>
        ) : isPlaceholder ? (
          <span className="rounded border border-border bg-input px-2.5 py-1 text-[11px] font-medium text-muted" data-cull-placeholder="true">
            {documentSourceBadge(current)}
          </span>
        ) : null}
        {preview.error ? (
          <span
            className="rounded border border-danger bg-danger-surface px-2 py-1 text-[11px] leading-4 text-primary"
            data-cull-preview-error="true"
            data-cull-preview-unavailable={preview.error === CULL_PREVIEW_UNAVAILABLE ? 'true' : undefined}
            role="alert"
          >
            {preview.error}
          </span>
        ) : null}
      </div>
    </section>
  );
}
