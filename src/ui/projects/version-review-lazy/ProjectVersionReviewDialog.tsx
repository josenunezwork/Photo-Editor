import { useId, useLayoutEffect, type CSSProperties, type RefObject } from 'react';
import { Columns2, Minus, Plus, SplitSquareHorizontal } from 'lucide-react';

import { DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';

import { useVersionReviewPreviews } from './useVersionReviewPreviews';
import { useVersionReviewViewport, type DetailPatchRect } from './useVersionReviewViewport';
import {
  VERSION_REVIEW_COPY as COPY,
  versionReviewPreviewMessage,
  versionReviewPreviewStatus,
} from './versionReviewCopy';
import type {
  VersionReviewBodyProps,
  VersionReviewMetadata,
  VersionReviewPreview,
  VersionReviewSource,
} from './versionReviewModel';

const ACTION =
  'focus-ring rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50 '
  + DIALOG_ACTION_HEIGHT_CLASS;
const TOOL_BUTTON =
  'focus-ring inline-flex min-h-7 items-center justify-center gap-1 rounded px-2 text-[11px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:min-h-11';
const CHECKERBOARD_STYLE: CSSProperties = {
  backgroundImage:
    'conic-gradient(var(--checker-tint) 25%, transparent 0 50%, var(--checker-tint) 0 75%, transparent 0)',
  backgroundSize: '16px 16px',
};

function VersionLayer({
  label,
  source,
  preview,
  canvas,
  patchCanvas,
  patch,
  frameStyle,
  pixelated,
}: {
  readonly label: string;
  readonly source: VersionReviewSource;
  readonly preview: VersionReviewPreview;
  readonly canvas: RefObject<HTMLCanvasElement>;
  readonly patchCanvas: RefObject<HTMLCanvasElement>;
  readonly patch: DetailPatchRect | null;
  readonly frameStyle: CSSProperties | undefined;
  readonly pixelated: boolean;
}) {
  const metadata: VersionReviewMetadata | undefined =
    'metadata' in preview ? preview.metadata : undefined;
  const ready = preview.status === 'ready' && metadata !== undefined;

  return (
    <>
      <div
        className="pointer-events-none absolute left-0 top-0 origin-top-left"
        style={
          ready
            ? frameStyle
            : { inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }
        }
      >
        <canvas
          aria-label={COPY.image(label, source.title, source.tileDocumentId, metadata)}
          className={ready ? 'block h-full w-full max-w-none' : 'max-h-full max-w-full object-contain'}
          height={0}
          hidden={preview.status !== 'ready'}
          ref={canvas}
          role="img"
          style={pixelated ? { imageRendering: 'pixelated' } : undefined}
          width={0}
        />
        <canvas
          aria-hidden="true"
          className="pointer-events-none absolute block max-w-none"
          height={0}
          hidden={!ready || patch === null}
          ref={patchCanvas}
          style={
            ready && metadata && patch
              ? {
                  left: `${((patch.x / metadata.width) * 100).toFixed(4)}%`,
                  top: `${((patch.y / metadata.height) * 100).toFixed(4)}%`,
                  width: `${((patch.width / metadata.width) * 100).toFixed(4)}%`,
                  height: `${((patch.height / metadata.height) * 100).toFixed(4)}%`,
                  imageRendering: pixelated ? 'pixelated' : undefined,
                }
              : undefined
          }
          width={0}
        />
      </div>
      {preview.status !== 'ready' ? (
        <div className="absolute inset-0 flex items-center justify-center p-3">
          <p className="text-center text-[12px] leading-5 text-on-canvas">
            {versionReviewPreviewMessage(preview)}
          </p>
        </div>
      ) : null}
    </>
  );
}

function PaneHeader({
  label,
  source,
  preview,
  time,
}: {
  readonly label: string;
  readonly source: VersionReviewSource;
  readonly preview: VersionReviewPreview;
  readonly time: string;
}) {
  const metadata = 'metadata' in preview ? preview.metadata : undefined;
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 px-1 pb-1.5 text-[11px]">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <h3 className="text-[12px] font-semibold text-primary">{label}</h3>
        <span className="truncate text-primary">{source.title}</span>
        <span className="numeric text-secondary">
          {metadata ? COPY.metadata(metadata) : source.originalHandle ? COPY.original : COPY.fidelity(source.fidelity)}
        </span>
      </div>
      <div className="flex items-center gap-2 text-secondary">
        <span>{time}</span>
        {!source.originalHandle ? <details className="relative">
          <summary className="focus-ring cursor-pointer rounded px-1 hover:bg-hover">
            {COPY.details}
          </summary>
          <p className="mt-1 break-all rounded border border-border bg-panel p-1.5 text-[10px]">
            {COPY.snapshot(source.tileDocumentId)}
          </p>
        </details> : null}
      </div>
    </div>
  );
}

