import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type PointerEvent, type RefObject,
} from 'react';
import { PanelsTopLeft, X } from 'lucide-react';

import { isLibraryThumbnailReference } from '@/lib/library/documentThumbnailStore';
import {
  holdLibraryThumbnailUrl, loadLibraryThumbnailUrl, peekLibraryThumbnailUrl,
} from '@/lib/library/libraryThumbnailUrls';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { PanoramaOutputSizeInfo, PanoramaPhotoInput } from '@/lib/panorama/panoramaProtocol';
import {
  PanoramaWorkerClient, type AnalyzedPanoramaResult, type PanoramaProgress,
} from '@/lib/panorama/panoramaWorkerClient';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import { MultiPhotoPickStage, PhotoWorkProgress } from './MultiPhotoPickStage';
import {
  drawRgbaToCanvas, isAbortError, readOpenTabPhotos, shortName, type ChosenPhoto as BaseChosenPhoto,
} from './multiPhotoDocument';
import { PANORAMA_COPY as COPY } from './panoramaCopy';
import {
  buildAndOpenStreamingPanorama,
  loadProjectRefFileForPanorama,
  preparePanoramaPhotoFile,
  readPanoramaDeviceLimits,
} from './panoramaDocument';
import { useDialogVisit } from './useDialogVisit';

const MIN_PHOTOS = 2;
const MAX_PHOTOS = 8;
const MAX_TILT_DEG = 12;
const PICK_WIDTH_CLASS = 'w-[min(680px,calc(100vw-32px))]';
const PREVIEW_WIDTH_CLASS = 'w-[min(1040px,calc(100vw-32px))]';

interface ChosenPhoto extends BaseChosenPhoto {
  readonly projectRef?: LibraryDocumentRef;
}

type Phase =
  | { readonly kind: 'pick'; readonly notice: string | null }
  | { readonly kind: 'working'; readonly progress: PanoramaProgress }
  | {
    readonly kind: 'preview';
    readonly matchedCount: number;
    readonly excludedNames: readonly string[];
    readonly unreadableNames: readonly string[];
    readonly sizeInfo: PanoramaOutputSizeInfo;
    readonly isSharpening: boolean;
  };

