import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from 'react';
import { clsx } from 'clsx';
import { History } from 'lucide-react';

import { applyHomography, type Homography } from '@/lib/homography';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import {
  enabledRestoreFaults,
  renderRestorePreview,
  type PreviewRepairLayers,
} from '@/lib/restoreOldPhoto/applyOldPhotoRestore';
import {
  angledPrintOutputQuad,
  printToPixelHomography,
} from '@/lib/restoreOldPhoto/detectAngledPrint';
import {
  initialRestoreSettings,
  type AngledPrintParams,
  type RestoreFault,
  type RestoreFaultId,
  type RestoreFaultOverlay,
  type RestorePhotoAnalysis,
  type RestoreSettings,
} from '@/lib/restoreOldPhoto/restoreTypes';
import { dimensionText } from '@/lib/shell/copyFormat';
import { closeRestoreOldPhoto, useRestoreOldPhotoDialog } from '@/lib/shell/restoreOldPhotoState';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { useDialogVisit } from '@/ui/dialogs/useDialogVisit';
import { Dialog, Slider } from '@/ui/primitives';
import { BUSY_REFUSED_CLASS, busyRefusal } from '@/ui/primitives/busyRefusal';
import { SwitchFace } from '@/ui/primitives/Switch';
import { CompareGripGlyph, usePrefersReducedMotion } from '@/ui/primitives/compareSplit';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import { commitRestoreOldPhoto } from './commitRestoreOldPhoto';
import { RESTORE_FAULT_LABELS, RESTORE_OLD_PHOTO_COPY as COPY } from './restoreOldPhotoCopy';
import { analyzeOldPhotoInWorker, renderFullResRestoreInWorker } from './restoreWorkerHost';

const PREVIEW_MAX_EDGE = 1100;
const PROGRESS_SHOW_DELAY_MS = 1000;
const STAGE_MAX_W = 640;
const STAGE_MAX_H = 480;

function pickPhotoLayer(document: Document): Layer | null {
  const active = activeLayerOf(document);
  if (active && active.type === 'raster' && !active.text && !active.vector) return active;
  for (let i = document.layers.length - 1; i >= 0; i -= 1) {
    const layer = document.layers[i]!;
    if (layer.visible && layer.type === 'raster' && !layer.text && !layer.vector) return layer;
  }
  return null;
}

function faultCountText(fault: RestoreFault): string | null {
  if (!fault.count) return null;
  if (fault.id === 'dust') return COPY.countMarks(fault.count);
  if (fault.id === 'scratches') return COPY.countLines(fault.count);
  if (fault.id === 'stains') return COPY.countStains(fault.count);
  return null;
}

function projectUnitPoint(h: Homography | null, u: number, v: number, width: number, height: number): Point {
  if (!h) return { x: u * width, y: v * height };
  return applyHomography(h, { x: u, y: v }) ?? { x: u * width, y: v * height };
}

function localRadiusScale(h: Homography | null, u: number, v: number, rNorm: number, width: number, height: number): number {
  if (!h) return Math.max(4, rNorm * Math.max(width, height));
  const c = applyHomography(h, { x: u, y: v });
  const px = applyHomography(h, { x: u + rNorm, y: v });
  const py = applyHomography(h, { x: u, y: v + rNorm });
  if (!c || !px || !py) return Math.max(4, rNorm * Math.max(width, height));
  const r = (Math.hypot(px.x - c.x, px.y - c.y) + Math.hypot(py.x - c.x, py.y - c.y)) * 0.5;
  return Math.max(4, r);
}

