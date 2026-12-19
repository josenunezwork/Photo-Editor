import { useId, useLayoutEffect, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, CircleHelp, Columns2, Minus, Plus, SplitSquareHorizontal } from 'lucide-react';

import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { Select } from '@/ui/primitives/Select';
import { CompareDividerArt, ComparePills, CompareSplitSlider } from '@/ui/primitives/compareSplit';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { TooltipIconButton } from '@/ui/primitives/TooltipIconButton';

import { useVersionReviewPreviews } from './useVersionReviewPreviews';
import { useVersionReviewViewport, type DetailPatchRect } from './useVersionReviewViewport';
import {
  VERSION_REVIEW_COPY as COPY,
  versionReviewPreviewMessage,
  versionReviewPreviewStatus,
} from './versionReviewCopy';
import {
  isOriginalVersionSource,
  type VersionReviewBodyProps,
  type VersionReviewMetadata,
  type VersionReviewPreview,
  type VersionReviewSource,
} from './versionReviewModel';

const CHECKERBOARD_STYLE: CSSProperties = {
  backgroundImage:
    'conic-gradient(var(--checker-tint) 25%, transparent 0 50%, var(--checker-tint) 0 75%, transparent 0)',
  backgroundSize: '16px 16px',
};

const SEGMENT_TRACK_CLASS = 'inline-flex flex-wrap items-center gap-0.5 rounded bg-control-fill-hover p-0.5';
const SEGMENT_BTN_BASE =
  'focus-ring inline-flex min-h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] text-[12px] font-medium transition-[color,background-color,box-shadow] duration-150 ease-pro motion-reduce:transition-none [@media(pointer:coarse)]:min-h-11';
const SEGMENT_BTN_TEXT = `${SEGMENT_BTN_BASE} px-2.5`;
const SEGMENT_BTN_ICON = `${SEGMENT_BTN_BASE} w-7 [@media(pointer:coarse)]:w-11`;
const SEGMENT_BTN_ACTIVE =
  'bg-elevated font-medium text-primary shadow-[0_1px_2px_rgba(0,0,0,0.2),0_0_0_0.5px_rgba(0,0,0,0.1)]';
const SEGMENT_BTN_IDLE = 'text-secondary hover:bg-button-fill hover:text-primary';
const SECONDARY_ACTION_CLASS =
  `btn btn-quiet focus-ring mo-press inline-flex ${DIALOG_ACTION_HEIGHT_CLASS} shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover`;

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
  accent = false,
  label,
  source,
  preview,
  time,
}: {
  readonly accent?: boolean;
  readonly label: string;
  readonly source: VersionReviewSource;
  readonly preview: VersionReviewPreview;
  readonly time?: string;
}) {
  const metadata = 'metadata' in preview ? preview.metadata : undefined;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-0.5 pb-2 text-[12px]">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span aria-hidden="true" className={'h-2 w-2 shrink-0 rounded-full ' + (accent ? 'bg-accent' : 'bg-muted')} />
        <h3 className="text-[13px] font-medium text-primary">{label}</h3>
        <span className="truncate text-secondary">{source.title}</span>
        <span className="numeric inline-flex h-6 items-center rounded-full bg-elevated px-2.5 text-[12px] font-medium text-secondary">
          {metadata ? COPY.metadata(metadata) : isOriginalVersionSource(source) ? COPY.original : COPY.fidelity(source.fidelity)}
        </span>
      </div>
      <div className="flex items-center gap-2 text-muted">
        {time ? <span className="tabular-nums">{time}</span> : null}
        {!isOriginalVersionSource(source) ? <details className="group/snap relative">
          <summary className="focus-ring inline-flex cursor-pointer list-none items-center gap-1 rounded px-1.5 py-0.5 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 transition-transform duration-[var(--motion-fast)] ease-pro group-open/snap:rotate-90" />
            {COPY.details}
          </summary>
          <p className="mt-1 break-all rounded bg-elevated px-2 py-1.5 text-[12px] text-secondary">
            {COPY.snapshot(source.tileDocumentId)}
          </p>
        </details> : null}
      </div>
    </div>
  );
}

