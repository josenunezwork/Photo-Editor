import { useCallback, useRef, type ReactNode } from 'react';

import { ImageIcon } from 'lucide-react';

import { hasLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { CullPreviewCanvas } from './CullPreviewCanvas';
import { documentSourceBadge } from './detailModel';
import type { useCullPaneZoom } from './useCullPaneZoom';
import type { useCullPreviewWorkflow } from './useCullPreviewWorkflow';
import { useLibraryThumbnailSource } from './useLibraryThumbnailSource';
import {
  CULL_PREVIEW_LOADING,
  CULL_PREVIEW_LOAD,
  CULL_PREVIEW_LOAD_LABEL,
  CULL_PREVIEW_RETRY,
  CULL_PREVIEW_RETRY_LABEL,
  CULL_PREVIEW_THUMBNAIL,
  CULL_PREVIEW_STORED_THUMBNAIL,
  CULL_PREVIEW_NOT_LOADED,
  CULL_PREVIEW_SNAPSHOT_THUMBNAIL,
  CULL_PREVIEW_UNAVAILABLE,
  CULL_PREVIEW_SAVED_COMPOSITE,
  CULL_PREVIEW_RASTER,
  CULL_PREVIEW_FITTED,
  CULL_PREVIEW_ZOOMED,
  CULL_PREVIEW_ZOOMED_INACTIVE,
} from './cullPreviewCopy';
import { EnergyMark } from '@/ui/primitives/energyEdge';
import { energyView } from '@/ui/primitives/energy';
const WORKING_VIEW = energyView('working');

export function CullPreviewPane({
  current,
  preview,
  zoom,
  arrivalHighlighted,
  onFocusedControlRemoved,
  onZoom,
  side,
  focused,
  heading,
  select,
  selectLabel,
}: {
  current: LibraryDocumentRef;
  preview: ReturnType<typeof useCullPreviewWorkflow>;
  zoom: ReturnType<typeof useCullPaneZoom>;
  arrivalHighlighted: boolean;
  onFocusedControlRemoved: (control: HTMLButtonElement) => void;
  onZoom: () => void;
  side?: 'reference' | 'challenger';
  focused?: boolean;
  heading?: ReactNode;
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
  const storedThumbnail = useLibraryThumbnailSource(current.thumbnail);
  const hasStoredThumbnail = hasLibraryThumbnail(current.thumbnail);
  const isSnapshot = current.source.kind === 'snapshot';
  const isHandle = current.source.kind === 'handle';
  const isPlaceholder = current.source.kind === 'placeholder';

  return (
    <section
      className={side
        ? `flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden rounded border p-1.5 ${focused ? 'border-accent' : 'border-border'}`
        : 'flex min-h-0 w-full flex-1 flex-col items-center gap-3'}
      data-cull-pane={side}
      data-cull-pane-document={side ? current.id : undefined}
      data-cull-pane-focused={side ? focused : undefined}
    >
      {heading}
      <div
        className={`relative min-h-0 w-full flex-1 overflow-auto rounded ${arrivalHighlighted ? 'ring-2 ring-accent' : ''}`}
        data-cull-arrival-highlight={arrivalHighlighted ? 'true' : undefined}
        data-cull-preview-viewport="true"
        onClick={preview.pixels ? undefined : select}
        onPointerLeave={() => {
          zoomPointerRef.current.hover = null;
        }}
        onPointerMove={(event) => {
          zoomPointerRef.current.hover = { clientX: event.clientX, clientY: event.clientY };
        }}
        ref={previewViewportRef}
      >
        {preview.pixels ? (
          <CullPreviewCanvas
            documentId={current.id}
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
            className="absolute inset-0 h-full w-full rounded object-contain opacity-90 shadow-2xl shadow-black/50"
            data-cull-preview-thumbnail="true"
            src={storedThumbnail}
          />
        ) : (
          <div className="grid h-40 w-56 place-items-center rounded bg-input text-muted">
            <ImageIcon aria-hidden="true" className="h-10 w-10" />
          </div>
        )}
      </div>
      <div className="flex max-w-full shrink-0 flex-col items-center gap-2 text-center">
        <div className="flex flex-col items-center">
          {preview.pixels ? (
            // Not a live region: the same hint under every photo must not be re-announced on each arrow press.
            <span className="text-[11px] leading-4 text-on-canvas" data-cull-preview-kind="true">
              {zoomed
                ? focused ? CULL_PREVIEW_ZOOMED : CULL_PREVIEW_ZOOMED_INACTIVE
                : preview.pixels.previewKind === 'saved-composite'
                  ? CULL_PREVIEW_SAVED_COMPOSITE : focused ? CULL_PREVIEW_RASTER : CULL_PREVIEW_FITTED}
            </span>
          ) : null}
          <span aria-live="polite" className="text-[11px] leading-4 text-on-canvas" data-cull-preview-status="true" role="status">
            {preview.pixels ? null
              : isHandle ? hasStoredThumbnail ? CULL_PREVIEW_THUMBNAIL : CULL_PREVIEW_NOT_LOADED
                : isSnapshot && hasStoredThumbnail
                  ? preview.loading ? CULL_PREVIEW_STORED_THUMBNAIL : CULL_PREVIEW_SNAPSHOT_THUMBNAIL
                  : isSnapshot && !preview.loading ? CULL_PREVIEW_UNAVAILABLE
                  : null}
          </span>
        </div>
        <span aria-live="polite" className="text-[12px] text-on-canvas" role="status">
          {preview.loading ? (
            <span className="inline-flex items-center gap-1.5" data-cull-preview-loading="true">
              <span aria-hidden="true" className="inline-flex"><EnergyMark view={WORKING_VIEW} ask={false} /></span>
              {CULL_PREVIEW_LOADING}
            </span>
          ) : null}
        </span>
        {isHandle && preview.error ? (
          <button
            aria-disabled={preview.loading || preview.pixels !== null}
            aria-label={CULL_PREVIEW_LOAD_LABEL}
            className="focus-ring inline-flex min-h-7 items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-2.5 py-1 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-action hover:ring-1 hover:ring-inset hover:ring-action-border hover:text-white aria-disabled:cursor-wait aria-disabled:opacity-60 [@media(pointer:coarse)]:min-h-11"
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
            className="focus-ring rounded border border-border bg-panel-raised px-2.5 py-1 text-[12px] font-medium text-primary hover:bg-hover aria-disabled:cursor-wait aria-disabled:opacity-60 [@media(pointer:coarse)]:min-h-11"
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