function OverlaySvgLayer({
  overlay,
  width,
  height,
  homography,
  quadCorners,
  clipPath,
  reducedMotion,
  markerKind,
}: {
  readonly overlay: RestoreFaultOverlay;
  readonly width: number;
  readonly height: number;
  readonly homography: Homography | null;
  readonly quadCorners: readonly Point[] | null;
  readonly clipPath?: string;
  readonly reducedMotion: boolean;
  readonly markerKind?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
      data-restore-hover-overlay={markerKind}
      style={{
        clipPath,
        transition: reducedMotion ? undefined : 'opacity var(--motion-base) var(--ease-out)',
      }}
      viewBox={`0 0 ${String(width)} ${String(height)}`}
    >
      {overlay.kind === 'quad' ? (
        <polygon
          fill="var(--ask)"
          fillOpacity={0.12}
          points={(quadCorners ?? overlay.corners).map((p) => `${(p.x * width).toFixed(1)},${(p.y * height).toFixed(1)}`).join(' ')}
          stroke="var(--ask)"
          strokeWidth={2}
        />
      ) : null}
      {overlay.kind === 'spots'
        ? overlay.spots.map((spot, idx) => {
          const pt = projectUnitPoint(homography, spot.x, spot.y, width, height);
          const r = localRadiusScale(homography, spot.x, spot.y, spot.r, width, height);
          return (
            <circle
              cx={pt.x}
              cy={pt.y}
              fill="var(--ask)"
              fillOpacity={0.16}
              key={idx}
              r={r}
              stroke="var(--ask)"
              strokeWidth={1.6}
            />
          );
        })
        : null}
      {overlay.kind === 'lines'
        ? overlay.lines.map((line, idx) => (
          <polyline
            fill="none"
            key={idx}
            points={line.map((p) => {
              const pt = projectUnitPoint(homography, p.x, p.y, width, height);
              return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
            }).join(' ')}
            stroke="var(--ask)"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity={0.92}
            strokeWidth={3}
          />
        ))
        : null}
      {overlay.kind === 'heat'
        ? overlay.cells.map((value, idx) => {
          if (value < 0.28) return null;
          const col = idx % overlay.cols;
          const row = (idx - col) / overlay.cols;
          const opacity = Math.min(0.32, (value - 0.2) * 0.36);
          if (!homography) {
            const cw = width / overlay.cols;
            const ch = height / overlay.rows;
            return (
              <rect
                fill="var(--ask)"
                fillOpacity={opacity}
                height={ch + 0.6}
                key={idx}
                width={cw + 0.6}
                x={col * cw}
                y={row * ch}
              />
            );
          }
          const u0 = col / overlay.cols;
          const v0 = row / overlay.rows;
          const u1 = (col + 1) / overlay.cols;
          const v1 = (row + 1) / overlay.rows;
          const corners = [
            projectUnitPoint(homography, u0, v0, width, height),
            projectUnitPoint(homography, u1, v0, width, height),
            projectUnitPoint(homography, u1, v1, width, height),
            projectUnitPoint(homography, u0, v1, width, height),
          ];
          return (
            <polygon
              fill="var(--ask)"
              fillOpacity={opacity}
              key={idx}
              points={corners.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ')}
            />
          );
        })
        : null}
    </svg>
  );
}

/**
 * Coral region overlay showing where the hovered repair acts on the photo.
 * On angled prints, the Before half projects marks onto the unrectified source quad and the After half projects
 * them through the active `angleStrength` homography so marks stay locked to the real defects on BOTH sides.
 */
function FaultRegionOverlay({
  overlay,
  width,
  height,
  angle,
  effectiveAngleStrength,
  split,
  showSplit,
  reducedMotion,
}: {
  readonly overlay: RestoreFaultOverlay | null;
  readonly width: number;
  readonly height: number;
  readonly angle: AngledPrintParams | null;
  readonly effectiveAngleStrength: number;
  readonly split: number;
  readonly showSplit: boolean;
  readonly reducedMotion: boolean;
}) {
  if (!overlay || width <= 0 || height <= 0) return null;
  if (!angle) {
    return (
      <OverlaySvgLayer
        height={height}
        homography={null}
        markerKind={overlay.kind}
        overlay={overlay}
        quadCorners={null}
        reducedMotion={reducedMotion}
        width={width}
      />
    );
  }
  const beforeH = printToPixelHomography(angle, width, height, 0);
  const afterH = printToPixelHomography(angle, width, height, effectiveAngleStrength);
  const beforeQuad = angle.corners;
  const afterQuad = angledPrintOutputQuad(angle, width, height, effectiveAngleStrength);
  if (!showSplit) {
    return (
      <OverlaySvgLayer
        height={height}
        homography={beforeH}
        markerKind={overlay.kind}
        overlay={overlay}
        quadCorners={beforeQuad}
        reducedMotion={reducedMotion}
        width={width}
      />
    );
  }
  const splitRightPct = ((1 - split) * 100).toFixed(2);
  const splitLeftPct = (split * 100).toFixed(2);
  return (
    <>
      <OverlaySvgLayer
        clipPath={`inset(0 ${splitRightPct}% 0 0)`}
        height={height}
        homography={beforeH}
        markerKind={overlay.kind}
        overlay={overlay}
        quadCorners={beforeQuad}
        reducedMotion={reducedMotion}
        width={width}
      />
      <OverlaySvgLayer
        clipPath={`inset(0 0 0 ${splitLeftPct}%)`}
        height={height}
        homography={afterH}
        overlay={overlay}
        quadCorners={afterQuad}
        reducedMotion={reducedMotion}
        width={width}
      />
    </>
  );
}

interface RestorePhase {
  readonly kind: 'loading' | 'ready' | 'error';
  readonly message?: string;
}

function RestoreOldPhotoBody({
  closeRef,
  onFooterChange,
}: {
  readonly closeRef: RefObject<HTMLButtonElement>;
  readonly onFooterChange: (state: {
    readonly canKeep: boolean;
    readonly clean: boolean;
    readonly busy: boolean;
    readonly progressText: string | null;
    readonly progressFraction: number | null;
    readonly problem: string | null;
    readonly onKeep: () => void;
    readonly onCancel: () => void;
  }) => void;
}) {
  const reducedMotion = usePrefersReducedMotion();
  const [sourceDoc] = useState(() => useEditorStore.getState().document);
  const [phase, setPhase] = useState<RestorePhase>({ kind: 'loading' });
  const [analysis, setAnalysis] = useState<RestorePhotoAnalysis | null>(null);
  const [previewCache, setPreviewCache] = useState<PreviewRepairLayers | null>(null);
  const [settings, setSettings] = useState<RestoreSettings | null>(null);
  const [hoveredFault, setHoveredFault] = useState<RestoreFaultId | null>(null);
  const [split, setSplit] = useState(0.5);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [applying, setApplying] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [rawProgress, setRawProgress] = useState<{ readonly fraction: number; readonly stage: string } | null>(null);
  const [showProgress, setShowProgress] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const beforeCanvasRef = useRef<HTMLCanvasElement>(null);
  const afterCanvasRef = useRef<HTMLCanvasElement>(null);
  const sourcePixelsRef = useRef<{ readonly width: number; readonly height: number; readonly data: Uint8Array } | null>(null);
  const targetLayerRef = useRef<Layer | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const dragPointerRef = useRef<number | null>(null);

  // Only reveal progress bar if an operation lasts longer than 1 second.
  useEffect(() => {
    const active = phase.kind === 'loading' || applying;
    if (!active) {
      setShowProgress(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setShowProgress(true), PROGRESS_SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [applying, phase.kind]);

  // Read full-resolution photo pixels (non-blocking) and run analysis in Web Worker on open.
  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;

    void (async () => {
      if (!sourceDoc) {
        setPhase({ kind: 'error', message: COPY.failed });
        return;
      }
      const layer = pickPhotoLayer(sourceDoc);
      if (!layer) {
        setPhase({ kind: 'error', message: COPY.needsPhoto });
        return;
      }
      targetLayerRef.current = layer;
      setRawProgress({ fraction: 0.04, stage: COPY.analyzing });
      try {
        await awaitPendingFullResolutionUpgrade(sourceDoc.id);
        if (controller.signal.aborted) return;
        const bridge = useEditorStore.getState().resourceBridge;
        const read = bridge?.readLayerPixelsAsync
          ? await bridge.readLayerPixelsAsync(layer)
          : bridge?.readLayerPixels?.(layer) ?? null;
        if (controller.signal.aborted) return;
        if (!read || read.width <= 0 || read.height <= 0) {
          setPhase({ kind: 'error', message: COPY.failed });
          return;
        }
        const pixels = read.data instanceof Uint8Array ? read.data : new Uint8Array(read.data);
        sourcePixelsRef.current = { width: read.width, height: read.height, data: pixels };
        const result = await analyzeOldPhotoInWorker(read.width, read.height, pixels, PREVIEW_MAX_EDGE, {
          signal: controller.signal,
          onProgress: (fraction, stage) => setRawProgress({ fraction, stage }),
        });
        if (controller.signal.aborted) return;
        if (!result) {
          setPhase({ kind: 'error', message: COPY.failed });
          return;
        }
        setAnalysis(result.analysis);
        setPreviewCache(result.preview);
        setSettings(initialRestoreSettings(result.analysis));
        setPhase({ kind: 'ready' });
      } catch {
        if (!controller.signal.aborted) setPhase({ kind: 'error', message: COPY.failed });
      }
    })();

    return () => {
      controller.abort();
      if (abortRef.current === controller) abortRef.current = null;
    };
  }, [sourceDoc]);

  // Draw Before canvas once preview arrives.
  useEffect(() => {
    const canvas = beforeCanvasRef.current;
    if (!canvas || !previewCache) return;
    canvas.width = previewCache.width;
    canvas.height = previewCache.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = new ImageData(new Uint8ClampedArray(previewCache.baseRaw), previewCache.width, previewCache.height);
    ctx.putImageData(img, 0, 0);
  }, [previewCache]);

  // Re-render After canvas live whenever switches or strengths change.
  useEffect(() => {
    const canvas = afterCanvasRef.current;
    if (!canvas || !analysis || !previewCache || !settings) return;
    const rendered = analysis.faults.length > 0
      ? renderRestorePreview(analysis, settings, previewCache)
      : previewCache.baseRaw;
    canvas.width = previewCache.width;
    canvas.height = previewCache.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = new ImageData(new Uint8ClampedArray(rendered), previewCache.width, previewCache.height);
    ctx.putImageData(img, 0, 0);
  }, [analysis, previewCache, settings]);

  const activeFaults = useMemo(
    () => (analysis && settings ? enabledRestoreFaults(analysis, settings) : []),
    [analysis, settings],
  );
  const hasToning = Boolean(analysis?.isMonochrome && settings?.toningEnabled && (settings?.toningStrength ?? 0) > 0.005);
  const canKeep = phase.kind === 'ready' && !applying && (activeFaults.length > 0 || hasToning);
  const isClean = phase.kind === 'ready' && analysis !== null && analysis.faults.length === 0;

  const handleCancel = useCallback(() => {
    abortRef.current?.abort();
    closeRestoreOldPhoto();
  }, []);

  const handleKeep = useCallback(() => {
    if (!sourceDoc || !analysis || !settings || !sourcePixelsRef.current || !targetLayerRef.current || applying) return;
    if (shopReadyPort()?.editIsActive() || hasPendingRasterCommit()) {
      setProblem(COPY.busy);
      return;
    }
    const enabled = enabledRestoreFaults(analysis, settings);
    const wantsToning = analysis.isMonochrome && settings.toningEnabled && settings.toningStrength > 0.005;
    if (enabled.length === 0 && !wantsToning) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setProblem(null);
    setApplying(true);
    setRawProgress({ fraction: 0.05, stage: COPY.applying });

    void (async () => {
      try {
        const src = sourcePixelsRef.current!;
        const layer = targetLayerRef.current!;
        const allowCrop = !layer.quad && layer.rotation === 0;
        const needsPixels = enabled.some((id) => id === 'angle' || id === 'dust' || id === 'scratches' || id === 'stains');
        const pixelLayers = needsPixels
          ? await renderFullResRestoreInWorker(
            src.width,
            src.height,
            src.data,
            analysis,
            enabled,
            settings.strength.angle,
            allowCrop,
            {
              signal: controller.signal,
              onProgress: (fraction, stage) => setRawProgress({ fraction: fraction * 0.8, stage }),
            },
          )
          : [];
        if (controller.signal.aborted) return;
        if (!pixelLayers) {
          setApplying(false);
          setProblem(COPY.keepFailed);
          return;
        }
        setRawProgress({ fraction: 0.85, stage: COPY.applying });
        const result = await commitRestoreOldPhoto(
          sourceDoc,
          layer,
          analysis,
          settings,
          pixelLayers,
          {
            signal: controller.signal,
            onProgress: (f) => setRawProgress({ fraction: 0.85 + f * 0.15, stage: COPY.applying }),
          },
        );
        if (controller.signal.aborted) return;
        if (!result.ok) {
          setApplying(false);
          setProblem(result.message ?? COPY.keepFailed);
          return;
        }
        closeRestoreOldPhoto();
      } catch {
        if (!controller.signal.aborted) {
          setApplying(false);
          setProblem(COPY.keepFailed);
        }
      }
    })();
  }, [analysis, applying, settings, sourceDoc]);

  useEffect(() => {
    onFooterChange({
      canKeep,
      clean: isClean,
      busy: phase.kind === 'loading' || applying,
      progressText: showProgress ? (rawProgress?.stage ?? (applying ? COPY.applying : COPY.analyzing)) : null,
      progressFraction: showProgress ? (rawProgress?.fraction ?? null) : null,
      problem,
      onKeep: handleKeep,
      onCancel: handleCancel,
    });
  }, [applying, canKeep, handleCancel, handleKeep, isClean, onFooterChange, phase.kind, problem, rawProgress, showProgress]);

  const stageSize = useMemo(() => {
    const w = previewCache?.width ?? sourceDoc?.width ?? 3;
    const h = previewCache?.height ?? sourceDoc?.height ?? 2;
    const scale = Math.min(STAGE_MAX_W / w, STAGE_MAX_H / h);
    return { width: Math.max(120, Math.round(w * scale)), height: Math.max(90, Math.round(h * scale)) };
  }, [previewCache, sourceDoc]);

  const updateSplitFromClientX = useCallback((clientX: number) => {
    const box = stageRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return;
    const next = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
    setSplit(next);
  }, []);

  const onSplitPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button > 0) return;
    event.preventDefault();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
    event.currentTarget.focus({ preventScroll: true });
    dragPointerRef.current = event.pointerId;
    setDraggingSplit(true);
    updateSplitFromClientX(event.clientX);
  };

  const onSplitPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragPointerRef.current !== event.pointerId) return;
    updateSplitFromClientX(event.clientX);
  };

  const onSplitPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (dragPointerRef.current !== event.pointerId) return;
    dragPointerRef.current = null;
    setDraggingSplit(false);
  };

  const onSplitKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.01 : 0.05;
    if (event.key === 'ArrowLeft') { event.preventDefault(); setSplit((v) => Math.max(0, v - step)); }
    else if (event.key === 'ArrowRight') { event.preventDefault(); setSplit((v) => Math.min(1, v + step)); }
    else if (event.key === 'Home') { event.preventDefault(); setSplit(0); }
    else if (event.key === 'End') { event.preventDefault(); setSplit(1); }
  };

  const hoveredOverlay = useMemo(() => {
    if (!analysis || !hoveredFault) return null;
    return analysis.faults.find((f) => f.id === hoveredFault)?.overlay ?? null;
  }, [analysis, hoveredFault]);

  const effectiveAngleStrength = analysis?.angle && settings?.enabled.angle && settings.strength.angle > 0.005
    ? settings.strength.angle
    : 0;

  const toggleFault = (id: RestoreFaultId, next: boolean) => {
    setProblem(null);
    setSettings((cur) => (cur ? { ...cur, enabled: { ...cur.enabled, [id]: next } } : cur));
  };

  const setFaultStrength = (id: RestoreFaultId, percent: number) => {
    setProblem(null);
    const next = Math.max(0, Math.min(1, percent / 100));
    setSettings((cur) => (cur ? { ...cur, strength: { ...cur.strength, [id]: next } } : cur));
  };

  const showSplit = phase.kind === 'ready' && analysis !== null && analysis.faults.length > 0;
  const splitPercent = Math.round(split * 100);

  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-[minmax(0,1fr)_292px]" data-restore-old-photo-body="">
      {/* Left: Before / After split preview */}
      <div className="relative flex min-h-[360px] items-center justify-center overflow-hidden rounded-floating border border-hairline bg-inset p-4">
        {phase.kind === 'loading' ? (
          showProgress ? (
            <div className="flex flex-col items-center gap-3 text-center" data-restore-stage-progress="">
              <p className="text-[13px] text-secondary">{rawProgress?.stage ?? COPY.analyzing}</p>
              <div className="h-1.5 w-44 overflow-hidden rounded-full bg-[var(--control-track)]">
                <div
                  className="h-full rounded-full bg-[var(--ask)]"
                  style={{
                    width: `${String(Math.max(8, Math.round((rawProgress?.fraction ?? 0.1) * 100)))}%`,
                    transition: reducedMotion ? undefined : 'width var(--motion-base) var(--ease-out)',
                  }}
                />
              </div>
            </div>
          ) : null
        ) : phase.kind === 'error' ? (
          <p className="text-[13px] text-secondary" role="alert">{phase.message ?? COPY.failed}</p>
        ) : (
          <div
            className="relative select-none overflow-hidden rounded-[4px] shadow-raised"
            data-restore-stage=""
            ref={stageRef}
            style={{ width: stageSize.width, height: stageSize.height }}
          >
            <canvas
              aria-label={COPY.after}
              className="block h-full w-full"
              data-restore-canvas="after"
              ref={afterCanvasRef}
            />
            <canvas
              aria-label={COPY.before}
              className="pointer-events-none absolute inset-0 block h-full w-full"
              data-restore-canvas="before"
              ref={beforeCanvasRef}
              style={showSplit ? { clipPath: `inset(0 ${((1 - split) * 100).toFixed(2)}% 0 0)` } : undefined}
            />
            <FaultRegionOverlay
              angle={analysis?.angle ?? null}
              effectiveAngleStrength={effectiveAngleStrength}
              height={stageSize.height}
              overlay={hoveredOverlay}
              reducedMotion={reducedMotion}
              showSplit={showSplit}
              split={split}
              width={stageSize.width}
            />
            {showSplit ? (
              <>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2.5 top-2.5 rounded-full bg-black/70 px-2.5 py-0.5 text-[11px] font-medium leading-4 text-white"
                  style={{ opacity: split > 0.14 ? 1 : 0 }}
                >
                  {COPY.before}
                </span>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2.5 top-2.5 rounded-full bg-black/70 px-2.5 py-0.5 text-[11px] font-medium leading-4 text-white"
                  style={{ opacity: split < 0.86 ? 1 : 0 }}
                >
                  <span className="mr-1.5 inline-block size-1.5 rounded-full align-middle" style={{ background: 'var(--ask)' }} />
                  {COPY.after}
                </span>
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-0 top-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.55)]"
                  style={{ left: `${(split * 100).toFixed(2)}%` }}
                />
                <div
                  aria-label={COPY.splitLabel}
                  aria-orientation="horizontal"
                  aria-valuemax={100}
                  aria-valuemin={0}
                  aria-valuenow={splitPercent}
                  className="group absolute bottom-0 top-0 flex w-9 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center outline-none"
                  data-restore-split-handle={draggingSplit ? 'dragging' : 'idle'}
                  onKeyDown={onSplitKeyDown}
                  onPointerCancel={onSplitPointerUp}
                  onPointerDown={onSplitPointerDown}
                  onPointerMove={onSplitPointerMove}
                  onPointerUp={onSplitPointerUp}
                  role="slider"
                  style={{ left: `${(split * 100).toFixed(2)}%` }}
                  tabIndex={0}
                  title={COPY.splitHandleTitle}
                >
                  <span
                    aria-hidden="true"
                    className="flex size-7 items-center justify-center rounded-full bg-panel-raised text-[var(--ask)] shadow-raised group-focus-visible:ring-2 group-focus-visible:ring-[var(--ask)]"
                  >
                    <CompareGripGlyph />
                  </span>
                </div>
              </>
            ) : null}
          </div>
        )}
      </div>

      {/* Right: Detected repairs list */}
      <div className="flex max-h-[480px] flex-col gap-2 overflow-y-auto pr-0.5" data-restore-repairs-list="">
        {phase.kind === 'loading' ? (
          <div className="space-y-2.5 pt-1">
            {[0, 1, 2].map((i) => (
              <div className="h-16 rounded-floating bg-control-fill opacity-60" key={i} />
            ))}
          </div>
        ) : isClean ? (
          <div className="flex flex-1 flex-col items-start justify-center rounded-floating border border-hairline bg-control-fill px-4 py-5" data-restore-clean-notice="">
            <p className="text-[14px] font-medium leading-5 text-primary">{COPY.noneNeeded}</p>
            <p className="mt-1.5 text-[12px] leading-4 text-secondary">{COPY.noneNeededDetail}</p>
          </div>
        ) : phase.kind === 'ready' && analysis && settings ? (
          <>
            {analysis.faults.map((fault) => {
              const label = RESTORE_FAULT_LABELS[fault.id];
              const count = faultCountText(fault);
              const on = settings.enabled[fault.id];
              const pct = Math.round(settings.strength[fault.id] * 100);
              const hovered = hoveredFault === fault.id;
              return (
                <div
                  className={clsx(
                    'rounded-floating border px-3 py-2.5',
                    hovered ? 'border-[var(--ask)] bg-control-fill-hover' : 'border-hairline bg-control-fill',
                  )}
                  data-restore-fault-row={fault.id}
                  key={fault.id}
                  onBlur={() => setHoveredFault((cur) => (cur === fault.id ? null : cur))}
                  onFocus={() => setHoveredFault(fault.id)}
                  onMouseEnter={() => setHoveredFault(fault.id)}
                  onMouseLeave={() => setHoveredFault((cur) => (cur === fault.id ? null : cur))}
                  style={{
                    transition: reducedMotion ? undefined : 'background-color var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="block truncate text-[13px] font-medium leading-4 text-primary">{label}</span>
                      {count ? <span className="mt-0.5 block text-[11px] leading-3 text-secondary">{count}</span> : null}
                    </div>
                    <button
                      aria-checked={on}
                      aria-label={COPY.toggleLabel(label)}
                      className="focus-ring rounded-full aria-disabled:cursor-default aria-disabled:opacity-45"
                      role="switch"
                      type="button"
                      {...busyRefusal(applying, () => toggleFault(fault.id, !on))}
                    >
                      <SwitchFace on={on} />
                    </button>
                  </div>
                  <div className={clsx('mt-2 flex items-center gap-2.5', !on && 'opacity-45')}>
                    <div className="min-w-0 flex-1">
                      <Slider
                        ariaLabel={COPY.strengthLabel(label)}
                        defaultValue={Math.round(fault.defaultStrength * 100)}
                        disabled={!on || applying}
                        label={COPY.strengthLabel(label)}
                        max={100}
                        min={0}
                        onChange={(v) => setFaultStrength(fault.id, v)}
                        step={1}
                        value={pct}
                        valueText={`${String(pct)}%`}
                      />
                    </div>
                    <span className="numeric w-9 shrink-0 text-right text-[11px] text-secondary">{`${String(pct)}%`}</span>
                  </div>
                </div>
              );
            })}

            {analysis.isMonochrome ? (
              <div
                className="mt-1 rounded-floating border border-hairline bg-control-fill px-3 py-2.5"
                data-restore-toning-row=""
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="block truncate text-[13px] font-medium leading-4 text-primary">{COPY.toningLabel}</span>
                    <span className="mt-0.5 block text-[11px] leading-3 text-secondary">{COPY.toningHint}</span>
                  </div>
                  <button
                    aria-checked={settings.toningEnabled}
                    aria-label={COPY.toggleLabel(COPY.toningLabel)}
                    className="focus-ring rounded-full aria-disabled:cursor-default aria-disabled:opacity-45"
                    role="switch"
                    type="button"
                    {...busyRefusal(applying, () => setSettings((cur) => (cur ? { ...cur, toningEnabled: !cur.toningEnabled } : cur)))}
                  >
                    <SwitchFace on={settings.toningEnabled} />
                  </button>
                </div>
                {settings.toningEnabled ? (
                  <div className="mt-2 flex items-center gap-2.5">
                    <div className="min-w-0 flex-1">
                      <Slider
                        ariaLabel={COPY.strengthLabel(COPY.toningLabel)}
                        defaultValue={35}
                        disabled={applying}
                        label={COPY.strengthLabel(COPY.toningLabel)}
                        max={100}
                        min={0}
                        onChange={(v) => setSettings((cur) => (cur ? { ...cur, toningStrength: v / 100 } : cur))}
                        step={1}
                        value={Math.round(settings.toningStrength * 100)}
                        valueText={`${String(Math.round(settings.toningStrength * 100))}%`}
                      />
                    </div>
                    <span className="numeric w-9 shrink-0 text-right text-[11px] text-secondary">
                      {`${String(Math.round(settings.toningStrength * 100))}%`}
                    </span>
                  </div>
                ) : null}
              </div>
            ) : null}

            {!canKeep && !applying ? (
              <p className="pt-1 text-[11px] leading-4 text-secondary">{COPY.nothingEnabled}</p>
            ) : null}
          </>
        ) : null}
      </div>
      {/* Hidden focus target fallback when dialog shows a clean photo */}
      <span className="sr-only" ref={closeRef as unknown as RefObject<HTMLSpanElement>} />
    </div>
  );
}