/** The resident shell owns modal/focus lifetime; this first-use body owns local read/display only. */
export function ProjectVersionReviewDialog(props: VersionReviewBodyProps) {
  const chooserId = useId();
  const previews = useVersionReviewPreviews(props);
  const viewport = useVersionReviewViewport({
    headTileId: props.target.head.tileDocumentId,
    versionTileId: previews.chosen.tileDocumentId,
    versionOriginal: previews.chosen.originalHandle ? previews.chosen : undefined,
    headPreview: previews.head,
    versionPreview: previews.version,
    current: props.current,
    prepare: props.prepare,
  });

  useLayoutEffect(() => {
    previews.repaint();
    viewport.repaintPatches();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Repaint only when layout mode swaps canvas elements.
  }, [viewport.mode]);

  const headMeta = 'metadata' in previews.head ? previews.head.metadata : undefined;
  const versionMeta = 'metadata' in previews.version ? previews.version.metadata : undefined;
  const pixelated = viewport.effectiveScale > 1.05;
  const pannable = viewport.zoomMode !== 'fit';

  return (
    <div
      className="mt-2 flex min-w-0 flex-col gap-2.5"
      data-version-review-detail-state={viewport.detailState}
      data-version-review-surface="true"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-panel-raised p-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <label className="shrink-0 text-[11px] font-medium text-secondary" htmlFor={chooserId}>
            {COPY.choose}
          </label>
          <select
            className="focus-ring min-h-8 min-w-[200px] flex-1 rounded border border-control bg-input px-2 text-[12px] text-primary [@media(pointer:coarse)]:min-h-11"
            id={chooserId}
            onChange={(event) => previews.choose(event.currentTarget.value)}
            value={previews.chosen.id}
          >
            {props.target.versions.map((version) => (
              <option key={version.id} value={version.id}>
                {version.originalHandle ? COPY.original : version.description + ' · ' + COPY.fidelity(version.fidelity)}
              </option>
            ))}
          </select>
        </div>

        <div
          aria-label={COPY.compareModeLabel}
          className="inline-flex items-center gap-0.5 rounded bg-inset p-0.5"
          role="group"
        >
          <button
            aria-pressed={viewport.mode === 'side-by-side'}
            className={`${TOOL_BUTTON} ${viewport.mode === 'side-by-side' ? 'bg-panel-raised font-medium' : 'text-secondary'}`}
            onClick={() => viewport.setMode('side-by-side')}
            type="button"
          >
            <Columns2 aria-hidden="true" className="h-3.5 w-3.5" />
            {COPY.sideBySide}
          </button>
          <button
            aria-pressed={viewport.mode === 'split'}
            className={`${TOOL_BUTTON} ${viewport.mode === 'split' ? 'bg-panel-raised font-medium' : 'text-secondary'}`}
            onClick={() => viewport.setMode('split')}
            type="button"
          >
            <SplitSquareHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
            {COPY.split}
          </button>
        </div>

        <div
          aria-label={COPY.zoomGroupLabel}
          className="inline-flex flex-wrap items-center gap-1 rounded bg-inset p-0.5"
          role="group"
        >
          <button
            aria-label={COPY.zoomOut}
            className={TOOL_BUTTON}
            onClick={() => viewport.stepZoom(-1)}
            type="button"
          >
            <Minus aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
          <span
            className="numeric min-w-[4.5rem] px-1 text-center text-[11px] font-medium text-primary"
            data-version-review-zoom-readout="true"
          >
            {COPY.zoomPercent(viewport.effectiveScale, viewport.zoomMode === 'fit')}
          </span>
          <button
            aria-label={COPY.zoomIn}
            className={TOOL_BUTTON}
            onClick={() => viewport.stepZoom(1)}
            type="button"
          >
            <Plus aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
          <button
            aria-pressed={viewport.zoomMode === 'fit'}
            className={`${TOOL_BUTTON} ${viewport.zoomMode === 'fit' ? 'bg-panel-raised font-medium' : 'text-secondary'}`}
            onClick={viewport.setZoomToFit}
            type="button"
          >
            {COPY.fit}
          </button>
          <button
            aria-pressed={viewport.zoomMode === 'scale' && Math.abs(viewport.effectiveScale - 0.5) < 0.01}
            className={`${TOOL_BUTTON} numeric ${viewport.zoomMode === 'scale' && Math.abs(viewport.effectiveScale - 0.5) < 0.01 ? 'bg-panel-raised font-medium' : 'text-secondary'}`}
            onClick={() => viewport.setZoomScale(0.5)}
            type="button"
          >
            {COPY.halfSize}
          </button>
          <button
            aria-pressed={viewport.zoomMode === 'scale' && Math.abs(viewport.effectiveScale - 1) < 0.01}
            className={`${TOOL_BUTTON} numeric ${viewport.zoomMode === 'scale' && Math.abs(viewport.effectiveScale - 1) < 0.01 ? 'bg-panel-raised font-medium' : 'text-secondary'}`}
            data-version-review-zoom-100="true"
            onClick={() => viewport.setZoomScale(1)}
            type="button"
          >
            {COPY.actualSize}
          </button>
          <button
            aria-pressed={viewport.zoomMode === 'scale' && Math.abs(viewport.effectiveScale - 2) < 0.01}
            className={`${TOOL_BUTTON} numeric ${viewport.zoomMode === 'scale' && Math.abs(viewport.effectiveScale - 2) < 0.01 ? 'bg-panel-raised font-medium' : 'text-secondary'}`}
            onClick={() => viewport.setZoomScale(2)}
            type="button"
          >
            {COPY.doubleSize}
          </button>
          {viewport.isPanned ? (
            <button className={TOOL_BUTTON} onClick={viewport.resetPan} type="button">
              {COPY.centerView}
            </button>
          ) : null}
        </div>
      </div>

      {viewport.mode === 'side-by-side' ? (
        <div
          aria-busy={previews.busy}
          className="grid min-w-0 grid-cols-1 gap-2.5 sm:grid-cols-2"
          data-version-review-grid="side-by-side"
        >
          <section className="flex min-w-0 flex-col rounded border border-border bg-panel-raised p-2">
            <PaneHeader
              label={COPY.head}
              preview={previews.head}
              source={props.target.head}
              time={COPY.added(props.target.addedAt)}
            />
            <div
              className={`focus-ring relative h-[max(14rem,calc(100dvh-26rem))] min-w-0 select-none overflow-hidden rounded border border-border bg-canvas ${pannable ? 'cursor-grab active:cursor-grabbing' : ''}`}
              data-version-review-stage="head"
              onKeyDown={viewport.handleStageKeyDown}
              onPointerCancel={viewport.handlePointerUp}
              onPointerDown={viewport.handlePanPointerDown}
              onPointerMove={viewport.handlePointerMove}
              onPointerUp={viewport.handlePointerUp}
              onWheel={viewport.handleStageWheel}
              ref={viewport.stageRef}
              role="region"
              aria-label={COPY.head}
              style={CHECKERBOARD_STYLE}
              tabIndex={0}
            >
              <VersionLayer
                canvas={previews.headCanvas}
                frameStyle={viewport.frameTransform(headMeta)}
                label={COPY.head}
                patch={viewport.headPatch}
                patchCanvas={viewport.headPatchCanvas}
                pixelated={pixelated}
                preview={previews.head}
                source={props.target.head}
              />
            </div>
          </section>

          <section className="flex min-w-0 flex-col rounded border border-border bg-panel-raised p-2">
            <PaneHeader
              label={COPY.version}
              preview={previews.version}
              source={previews.chosen}
              time={previews.chosen.originalHandle ? COPY.added(previews.chosen.savedAt) : COPY.saved(previews.chosen.savedAt)}
            />
            <div
              className={`focus-ring relative h-[max(14rem,calc(100dvh-26rem))] min-w-0 select-none overflow-hidden rounded border border-border bg-canvas ${pannable ? 'cursor-grab active:cursor-grabbing' : ''}`}
              data-version-review-stage="version"
              onKeyDown={viewport.handleStageKeyDown}
              onPointerCancel={viewport.handlePointerUp}
              onPointerDown={viewport.handlePanPointerDown}
              onPointerMove={viewport.handlePointerMove}
              onPointerUp={viewport.handlePointerUp}
              onWheel={viewport.handleStageWheel}
              role="region"
              aria-label={COPY.version}
              style={CHECKERBOARD_STYLE}
              tabIndex={0}
            >
              <VersionLayer
                canvas={previews.versionCanvas}
                frameStyle={viewport.frameTransform(versionMeta)}
                label={COPY.version}
                patch={viewport.versionPatch}
                patchCanvas={viewport.versionPatchCanvas}
                pixelated={pixelated}
                preview={previews.version}
                source={previews.chosen}
              />
            </div>
          </section>
        </div>
      ) : (
        <section
          aria-busy={previews.busy}
          className="flex min-w-0 flex-col rounded border border-border bg-panel-raised p-2"
          data-version-review-grid="split"
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <PaneHeader
              label={COPY.head}
              preview={previews.head}
              source={props.target.head}
              time={COPY.added(props.target.addedAt)}
            />
            <PaneHeader
              label={COPY.version}
              preview={previews.version}
              source={previews.chosen}
              time={previews.chosen.originalHandle ? COPY.added(previews.chosen.savedAt) : COPY.saved(previews.chosen.savedAt)}
            />
          </div>
          <div
            aria-label={COPY.compareModeLabel}
            className={`focus-ring relative h-[max(14rem,calc(100dvh-28rem))] min-w-0 select-none overflow-hidden rounded border border-border bg-canvas ${pannable ? 'cursor-grab active:cursor-grabbing' : ''}`}
            data-version-review-stage="split"
            onKeyDown={viewport.handleStageKeyDown}
            onPointerCancel={viewport.handlePointerUp}
            onPointerDown={viewport.handlePanPointerDown}
            onPointerMove={viewport.handlePointerMove}
            onPointerUp={viewport.handlePointerUp}
            onWheel={viewport.handleStageWheel}
            ref={viewport.stageRef}
            role="region"
            style={CHECKERBOARD_STYLE}
            tabIndex={0}
          >
            <VersionLayer
              canvas={previews.versionCanvas}
              frameStyle={viewport.frameTransform(versionMeta)}
              label={COPY.version}
              patch={viewport.versionPatch}
              patchCanvas={viewport.versionPatchCanvas}
              pixelated={pixelated}
              preview={previews.version}
              source={previews.chosen}
            />
            <div
              className="pointer-events-none absolute inset-0 overflow-hidden"
              style={{ clipPath: `inset(0 ${(100 - viewport.splitPercent).toFixed(2)}% 0 0)` }}
            >
              <VersionLayer
                canvas={previews.headCanvas}
                frameStyle={viewport.frameTransform(headMeta)}
                label={COPY.head}
                patch={viewport.headPatch}
                patchCanvas={viewport.headPatchCanvas}
                pixelated={pixelated}
                preview={previews.head}
                source={props.target.head}
              />
            </div>
            <div
              aria-hidden="true"
              className="absolute inset-y-0 z-10 w-6 -translate-x-1/2 cursor-ew-resize"
              data-version-review-split-handle="true"
              onPointerDown={viewport.handleSplitPointerDown}
              style={{ left: `${viewport.splitPercent.toFixed(2)}%` }}
            >
              <div className="mx-auto h-full w-0.5 bg-primary shadow-sm" />
              <div className="absolute left-1/2 top-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-control bg-panel-raised text-[10px] text-primary shadow-md">
                ↔
              </div>
            </div>
            <span className="pointer-events-none absolute left-2 top-2 z-10 rounded border border-border bg-panel-raised px-2 py-0.5 text-[11px] font-medium text-primary">
              {COPY.head}
            </span>
            <span className="pointer-events-none absolute right-2 top-2 z-10 rounded border border-border bg-panel-raised px-2 py-0.5 text-[11px] font-medium text-primary">
              {COPY.version}
            </span>
          </div>
          <div className="mt-1.5 flex items-center gap-2 px-1">
            <span className="text-[11px] text-secondary">{COPY.head}</span>
            <input
              aria-label={COPY.splitSliderLabel}
              aria-valuetext={COPY.splitValueText(viewport.splitPercent)}
              className="focus-ring h-6 flex-1 accent-accent"
              max={100}
              min={0}
              onChange={(event) => viewport.setSplitPercent(Number(event.currentTarget.value))}
              type="range"
              value={Math.round(viewport.splitPercent)}
            />
            <span className="text-[11px] text-secondary">{COPY.version}</span>
          </div>
        </section>
      )}

      <p aria-atomic="true" className="sr-only" role="status">
        {previews.chosen.description
          + ' · '
          + versionReviewPreviewStatus(COPY.head, previews.head)
          + ' · '
          + versionReviewPreviewStatus(COPY.version, previews.version)}
      </p>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 space-y-0.5 text-[11px] leading-4 text-secondary">
          <p>{COPY.fitted} {COPY.panHint}</p>
          <p>{previews.chosen.originalHandle ? COPY.originalNotice : COPY.actionNotice}</p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <button
            className={ACTION}
            disabled={previews.busy || Boolean(previews.chosen.originalHandle)}
            onClick={() => props.openCopy(previews.chosen.id)}
            type="button"
          >
            {COPY.open}
          </button>
          <button
            className={ACTION}
            disabled={previews.busy || Boolean(previews.chosen.originalHandle)}
            onClick={() => props.restore(previews.chosen.id)}
            type="button"
          >
            {COPY.restore}
          </button>
        </div>
      </div>
    </div>
  );
}