/** Main Join into a Panorama body, re-keyed per dialog visit. */
function PanoramaBody({
  chooseRef,
  initialProjectRefs,
  onCancel,
  onDone,
  onPhaseChange,
  onSubtitle,
  open,
  openPhotos,
  registerFooter,
}: {
  readonly chooseRef: RefObject<HTMLButtonElement>;
  readonly initialProjectRefs: readonly LibraryDocumentRef[] | null;
  readonly onCancel: () => void;
  readonly onDone: () => void;
  readonly onPhaseChange: (wide: boolean, busy: boolean) => void;
  readonly onSubtitle: (text: string) => void;
  readonly open: boolean;
  readonly openPhotos: readonly ChosenPhoto[];
  readonly registerFooter: (node: React.ReactNode) => void;
}) {
  const actions = useCanvasActions();
  const [phase, setPhase] = useState<Phase>({ kind: 'pick', notice: null });
  const [buildingProgress, setBuildingProgress] = useState<PanoramaProgress | null>(null);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);
  const [photos, setPhotos] = useState<readonly ChosenPhoto[]>(() => {
    if (!initialProjectRefs || initialProjectRefs.length === 0) return [];
    return initialProjectRefs.slice(0, MAX_PHOTOS).map((ref) => {
      const thumb = ref.thumbnail;
      const url = thumb && isLibraryThumbnailReference(thumb) ? peekLibraryThumbnailUrl(thumb) : thumb ?? null;
      return {
        id: `project:${ref.id}`,
        name: ref.title,
        url,
        projectRef: ref,
      };
    });
  });
  const [cropToRectangle, setCropToRectangle] = useState(true);
  const [horizonTiltDeg, setHorizonTiltDeg] = useState(0);
  const [draggingHorizon, setDraggingHorizon] = useState(false);

  const isBuilding = buildingProgress !== null;
  const clientRef = useRef<PanoramaWorkerClient | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const blobUrlsRef = useRef<Set<string>>(new Set());
  const photosRef = useRef<readonly ChosenPhoto[]>(photos);
  photosRef.current = photos;
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewFrameRef = useRef<{ readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null>(null);
  const renderInFlightRef = useRef(false);
  const pendingRenderRef = useRef<{ readonly crop: boolean; readonly tilt: number; readonly quality: 'fast' | 'sharp' } | null>(null);
  const desiredPreviewRef = useRef<{ readonly crop: boolean; readonly tilt: number }>({ crop: true, tilt: 0 });
  const sharpenTimerRef = useRef<number | null>(null);
  const autoStartedRef = useRef(false);
  const horizonDragRef = useRef<{ pointerId: number; startX: number; startTilt: number } | null>(null);

  // Hold and lazily resolve Library thumbnail object URLs for project photos so cards show real thumbnails on fallback.
  useEffect(() => {
    if (!initialProjectRefs || initialProjectRefs.length === 0) return undefined;
    let alive = true;
    const releases: (() => void)[] = [];
    for (const ref of initialProjectRefs.slice(0, MAX_PHOTOS)) {
      const thumb = ref.thumbnail;
      if (!thumb || !isLibraryThumbnailReference(thumb)) continue;
      releases.push(holdLibraryThumbnailUrl(thumb));
      if (!peekLibraryThumbnailUrl(thumb)) {
        const photoId = `project:${ref.id}`;
        void loadLibraryThumbnailUrl(thumb).then((resolved) => {
          if (!alive || !resolved) return;
          setPhotos((prev) => {
            const next = prev.map((p) => (p.id === photoId && !p.url ? { ...p, url: resolved } : p));
            photosRef.current = next;
            return next;
          });
        });
      }
    }
    return () => {
      alive = false;
      for (const release of releases) release();
    };
  }, [initialProjectRefs]);

  useEffect(() => {
    const urls = blobUrlsRef.current;
    return () => {
      if (sharpenTimerRef.current !== null) window.clearTimeout(sharpenTimerRef.current);
      abortRef.current?.abort();
      clientRef.current?.dispose();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, []);

  useEffect(() => {
    if (!open) {
      if (sharpenTimerRef.current !== null) {
        window.clearTimeout(sharpenTimerRef.current);
        sharpenTimerRef.current = null;
      }
      abortRef.current?.abort();
      abortRef.current = null;
      clientRef.current?.dispose();
      clientRef.current = null;
    }
  }, [open]);

  useEffect(() => {
    const wide = phase.kind === 'preview';
    const busy = phase.kind === 'working' || isBuilding;
    onPhaseChange(wide, busy);
    if (phase.kind === 'pick') onSubtitle(COPY.subtitlePick(photos.length));
    else if (phase.kind === 'working') onSubtitle(COPY.joining);
    else if (isBuilding) onSubtitle(COPY.creatingPanorama);
    else onSubtitle(COPY.subtitlePreview(phase.matchedCount));
  }, [isBuilding, onPhaseChange, onSubtitle, phase, photos.length]);

  const paintPreviewCanvas = useCallback(() => {
    const canvas = previewCanvasRef.current;
    const frame = previewFrameRef.current;
    if (canvas && frame) drawRgbaToCanvas(canvas, frame.rgba, frame.width, frame.height);
  }, []);

  useLayoutEffect(() => {
    if (phase.kind === 'preview' && !isBuilding) paintPreviewCanvas();
  }, [isBuilding, paintPreviewCanvas, phase.kind]);

  const drainRenderQueue = useCallback(() => {
    if (renderInFlightRef.current) return;
    const job = pendingRenderRef.current;
    const client = clientRef.current;
    if (!job || !client) return;
    pendingRenderRef.current = null;
    renderInFlightRef.current = true;
    const limits = readPanoramaDeviceLimits();
    void client.renderPreview({
      cropToRectangle: job.crop,
      horizonTiltDeg: job.tilt,
      quality: job.quality,
      maxTextureSize: limits.maxTextureSize,
      maxOutputPixels: limits.maxOutputPixels,
    }).then((rendered) => {
      if (clientRef.current !== client) return;
      // Drop stale in-flight renders when the user has already toggled Crop to Rectangle so an uncropped frame never flashes over a cropped one.
      if (job.crop !== desiredPreviewRef.current.crop) return;
      previewFrameRef.current = { width: rendered.width, height: rendered.height, rgba: rendered.rgba };
      paintPreviewCanvas();
      setPhase((cur) => (
        cur.kind === 'preview'
          ? {
            ...cur,
            sizeInfo: rendered.sizeInfo,
            isSharpening: job.quality !== 'sharp' && (pendingRenderRef.current !== null || sharpenTimerRef.current !== null),
          }
          : cur
      ));
    }, () => undefined).finally(() => {
      renderInFlightRef.current = false;
      if (pendingRenderRef.current) drainRenderQueue();
    });
  }, [paintPreviewCanvas]);

  const requestPreview = useCallback((crop: boolean, tilt: number, quality: 'fast' | 'sharp', scheduleSharpAfter = false) => {
    if (sharpenTimerRef.current !== null) {
      window.clearTimeout(sharpenTimerRef.current);
      sharpenTimerRef.current = null;
    }
    desiredPreviewRef.current = { crop, tilt };
    setPhase((cur) => (cur.kind === 'preview' ? { ...cur, isSharpening: quality === 'sharp' || scheduleSharpAfter } : cur));
    pendingRenderRef.current = { crop, tilt, quality };
    drainRenderQueue();
    if (scheduleSharpAfter) {
      sharpenTimerRef.current = window.setTimeout(() => {
        sharpenTimerRef.current = null;
        pendingRenderRef.current = { crop, tilt, quality: 'sharp' };
        drainRenderQueue();
      }, 120);
    }
  }, [drainRenderQueue]);

  const addFiles = useCallback((files: readonly File[]) => {
    const valid = files.filter((file) => (
      file.type.startsWith('image/')
      || /\.(?:avif|heic|heif|hif|dng|nef|arw|tiff?|jpe?g|png|webp)$/iu.test(file.name)
    ));
    if (valid.length === 0) return;
    const prev = photosRef.current;
    const room = Math.max(0, MAX_PHOTOS - prev.length);
    const clipped = valid.length > room;
    const take = valid.slice(0, room).map((file): ChosenPhoto => {
      const url = URL.createObjectURL(file);
      blobUrlsRef.current.add(url);
      return { id: url, name: file.name, url, file };
    });
    if (take.length > 0) {
      const next = [...prev, ...take];
      photosRef.current = next;
      setPhotos(next);
    }
    if (clipped) setPhase({ kind: 'pick', notice: COPY.maxEight });
    else setPhase((cur) => (cur.kind === 'pick' && cur.notice ? { kind: 'pick', notice: null } : cur));
  }, []);

  const removePhoto = useCallback((id: string) => {
    const next = photosRef.current.filter((p) => p.id !== id);
    photosRef.current = next;
    setPhotos(next);
    setPhase((cur) => (cur.kind === 'pick' && cur.notice === COPY.maxEight ? { kind: 'pick', notice: null } : cur));
  }, []);

  const clearBrokenThumb = useCallback((id: string) => {
    const next = photosRef.current.map((p) => (p.id === id ? { ...p, url: null } : p));
    photosRef.current = next;
    setPhotos(next);
  }, []);

  const toggleOpenPhoto = useCallback((photo: ChosenPhoto) => {
    const prev = photosRef.current;
    if (prev.some((p) => p.id === photo.id)) {
      const next = prev.filter((p) => p.id !== photo.id);
      photosRef.current = next;
      setPhotos(next);
      return;
    }
    if (prev.length >= MAX_PHOTOS) {
      setPhase({ kind: 'pick', notice: COPY.maxEight });
      return;
    }
    const next = [...prev, photo];
    photosRef.current = next;
    setPhotos(next);
    setPhase((cur) => (cur.kind === 'pick' && cur.notice ? { kind: 'pick', notice: null } : cur));
  }, []);

  const cancelWork = useCallback(() => {
    if (sharpenTimerRef.current !== null) {
      window.clearTimeout(sharpenTimerRef.current);
      sharpenTimerRef.current = null;
    }
    abortRef.current?.abort();
    abortRef.current = null;
    clientRef.current?.dispose();
    clientRef.current = null;
    setBuildingProgress(null);
    onCancel();
  }, [onCancel]);

  const startJoin = useCallback(async () => {
    const chosen = photosRef.current;
    if (chosen.length < MIN_PHOTOS) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBuildingProgress(null);
    setPreviewNotice(null);
    setPhase({ kind: 'working', progress: { fraction: 0.04, step: COPY.preparingPhoto(1, chosen.length) } });

    try {
      const inputs: PanoramaPhotoInput[] = [];
      const unreadableNames: string[] = [];
      for (let i = 0; i < chosen.length; i += 1) {
        const p = chosen[i]!;
        if (controller.signal.aborted) return;
        setPhase({
          kind: 'working',
          progress: {
            fraction: 0.04 + (i / chosen.length) * 0.14,
            step: COPY.preparingPhoto(i + 1, chosen.length),
          },
        });
        if (p.file) {
          const ready = await preparePanoramaPhotoFile(p.file, controller.signal);
          if (controller.signal.aborted) return;
          inputs.push({
            id: p.id,
            name: p.name,
            file: ready.file,
            ...(ready.exifHeader ? { exifHeader: ready.exifHeader } : {}),
          });
        } else if (p.projectRef) {
          const file = await loadProjectRefFileForPanorama(p.projectRef, controller.signal);
          if (controller.signal.aborted) return;
          if (!file) {
            unreadableNames.push(shortName(p.name));
            continue;
          }
          // Snapshot composites are already encoded to PNG off-thread; linked files still go through format normalization.
          if (p.projectRef.source.kind === 'snapshot') {
            inputs.push({ id: p.id, name: p.name, file });
          } else {
            const ready = await preparePanoramaPhotoFile(file, controller.signal);
            if (controller.signal.aborted) return;
            inputs.push({
              id: p.id,
              name: p.name,
              file: ready.file,
              ...(ready.exifHeader ? { exifHeader: ready.exifHeader } : {}),
            });
          }
        } else if (p.tabId && actions?.photoLayouts) {
          const read = await actions.photoLayouts.readPhotos([p.tabId]);
          if (controller.signal.aborted) return;
          const file = read.files[0];
          if (!file) {
            unreadableNames.push(shortName(p.name));
            continue;
          }
          const ready = await preparePanoramaPhotoFile(file, controller.signal);
          if (controller.signal.aborted) return;
          inputs.push({
            id: p.id,
            name: p.name,
            file: ready.file,
            ...(ready.exifHeader ? { exifHeader: ready.exifHeader } : {}),
          });
        }
      }
      if (controller.signal.aborted) return;
      if (inputs.length < MIN_PHOTOS) {
        setPhase({
          kind: 'pick',
          notice: unreadableNames.length > 0 ? COPY.unreadablePhotos(unreadableNames) : COPY.needMore,
        });
        return;
      }

      clientRef.current?.dispose();
      const client = new PanoramaWorkerClient();
      clientRef.current = client;
      const limits = readPanoramaDeviceLimits();

      const result: AnalyzedPanoramaResult = await client.analyze(inputs, limits, controller.signal, (progress) => {
        if (!controller.signal.aborted) {
          setPhase({
            kind: 'working',
            progress: { fraction: 0.18 + progress.fraction * 0.82, step: progress.step },
          });
        }
      });
      if (controller.signal.aborted) return;

      previewFrameRef.current = { width: result.previewWidth, height: result.previewHeight, rgba: result.previewRgba };
      desiredPreviewRef.current = { crop: true, tilt: 0 };
      setCropToRectangle(true);
      setHorizonTiltDeg(0);
      setPhase({
        kind: 'preview',
        matchedCount: result.matchedCount,
        excludedNames: result.excludedNames,
        unreadableNames,
        sizeInfo: result.sizeInfo,
        isSharpening: true,
      });

      // Immediately sharpen the fast preview asynchronously so the wide picture appears at once and gets sharper.
      pendingRenderRef.current = { crop: true, tilt: 0, quality: 'sharp' };
      drainRenderQueue();
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) return;
      clientRef.current?.dispose();
      clientRef.current = null;
      setPhase({
        kind: 'pick',
        notice: error instanceof Error ? error.message : 'Could not join these photos into a panorama.',
      });
    }
  }, [actions, drainRenderQueue]);

  // Auto-start when opened from Project selection with 2..8 chosen photos (StrictMode-safe: resets on aborted unmount).
  const startJoinRef = useRef(startJoin);
  startJoinRef.current = startJoin;
  useEffect(() => {
    if (!open || !initialProjectRefs || initialProjectRefs.length < MIN_PHOTOS) return undefined;
    if (autoStartedRef.current) return undefined;
    autoStartedRef.current = true;
    void startJoinRef.current();
    return () => {
      if (abortRef.current?.signal.aborted || phaseRef.current.kind === 'working') {
        autoStartedRef.current = false;
      }
    };
  }, [initialProjectRefs, open]);

  const buildAndOpenPanorama = useCallback(async () => {
    if (phase.kind !== 'preview' || !actions) return;
    const client = clientRef.current;
    if (!client) return;
    if (sharpenTimerRef.current !== null) {
      window.clearTimeout(sharpenTimerRef.current);
      sharpenTimerRef.current = null;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setPreviewNotice(null);
    setBuildingProgress({ fraction: 0.04, step: COPY.creatingPanorama });

    try {
      const opened = await buildAndOpenStreamingPanorama({
        client,
        cropToRectangle,
        horizonTiltDeg,
        actions,
        signal: controller.signal,
        onProgress: (fraction, step) => {
          if (!controller.signal.aborted) {
            setBuildingProgress({ fraction, step });
          }
        },
      });
      if (controller.signal.aborted) return;
      if (!opened) {
        setBuildingProgress(null);
        return;
      }
      client.dispose();
      clientRef.current = null;
      setBuildingProgress(null);
      onDone();
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) return;
      const message = error instanceof Error ? error.message : COPY.installFailed;
      setBuildingProgress(null);
      actions.showToast?.(message, 'error');
      if (clientRef.current?.isAlive) {
        setPreviewNotice(message);
      } else {
        clientRef.current?.dispose();
        clientRef.current = null;
        setPhase({ kind: 'pick', notice: message });
      }
    }
  }, [actions, cropToRectangle, horizonTiltDeg, onDone, phase.kind]);

  // Register footer buttons for each phase.
  useEffect(() => {
    if (phase.kind === 'pick') {
      registerFooter(
        <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={cancelWork} type="button">{COPY.cancel}</button>
          <button
            className={DIALOG_SUBMIT_BUTTON_CLASS}
            data-panorama-join=""
            disabled={photos.length < MIN_PHOTOS}
            onClick={() => void startJoin()}
            type="button"
          >
            {COPY.joinAction}
          </button>
        </>,
      );
    } else if (phase.kind === 'working' || isBuilding) {
      registerFooter(
        <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={cancelWork} type="button">{COPY.cancel}</button>,
      );
    } else {
      registerFooter(
        <div className="flex w-full items-center justify-between gap-3">
          <button
            className={DIALOG_CANCEL_BUTTON_CLASS}
            onClick={() => {
              if (sharpenTimerRef.current !== null) {
                window.clearTimeout(sharpenTimerRef.current);
                sharpenTimerRef.current = null;
              }
              clientRef.current?.dispose();
              clientRef.current = null;
              setPreviewNotice(null);
              setPhase({ kind: 'pick', notice: null });
            }}
            type="button"
          >
            {COPY.changePhotos}
          </button>
          <div className="flex items-center gap-2">
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={cancelWork} type="button">{COPY.cancel}</button>
            <button
              className={DIALOG_SUBMIT_BUTTON_CLASS}
              data-panorama-create=""
              onClick={() => void buildAndOpenPanorama()}
              type="button"
            >
              {COPY.createPanorama}
            </button>
          </div>
        </div>,
      );
    }
  }, [buildAndOpenPanorama, cancelWork, isBuilding, phase.kind, photos.length, registerFooter, startJoin]);

  if (phase.kind === 'pick') {
    return (
      <MultiPhotoPickStage
        chooseRef={chooseRef}
        copy={COPY}
        dropOutlineClass="outline-[var(--door)]"
        gridColsClass="grid-cols-4"
        inputDataAttribute="data-panorama-input"
        maxPhotos={MAX_PHOTOS}
        minPhotos={MIN_PHOTOS}
        notice={phase.notice}
        onAddFiles={addFiles}
        onRemove={removePhoto}
        onThumbError={clearBrokenThumb}
        onToggleOpen={toggleOpenPhoto}
        openPhotos={openPhotos}
        photos={photos}
        selectedRingClass="shadow-[0_0_0_1.5px_var(--door)]"
        thumbAspectClass="aspect-[4/3]"
      />
    );
  }

  if (phase.kind === 'working') {
    return <PhotoWorkProgress progress={phase.progress} />;
  }

  if (buildingProgress) {
    return <PhotoWorkProgress progress={buildingProgress} />;
  }

  const updateHorizonTilt = (nextDeg: number, finalize: boolean) => {
    const clamped = Math.round(Math.max(-MAX_TILT_DEG, Math.min(MAX_TILT_DEG, nextDeg)) * 10) / 10;
    setHorizonTiltDeg(clamped);
    requestPreview(cropToRectangle, clamped, finalize ? 'sharp' : 'fast', !finalize);
  };

  const onStagePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    horizonDragRef.current = { pointerId: event.pointerId, startX: event.clientX, startTilt: horizonTiltDeg };
    setDraggingHorizon(true);
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Synthetic pointer events. */ }
  };

  const onStagePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = horizonDragRef.current;
    if (!drag) return;
    if ((event.buttons & 1) === 0) {
      horizonDragRef.current = null;
      setDraggingHorizon(false);
      return;
    }
    const deltaDeg = (event.clientX - drag.startX) * 0.04;
    updateHorizonTilt(drag.startTilt + deltaDeg, false);
  };

  const endStageDrag = (event: PointerEvent<HTMLDivElement>) => {
    const drag = horizonDragRef.current;
    if (!drag) return;
    horizonDragRef.current = null;
    setDraggingHorizon(false);
    if (event.currentTarget.hasPointerCapture?.(drag.pointerId)) {
      try { event.currentTarget.releasePointerCapture(drag.pointerId); } catch { /* Already released. */ }
    }
    requestPreview(cropToRectangle, horizonTiltDeg, 'sharp', false);
  };

  return (
    <div className="space-y-3.5">
      {previewNotice ? (
        <div className="flex items-start justify-between gap-3 rounded-floating bg-danger-surface px-3.5 py-2.5 text-[12px] leading-4 text-primary" role="alert">
          <span>{previewNotice}</span>
          <button
            aria-label={COPY.cancel}
            className="focus-ring -mr-1 -mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded text-secondary hover:bg-control-fill hover:text-primary"
            onClick={() => setPreviewNotice(null)}
            type="button"
          >
            <X aria-hidden size={12} />
          </button>
        </div>
      ) : null}

      {phase.unreadableNames.length > 0 ? (
        <div className="rounded-floating bg-control-fill px-3.5 py-2 text-[12px] leading-4 text-secondary" role="status">
          {COPY.unreadablePhotos(phase.unreadableNames)}
        </div>
      ) : null}

      {phase.excludedNames.length > 0 ? (
        <div className="rounded-floating bg-control-fill px-3.5 py-2 text-[12px] leading-4 text-secondary" data-panorama-excluded="" role="status">
          {COPY.leftOut(phase.excludedNames)}
        </div>
      ) : null}

      {/* Wide panorama preview: drag horizontally to tilt the horizon; subtle level grid appears only while dragging. */}
      <div
        className="relative grid h-[clamp(260px,calc(100vh-330px),440px)] w-full select-none place-items-center overflow-hidden rounded-floating bg-canvas p-3 cursor-ew-resize"
        data-panorama-stage=""
        onPointerCancel={endStageDrag}
        onPointerDown={onStagePointerDown}
        onPointerMove={onStagePointerMove}
        onPointerUp={endStageDrag}
        title={COPY.horizonDragHint}
      >
        <canvas
          aria-label={COPY.title}
          className="block rounded-[2px] shadow-[0_0_0_1px_var(--control-hairline)]"
          data-panorama-preview=""
          ref={previewCanvasRef}
          style={{
            aspectRatio: `${phase.sizeInfo.finalWidth.toString()} / ${phase.sizeInfo.finalHeight.toString()}`,
            width: `min(100%, calc(clamp(236px, calc(100vh - 354px), 416px) * ${(phase.sizeInfo.finalWidth / Math.max(1, phase.sizeInfo.finalHeight)).toFixed(4)}))`,
            height: 'auto',
            ...(cropToRectangle ? {} : {
              backgroundImage: 'repeating-conic-gradient(var(--control-fill) 0% 25%, transparent 0% 50%)',
              backgroundSize: '16px 16px',
            }),
          }}
        />
        {draggingHorizon ? (
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-3 h-[calc(100%-24px)] w-[calc(100%-24px)]"
            preserveAspectRatio="none"
            viewBox="0 0 100 100"
          >
            <line stroke="var(--door)" strokeOpacity="0.65" strokeWidth="1" vectorEffect="non-scaling-stroke" x1="0" x2="100" y1="50" y2="50" />
            <line stroke="currentColor" strokeOpacity="0.22" strokeWidth="1" vectorEffect="non-scaling-stroke" x1="0" x2="100" y1="25" y2="25" />
            <line stroke="currentColor" strokeOpacity="0.22" strokeWidth="1" vectorEffect="non-scaling-stroke" x1="0" x2="100" y1="75" y2="75" />
          </svg>
        ) : null}
      </div>

      {/* Two clean choices only: Cut to a Full Rectangle (on by default) and Horizon tilt drag. */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-floating bg-control-fill px-4 py-3">
        <label className="inline-flex cursor-pointer items-center gap-2.5 text-[13px] text-primary">
          <input
            checked={cropToRectangle}
            className="h-4 w-4 accent-[var(--door)]"
            data-panorama-crop=""
            onChange={(event) => {
              const next = event.target.checked;
              setCropToRectangle(next);
              requestPreview(next, horizonTiltDeg, 'fast', true);
            }}
            type="checkbox"
          />
          <span>{COPY.cutToRectangle}</span>
        </label>

        <div className="flex min-w-[260px] flex-1 max-w-sm items-center gap-3">
          <span className="shrink-0 text-[12px] text-secondary">{COPY.horizonTilt}</span>
          <input
            aria-label={COPY.horizonTilt}
            className="h-1.5 flex-1 cursor-ew-resize accent-[var(--door)]"
            data-panorama-horizon=""
            max={MAX_TILT_DEG}
            min={-MAX_TILT_DEG}
            onChange={(event) => updateHorizonTilt(Number(event.target.value), false)}
            onPointerDown={() => setDraggingHorizon(true)}
            onPointerUp={() => {
              setDraggingHorizon(false);
              requestPreview(cropToRectangle, horizonTiltDeg, 'sharp', false);
            }}
            step={0.1}
            type="range"
            value={horizonTiltDeg}
          />
          <button
            className="focus-ring numeric w-12 shrink-0 rounded px-1.5 py-0.5 text-right text-[12px] text-secondary hover:bg-control-fill-hover hover:text-primary"
            disabled={Math.abs(horizonTiltDeg) < 0.05}
            onClick={() => updateHorizonTilt(0, true)}
            title={COPY.resetHorizon}
            type="button"
          >
            {horizonTiltDeg > 0 ? `+${horizonTiltDeg.toFixed(1)}°` : `${horizonTiltDeg.toFixed(1)}°`}
          </button>
        </div>
      </div>

      {/* Plain size line; names both sizes if reduced to fit the app's limit. */}
      <div className="flex items-center justify-between gap-3 text-[12px] text-secondary">
        <span className="numeric" data-panorama-size="">
          {phase.sizeInfo.wasReduced
            ? COPY.reducedSize(phase.sizeInfo.nativeWidth, phase.sizeInfo.nativeHeight, phase.sizeInfo.finalWidth, phase.sizeInfo.finalHeight)
            : COPY.fullSizeLine(phase.sizeInfo.finalWidth, phase.sizeInfo.finalHeight)}
        </span>
        {phase.isSharpening ? <span className="text-[11px] text-muted">{COPY.sharpening}</span> : null}
      </div>
    </div>
  );
}