/** The resident shell owns modal/focus lifetime; this first-use body owns local read/display only. */
export function ProjectVersionReviewDialog(props: VersionReviewBodyProps) {
  const previews = useVersionReviewPreviews(props);
  const viewport = useVersionReviewViewport({
    headTileId: props.target.head.tileDocumentId,
    versionTileId: previews.chosen.tileDocumentId,
    versionOriginal: isOriginalVersionSource(previews.chosen) ? previews.chosen : undefined,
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

  const zoomHelpId = useId();
  const actionNoticeId = useId();
  const headMeta = 'metadata' in previews.head ? previews.head.metadata : undefined;
  const versionMeta = 'metadata' in previews.version ? previews.version.metadata : undefined;
  const pixelated = viewport.effectiveScale > 1.05;
  const pannable = viewport.zoomMode !== 'fit';
  const originalSelected = isOriginalVersionSource(previews.chosen);

  const footerActions = (
    <>
      {originalSelected ? (
        <p className="text-[12px] leading-4 text-muted">
          {COPY.originalNotice}
        </p>
      ) : (
        <span className="sr-only" id={actionNoticeId}>
          {COPY.actionNotice}
        </span>
      )}
      <button
        aria-describedby={originalSelected ? undefined : actionNoticeId}
        className={SECONDARY_ACTION_CLASS}
        disabled={previews.busy || originalSelected}
        onClick={() => props.openCopy(previews.chosen.id)}
        type="button"
      >
        {COPY.open}
      </button>
      <button
        aria-describedby={originalSelected ? undefined : actionNoticeId}
        className={DIALOG_SUBMIT_BUTTON_CLASS}
        disabled={previews.busy || originalSelected}
        onClick={() => props.restore(previews.chosen.id)}
        type="button"
      >
        {COPY.restore}
      </button>
    </>
  );

  return (
    <div
      className="flex min-w-0 flex-col gap-3"
      data-version-review-detail-state={viewport.detailState}
      data-version-review-surface="true"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-floating bg-control-fill p-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <span className={DIALOG_SECTION_LABEL_CLASS + ' shrink-0'}>
            {COPY.choose}
          </span>
          <Select
            className="min-w-[200px] flex-1 bg-elevated [@media(pointer:coarse)]:min-h-11"
            label={COPY.choose}
            onChange={(value) => previews.choose(value)}
            options={props.target.versions.map((version) => ({
              value: version.id,
              label: isOriginalVersionSource(version) ? COPY.original : version.description + ' · ' + COPY.fidelity(version.fidelity),
            }))}
            value={previews.chosen.id}
          />
        </div>

        <div
          aria-label={COPY.compareModeLabel}
          className={SEGMENT_TRACK_CLASS}
          role="group"
        >
          <button
            aria-pressed={viewport.mode === 'side-by-side'}
            className={`${SEGMENT_BTN_TEXT} ${viewport.mode === 'side-by-side' ? SEGMENT_BTN_ACTIVE : SEGMENT_BTN_IDLE}`}
            onClick={() => viewport.setMode('side-by-side')}
            type="button"
          >
            <Columns2 aria-hidden="true" className="h-3.5 w-3.5" />
            {COPY.sideBySide}
          </button>
          <button
            aria-pressed={viewport.mode === 'split'}
            className={`${SEGMENT_BTN_TEXT} ${viewport.mode === 'split' ? SEGMENT_BTN_ACTIVE : SEGMENT_BTN_IDLE}`}
            onClick={() => viewport.setMode('split')}
            type="button"
          >
            <SplitSquareHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
            {COPY.split}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div
            aria-label={COPY.zoomGroupLabel}
            className={SEGMENT_TRACK_CLASS}
            role="group"
          >
          <Tooltip content={COPY.zoomOut} side="bottom">
            <button
              aria-label={COPY.zoomOut}
              className={`${SEGMENT_BTN_ICON} ${SEGMENT_BTN_IDLE}`}
              onClick={() => viewport.stepZoom(-1)}
              type="button"
            >
              <Minus aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
          <span
            className="numeric min-w-[4.5rem] px-1 text-center text-[12px] font-medium tabular-nums text-primary"
            data-version-review-zoom-readout="true"
          >
            {COPY.zoomPercent(viewport.effectiveScale, viewport.zoomMode === 'fit')}
          </span>
          <Tooltip content={COPY.zoomIn} side="bottom">
            <button
              aria-label={COPY.zoomIn}
              className={`${SEGMENT_BTN_ICON} ${SEGMENT_BTN_IDLE}`}
              onClick={() => viewport.stepZoom(1)}
              type="button"
            >
              <Plus aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
          <button
            aria-pressed={viewport.zoomMode === 'fit'}
            className={`${SEGMENT_BTN_TEXT} ${viewport.zoomMode === 'fit' ? SEGMENT_BTN_ACTIVE : SEGMENT_BTN_IDLE}`}
            onClick={viewport.setZoomToFit}
            type="button"
          >
            {COPY.fit}
          </button>
          <button
            aria-pressed={viewport.zoomMode === 'scale' && Math.abs(viewport.effectiveScale - 0.5) < 0.01}
            className={`${SEGMENT_BTN_TEXT} numeric tabular-nums ${viewport.zoomMode === 'scale' && Math.abs(viewport.effectiveScale - 0.5) < 0.01 ? SEGMENT_BTN_ACTIVE : SEGMENT_BTN_IDLE}`}
            onClick={() => viewport.setZoomScale(0.5)}
            type="button"
          >
            {COPY.halfSize}
          </button>
          <button
            aria-pressed={viewport.zoomMode === 'scale' && Math.abs(viewport.effectiveScale - 1) < 0.01}
            className={`${SEGMENT_BTN_TEXT} numeric tabular-nums ${viewport.zoomMode === 'scale' && Math.abs(viewport.effectiveScale - 1) < 0.01 ? SEGMENT_BTN_ACTIVE : SEGMENT_BTN_IDLE}`}
            data-version-review-zoom-100="true"
            onClick={() => viewport.setZoomScale(1)}
            type="button"
          >
            {COPY.actualSize}
          </button>
          <button
            aria-pressed={viewport.zoomMode === 'scale' && Math.abs(viewport.effectiveScale - 2) < 0.01}
            className={`${SEGMENT_BTN_TEXT} numeric tabular-nums ${viewport.zoomMode === 'scale' && Math.abs(viewport.effectiveScale - 2) < 0.01 ? SEGMENT_BTN_ACTIVE : SEGMENT_BTN_IDLE}`}
            onClick={() => viewport.setZoomScale(2)}
            type="button"
          >
            {COPY.doubleSize}
          </button>
          {viewport.isPanned ? (
            <button className={`${SEGMENT_BTN_TEXT} ${SEGMENT_BTN_IDLE}`} onClick={viewport.resetPan} type="button">
              {COPY.centerView}
            </button>
          ) : null}
          </div>
          <TooltipIconButton
            aria-describedby={zoomHelpId}
            className="shrink-0 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
            data-version-review-zoom-help="true"
            label={COPY.zoomHelpLabel}
            side="bottom"
            size="sm"
            tooltip={<span className="block max-w-[260px] leading-4">{COPY.fitted} {COPY.panHint}</span>}
          >
            <CircleHelp aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
          <span className="sr-only" id={zoomHelpId}>
            {COPY.fitted} {COPY.panHint}
          </span>
        </div>
      </div>

      {viewport.mode === 'side-by-side' ? (
        <div
          aria-busy={previews.busy}
          className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2"
          data-version-review-grid="side-by-side"
        >
          <section className="flex min-w-0 flex-col rounded-floating bg-control-fill p-3">
            <PaneHeader
              label={COPY.version}
              preview={previews.version}
              source={previews.chosen}
              time={isOriginalVersionSource(previews.chosen) ? COPY.added(previews.chosen.savedAt) : COPY.saved(previews.chosen.savedAt)}
            />
            <div
              className={`focus-ring relative h-[max(14rem,calc(100dvh-21rem))] min-w-0 select-none overflow-hidden rounded bg-canvas shadow-[inset_0_0_0_1px_var(--hairline)] ${pannable ? 'cursor-grab active:cursor-grabbing' : ''}`}
              data-version-review-stage="version"
              onKeyDown={viewport.handleStageKeyDown}
              onPointerCancel={viewport.handlePointerUp}
              onPointerDown={viewport.handlePanPointerDown}
              onPointerMove={viewport.handlePointerMove}
              onPointerUp={viewport.handlePointerUp}
              ref={viewport.stageRef}
              role="region"
              aria-label={COPY.version}
              style={CHECKERBOARD_STYLE}
              tabIndex={0}
            >
              <VersionLayer
                canvas={previews.versionCanvas}
                frameStyle={viewport.frameTransform(versionMeta, 'version')}
                label={COPY.version}
                patch={viewport.versionPatch}
                patchCanvas={viewport.versionPatchCanvas}
                pixelated={pixelated}
                preview={previews.version}
                source={previews.chosen}
              />
            </div>
          </section>

          <section className="flex min-w-0 flex-col rounded-floating bg-control-fill p-3">
            <PaneHeader
              accent
              label={COPY.head}
              preview={previews.head}
              source={props.target.head}
            />
            <div
              className={`focus-ring relative h-[max(14rem,calc(100dvh-21rem))] min-w-0 select-none overflow-hidden rounded bg-canvas shadow-[inset_0_0_0_1px_var(--hairline)] ${pannable ? 'cursor-grab active:cursor-grabbing' : ''}`}
              data-version-review-stage="head"
              onKeyDown={viewport.handleStageKeyDown}
              onPointerCancel={viewport.handlePointerUp}
              onPointerDown={viewport.handlePanPointerDown}
              onPointerMove={viewport.handlePointerMove}
              onPointerUp={viewport.handlePointerUp}
              ref={viewport.secondaryStageRef}
              role="region"
              aria-label={COPY.head}
              style={CHECKERBOARD_STYLE}
              tabIndex={0}
            >
              <VersionLayer
                canvas={previews.headCanvas}
                frameStyle={viewport.frameTransform(headMeta, 'head')}
                label={COPY.head}
                patch={viewport.headPatch}
                patchCanvas={viewport.headPatchCanvas}
                pixelated={pixelated}
                preview={previews.head}
                source={props.target.head}
              />
            </div>
          </section>
        </div>
      ) : (
        <section
          aria-busy={previews.busy}
          className="flex min-w-0 flex-col rounded-floating bg-control-fill p-3"
          data-version-review-grid="split"
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <PaneHeader
              label={COPY.version}
              preview={previews.version}
              source={previews.chosen}
              time={isOriginalVersionSource(previews.chosen) ? COPY.added(previews.chosen.savedAt) : COPY.saved(previews.chosen.savedAt)}
            />
            <PaneHeader
              accent
              label={COPY.head}
              preview={previews.head}
              source={props.target.head}
            />
          </div>
          <div
            aria-label={COPY.compareModeLabel}
            className={`focus-ring relative h-[max(14rem,calc(100dvh-23.5rem))] min-w-0 select-none overflow-hidden rounded bg-canvas shadow-[inset_0_0_0_1px_var(--hairline)] ${pannable ? 'cursor-grab active:cursor-grabbing' : ''}`}
            data-version-review-stage="split"
            onKeyDown={viewport.handleStageKeyDown}
            onPointerCancel={viewport.handlePointerUp}
            onPointerDown={viewport.handlePanPointerDown}
            onPointerMove={viewport.handlePointerMove}
            onPointerUp={viewport.handlePointerUp}
            ref={viewport.stageRef}
            role="region"
            style={CHECKERBOARD_STYLE}
            tabIndex={0}
          >
            {/* Clip each side to its half of the divider so mismatched aspect ratios or transparent cutouts never bleed across. */}
            <div
              className="pointer-events-none absolute inset-0 overflow-hidden"
              style={{ clipPath: `inset(0 0 0 ${viewport.splitPercent.toFixed(2)}%)` }}
            >
              <VersionLayer
                canvas={previews.headCanvas}
                frameStyle={viewport.frameTransform(headMeta, 'head')}
                label={COPY.head}
                patch={viewport.headPatch}
                patchCanvas={viewport.headPatchCanvas}
                pixelated={pixelated}
                preview={previews.head}
                source={props.target.head}
              />
            </div>
            <div
              className="pointer-events-none absolute inset-0 overflow-hidden"
              style={{ clipPath: `inset(0 ${(100 - viewport.splitPercent).toFixed(2)}% 0 0)` }}
            >
              <VersionLayer
                canvas={previews.versionCanvas}
                frameStyle={viewport.frameTransform(versionMeta, 'version')}
                label={COPY.version}
                patch={viewport.versionPatch}
                patchCanvas={viewport.versionPatchCanvas}
                pixelated={pixelated}
                preview={previews.version}
                source={previews.chosen}
              />
            </div>
            <div
              aria-hidden="true"
              className="group absolute inset-y-0 z-10 w-8 -translate-x-1/2 cursor-ew-resize"
              data-version-review-split-handle="true"
              onPointerDown={viewport.handleSplitPointerDown}
              style={{ left: `${viewport.splitPercent.toFixed(2)}%` }}
            >
              <CompareDividerArt />
            </div>
            <ComparePills after={COPY.head} before={COPY.version} percent={viewport.splitPercent} />
          </div>
          <div className="mt-2 flex min-h-8 items-center gap-3 rounded bg-elevated px-3 py-2">
            <span className="shrink-0 text-[12px] font-medium text-secondary">{COPY.version}</span>
            <CompareSplitSlider
              label={COPY.splitSliderLabel}
              onChange={(next) => viewport.setSplitPercent(next)}
              value={Math.round(viewport.splitPercent)}
              valueText={COPY.splitValueText(viewport.splitPercent)}
            />
            <span className="min-w-[3rem] shrink-0 text-right text-[12px] font-medium tabular-nums text-primary">
              {`${Math.round(viewport.splitPercent).toString()}%`}
            </span>
            <span className="shrink-0 text-[12px] font-medium text-secondary">{COPY.head}</span>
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

      {props.footerHost ? (
        createPortal(footerActions, props.footerHost)
      ) : (
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {footerActions}
        </div>
      )}
    </div>
  );
}