export function RestoreOldPhotoDialog() {
  const open = useRestoreOldPhotoDialog((state) => state.open);
  const visit = useDialogVisit(open);
  const closeRef = useRef<HTMLButtonElement>(null);
  const sourceSize = useEditorStore((state) => (state.document ? dimensionText(state.document.width, state.document.height) : ''));

  const [footer, setFooter] = useState<{
    readonly canKeep: boolean;
    readonly clean: boolean;
    readonly busy: boolean;
    readonly progressText: string | null;
    readonly progressFraction: number | null;
    readonly problem: string | null;
    readonly onKeep: () => void;
    readonly onCancel: () => void;
  }>({
    canKeep: false,
    clean: false,
    busy: false,
    progressText: null,
    progressFraction: null,
    problem: null,
    onKeep: () => undefined,
    onCancel: closeRestoreOldPhoto,
  });

  const handleFooterChange = useCallback((next: typeof footer) => {
    setFooter(next);
  }, []);

  return (
    <Dialog
      footer={(
        <>
          <div aria-live="polite" className="mr-auto flex min-w-0 items-center gap-2.5 self-center">
            {footer.problem ? (
              <span className="truncate text-[12px] text-danger" role="alert">{footer.problem}</span>
            ) : footer.progressText ? (
              <>
                <span className="truncate text-[12px] text-secondary">{footer.progressText}</span>
                {footer.progressFraction !== null ? (
                  <span className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-[var(--control-track)]">
                    <span
                      className="block h-full rounded-full bg-[var(--ask)]"
                      style={{ width: `${String(Math.max(8, Math.round(footer.progressFraction * 100)))}%` }}
                    />
                  </span>
                ) : null}
              </>
            ) : null}
          </div>
          {footer.clean ? (
            <button
              className={DIALOG_SUBMIT_BUTTON_CLASS}
              onClick={footer.onCancel}
              ref={closeRef}
              type="button"
            >
              {COPY.close}
            </button>
          ) : (
            <>
              <button
                className={DIALOG_CANCEL_BUTTON_CLASS}
                onClick={footer.onCancel}
                type="button"
              >
                {COPY.cancel}
              </button>
              <button
                className={clsx(DIALOG_SUBMIT_BUTTON_CLASS, BUSY_REFUSED_CLASS)}
                type="button"
                {...busyRefusal(!footer.canKeep, footer.onKeep)}
              >
                {COPY.keep}
              </button>
            </>
          )}
        </>
      )}
      icon={History}
      onOpenChange={(next) => { if (!next) footer.onCancel(); }}
      open={open}
      subtitle={sourceSize}
      surfaceWidthClass="w-[min(1000px,calc(100vw-32px))]"
      title={COPY.title}
      tone="tool"
    >
      {open ? <RestoreOldPhotoBody closeRef={closeRef} key={visit} onFooterChange={handleFooterChange} /> : null}
    </Dialog>
  );
}