/** File ▸ Join into a Panorama…: join 2–8 overlapping photos into one wide single-layer document. */
export function PanoramaDialog({
  initialProjectRefs = null,
  onOpenChange,
  open,
}: {
  readonly initialProjectRefs?: readonly LibraryDocumentRef[] | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
}) {
  const visit = useDialogVisit(open);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const [subtitle, setSubtitle] = useState<string>(COPY.subtitlePick(0));
  const [wide, setWide] = useState(false);
  const [busy, setBusy] = useState(false);
  const [footer, setFooter] = useState<React.ReactNode>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per open visit, matching PhotoLayoutDialog.
  const openPhotos = useMemo(() => (open ? readOpenTabPhotos() : []), [visit]);

  const handlePhaseChange = useCallback((nextWide: boolean, nextBusy: boolean) => {
    setWide(nextWide);
    setBusy(nextBusy);
  }, []);

  return (
    <Dialog
      dismissable={!busy}
      escapeDismissable={!busy}
      footer={footer}
      icon={PanelsTopLeft}
      initialFocusRef={chooseRef as RefObject<HTMLElement>}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass={wide ? PREVIEW_WIDTH_CLASS : PICK_WIDTH_CLASS}
      title={COPY.title}
      tone="tool"
    >
      <PanoramaBody
        chooseRef={chooseRef}
        initialProjectRefs={initialProjectRefs}
        key={visit}
        onCancel={() => onOpenChange(false)}
        onDone={() => onOpenChange(false)}
        onPhaseChange={handlePhaseChange}
        onSubtitle={setSubtitle}
        open={open}
        openPhotos={openPhotos}
        registerFooter={setFooter}
      />
    </Dialog>
  );
}
