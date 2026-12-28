import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { isLibraryThumbnailReference } from '@/lib/library/documentThumbnailStore';
import { holdLibraryThumbnailUrl, loadLibraryThumbnailUrl } from '@/lib/library/libraryThumbnailUrls';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ExcludedPanoramaPhoto, PanoramaFound, PanoramaPhotoInput, PanoramaView } from '@/lib/panorama/panoramaProtocol';
import { PanoramaWorkerClient, type PanoramaPicture, type PanoramaProgress } from '@/lib/panorama/panoramaWorkerClient';
import { countNoun } from '@/lib/shell/copyFormat';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Panorama } from '@/ui/icons/glyphs/file';
import { Dialog, Slider, ToggleGroup } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import { MultiPhotoPickStage, PhotoWorkProgress } from './MultiPhotoPickStage';
import { drawRgbaToCanvas, isAbortError, isPhotoFile, readOpenTabPhotos, shortName } from './multiPhotoDocument';
import { computePanoramaAutoTiltDegAsync } from './panoramaAutoLevel';
import { PANORAMA_COPY as COPY } from './panoramaCopy';
import { createPanoramaDocument, readPanoramaLimits, readPanoramaPhoto, type PanoramaPhoto } from './panoramaDocument';
import { fillPanoramaBorderRgba } from './panoramaEdgeFill';
import { useDialogVisit } from './useDialogVisit';
import { LEAVE_QUESTION_COPY, useLeaveQuestion } from './useLeaveQuestion';

const MIN_PHOTOS = 2;
const MAX_PHOTOS = 8;
const MAX_TILT_DEG = 12;
const FIRST_VIEW: PanoramaView = { cropToRectangle: true, horizonTiltDeg: 0 };

type EdgeMode = 'crop' | 'fill' | 'keep';

interface ManualDraft {
  readonly photo: ExcludedPanoramaPhoto;
  readonly side: 'left' | 'right';
  readonly overlapPct: number;
  readonly shiftYPct: number;
  readonly leftNeighborName: string;
  readonly rightNeighborName: string;
  readonly vertical: boolean;
}

const EDGE_ITEMS = [
  { label: COPY.edgeCrop, value: 'crop' },
  { label: COPY.edgeFill, value: 'fill' },
  { label: COPY.edgeKeep, value: 'keep' },
];
const shiftYPctText = (v: number) => `${v > 0 ? '+' : ''}${v}%`;

interface ShownPicture extends PanoramaPicture {
  /** Not cut: empty where no photo is. */
  readonly uneven: boolean;
}

/** The wide picture, as large as the window allows. Level lines lie over it while the horizon is moved. */
function PanoramaPreview({ lines, picture }: { readonly lines: boolean; readonly picture: ShownPicture }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { height, rgba, sizeInfo, uneven, width } = picture;
  const aspect = sizeInfo.finalWidth / sizeInfo.finalHeight;
  // The picture changes its shape a little while it is straightened; its place keeps the first one, so the window stands still.
  const [place] = useState(aspect);
  useLayoutEffect(() => { if (canvas.current) drawRgbaToCanvas(canvas.current, rgba, width, height); }, [height, rgba, width]);
  return (
    <div className="grid min-h-[180px] place-items-center overflow-hidden rounded-floating bg-canvas p-3">
      <div
        className="grid place-items-center"
        style={{ aspectRatio: place, width: `min(100%, calc(clamp(220px, calc(100vh - 330px), 440px) * ${place.toFixed(4)}))` }}
      >
        <div className="relative" style={{ aspectRatio: aspect, width: `${Math.min(100, 100 * aspect / place).toFixed(2)}%` }}>
          <canvas aria-label={COPY.title} className={`block h-full w-full ${uneven ? 'checkerboard' : ''}`} data-panorama-preview="" ref={canvas} role="img" />
          {lines ? [25, 50, 75].map((top) => (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 h-px bg-[var(--canvas-ink)] shadow-[0_0_0_0.5px_var(--canvas-ink-casing)]"
              key={top}
              style={{ top: `${top.toString()}%` }}
            />
          )) : null}
        </div>
      </div>
    </div>
  );
}

/** One visit: choosing the photos, joining them, then two choices and Create. */
function PanoramaVisit({ chosen, onClose, open }: {
  readonly chosen: readonly LibraryDocumentRef[];
  readonly onClose: () => void;
  readonly open: boolean;
}) {
  const actions = useCanvasActions();
  const formId = useId();
  const start = useRef<HTMLButtonElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const [openPhotos] = useState(readOpenTabPhotos);
  const [photos, setPhotos] = useState<readonly PanoramaPhoto[]>(() => (
    chosen.map((ref) => ({ id: ref.id, name: ref.title, projectRef: ref, url: isLibraryThumbnailReference(ref.thumbnail) ? null : ref.thumbnail }))
  ));
  const [notice, setNotice] = useState<string | null>(null);
  const [progress, setProgress] = useState<PanoramaProgress | null>(() => (
    chosen.length < MIN_PHOTOS ? null : { fraction: 0, step: COPY.reading(1, chosen.length) }
  ));
  const [joined, setJoined] = useState<PanoramaFound | null>(null);
  const [picture, setPicture] = useState<ShownPicture | null>(null);
  const [view, setView] = useState(FIRST_VIEW);
  const [edgeMode, setEdgeMode] = useState<EdgeMode>('crop');
  const [manual, setManual] = useState<ManualDraft | null>(null);
  const [fillingPreview, setFillingPreview] = useState(false);
  const [leveling, setLeveling] = useState(false);
  const client = useRef<PanoramaWorkerClient | null>(null);
  const job = useRef<AbortController | null>(null);
  const fillJob = useRef<AbortController | null>(null);
  const wanted = useRef<{ readonly view: PanoramaView; readonly edge: EdgeMode }>({ view: FIRST_VIEW, edge: 'crop' });
  const drawing = useRef(false);
  const addedUrls = useRef<string[]>([]);
  const mounted = useRef(true);
  const unreadableNamesRef = useRef<readonly string[]>([]);
  const joinedRef = useRef<PanoramaFound | null>(null);
  const wantedManual = useRef<{ readonly draft: ManualDraft | null; readonly commit: boolean } | undefined>(undefined);
  const manualDrain = useRef<Promise<void> | null>(null);
  const manualEpoch = useRef(0);

  const stop = () => {
    manualEpoch.current += 1;
    wantedManual.current = undefined;
    joinedRef.current = null;
    fillJob.current?.abort();
    fillJob.current = null;
    setFillingPreview(false);
    job.current?.abort();
    client.current?.dispose();
    client.current = null;
  };

  /** Without a worker nothing is joined any more, so the photos are shown again. */
  const fail = (error: unknown) => {
    if (!client.current?.isAlive) setJoined(null);
    setProgress(null);
    setFillingPreview(false);
    setNotice(error instanceof Error ? error.message : COPY.installFailed);
  };

  /** Shows what is wanted now: small at once, then sharp when nothing newer is wanted, and on-device border fill when chosen. */
  const draw = async (nextView: PanoramaView, nextEdge: EdgeMode) => {
    wanted.current = { view: nextView, edge: nextEdge };
    fillJob.current?.abort();
    const worker = client.current;
    if (!worker) return;
    setFillingPreview(nextEdge === 'fill' && !nextView.cropToRectangle);
    if (drawing.current) return;
    drawing.current = true;
    const show = async (now: { readonly view: PanoramaView; readonly edge: EdgeMode }, sharp: boolean) => {
      const pic = await worker.preview(now.view, sharp);
      if (client.current !== worker) return;
      if (now.edge === 'fill' && !now.view.cropToRectangle) {
        if (!sharp) {
          setPicture({ ...pic, uneven: true });
          return;
        }
        const ctrl = new AbortController();
        fillJob.current = ctrl;
        try {
          const filled = await fillPanoramaBorderRgba(pic.rgba, pic.width, pic.height, ctrl.signal);
          if (!ctrl.signal.aborted && wanted.current === now && client.current === worker) {
            setNotice(null);
            setPicture({ ...pic, rgba: filled, uneven: false });
          }
        } catch (error) {
          if (isAbortError(error) && ctrl.signal.aborted) return;
          if (wanted.current === now && client.current === worker) {
            setPicture({ ...pic, uneven: true });
            setNotice(error instanceof Error ? error.message : COPY.fillFailed);
          }
        } finally {
          if (fillJob.current === ctrl) fillJob.current = null;
        }
        return;
      }
      if (wanted.current === now) setNotice(null);
      setPicture({ ...pic, uneven: now.edge === 'keep' && !now.view.cropToRectangle });
    };
    try {
      let drawn: { readonly view: PanoramaView; readonly edge: EdgeMode } | null = null;
      while (drawn !== wanted.current && client.current === worker) {
        const now: { readonly view: PanoramaView; readonly edge: EdgeMode } = wanted.current;
        await show(now, false);
        if (now !== wanted.current || client.current !== worker) continue;
        await show(now, true);
        if (now === wanted.current) drawn = now;
      }
    } catch (error) {
      if (!isAbortError(error)) fail(error);
    } finally {
      drawing.current = false;
      setFillingPreview(false);
    }
  };

  const join = async () => {
    stop();
    if (!actions) { fail(new Error(COPY.rendererUnavailable)); return; }
    const controller = new AbortController();
    job.current = controller;
    const { signal } = controller;
    setNotice(null);
    setManual(null);
    try {
      const inputs: PanoramaPhotoInput[] = [];
      const unreadable: string[] = [];
      for (const [index, photo] of photos.entries()) {
        setProgress({ fraction: 0.16 * index / photos.length, step: COPY.reading(index + 1, photos.length) });
        const input = await readPanoramaPhoto(photo, actions, signal);
        if (input) inputs.push(input);
        else unreadable.push(shortName(photo.name));
      }
      if (inputs.length < MIN_PHOTOS) throw new Error(COPY.unreadable(unreadable));
      const limits = await readPanoramaLimits(actions);
      signal.throwIfAborted();
      const worker = new PanoramaWorkerClient();
      client.current = worker;
      const found = await worker.analyze(inputs, limits, signal, ({ fraction, step }) => setProgress({ fraction: 0.16 + 0.84 * fraction, step }));
      const unreadableNames = [...unreadable, ...found.unreadableNames];
      if (found.matchedCount < MIN_PHOTOS) throw new Error(COPY.unreadable(unreadableNames));
      unreadableNamesRef.current = unreadableNames;
      let initialView: PanoramaView = FIRST_VIEW;
      let firstPreview = await worker.preview(FIRST_VIEW, false, signal);
      if (found.needsHorizonRefine) {
        const autoTilt = await computePanoramaAutoTiltDegAsync(
          firstPreview.rgba,
          firstPreview.width,
          firstPreview.height,
          found.horizonRefineMode === 'sure' ? 'sure' : 'full',
          signal,
        );
        if (Math.abs(autoTilt) >= 0.35) {
          initialView = { ...FIRST_VIEW, horizonTiltDeg: autoTilt };
          firstPreview = await worker.preview(initialView, false, signal);
        }
      }
      setPicture({ ...firstPreview, uneven: false });
      setView(initialView);
      setEdgeMode('crop');
      const nextJoined = { ...found, unreadableNames };
      joinedRef.current = nextJoined;
      setJoined(nextJoined);
      setProgress(null);
      void draw(initialView, 'crop');
    } catch (error) {
      if (signal.aborted) return;
      stop();
      fail(error);
    }
  };

  const create = async () => {
    const worker = client.current;
    if (!actions || !joined || !worker) return;
    fillJob.current?.abort();
    const controller = new AbortController();
    job.current = controller;
    setNotice(null);
    setProgress({ fraction: 0, step: COPY.creating });
    try {
      // Settle any in-flight manual slider update and commit an open manual draft so the built panorama matches preview.
      if (manual) {
        wantedManual.current = { draft: manual, commit: true };
        setManual(null);
        await drainManual();
      } else if (manualDrain.current) {
        await manualDrain.current;
      }
      if (controller.signal.aborted || client.current !== worker) return;
      const made = await createPanoramaDocument({
        actions,
        client: worker,
        fillBorder: wanted.current.edge === 'fill',
        name: joinedRef.current?.firstName ?? joined.firstName,
        onProgress: setProgress,
        signal: controller.signal,
        view: wanted.current.view,
      });
      if (made) onClose();
      else setProgress(null);
    } catch (error) {
      if (!controller.signal.aborted) fail(error);
    }
  };

  // Photos that were chosen in a project are joined at once. Closing the window ends its work.
  useEffect(() => {
    if (!open) return undefined;
    if (photos.length >= MIN_PHOTOS) void join();
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once when it opens, with the photos it opened with.
  }, [open]);

  // The small pictures the project keeps of them.
  useEffect(() => {
    const release = chosen.map(({ id, thumbnail }) => {
      if (!isLibraryThumbnailReference(thumbnail)) return undefined;
      void loadLibraryThumbnailUrl(thumbnail).then((url) => setPhotos((now) => now.map((photo) => (photo.id === id ? { ...photo, url } : photo))));
      return holdLibraryThumbnailUrl(thumbnail);
    });
    return () => { for (const letGo of release) letGo?.(); };
  }, [chosen]);

  useEffect(() => {
    mounted.current = true;
    const urls = addedUrls.current;
    return () => {
      mounted.current = false;
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, []);

  const add = (files: readonly File[]) => {
    const found = files.filter(isPhotoFile);
    const base = performance.now();
    const taken = found.slice(0, MAX_PHOTOS - photos.length).map((file, idx) => {
      // Avoid decoding 6 x 24 MP JPEGs synchronously as full-size <img> thumbnails on the main thread.
      const largeFile = file.size > 1_500_000;
      const url = largeFile ? null : URL.createObjectURL(file);
      if (url) addedUrls.current.push(url);
      const id = url ?? `pick-${base}-${idx}-${file.name}`;
      if (largeFile && typeof createImageBitmap === 'function') {
        void createImageBitmap(file, { resizeWidth: 160, resizeQuality: 'low' }).then((bmp) => {
          if (!mounted.current) { bmp.close(); return; }
          const canvas = document.createElement('canvas');
          canvas.width = bmp.width;
          canvas.height = bmp.height;
          canvas.getContext('2d')?.drawImage(bmp, 0, 0);
          bmp.close();
          canvas.toBlob((blob) => {
            if (!blob || !mounted.current) return;
            const thumbUrl = URL.createObjectURL(blob);
            addedUrls.current.push(thumbUrl);
            setPhotos((now) => now.map((p) => (p.id === id ? { ...p, url: thumbUrl } : p)));
          }, 'image/jpeg', 0.72);
        }).catch(() => undefined);
      }
      return { file, id, name: file.name, url };
    });
    setPhotos([...photos, ...taken]);
    setNotice(taken.length < found.length ? COPY.maxEight : null);
  };

  const remove = (id: string) => {
    setPhotos(photos.filter((photo) => photo.id !== id));
    setNotice(null);
  };

  const toggleOpen = (photo: PanoramaPhoto) => {
    if (photos.some(({ id }) => id === photo.id)) remove(photo.id);
    else if (photos.length === MAX_PHOTOS) setNotice(COPY.maxEight);
    else { setPhotos([...photos, photo]); setNotice(null); }
  };

  const change = (next: Partial<PanoramaView>, nextEdge: EdgeMode = edgeMode) => {
    const changed = { ...view, ...next };
    setView(changed);
    setEdgeMode(nextEdge);
    void draw(changed, nextEdge);
  };

  const drainManual = (): Promise<void> => {
    if (manualDrain.current) return manualDrain.current;
    const run = (async () => {
      try {
        while (wantedManual.current !== undefined) {
          const req = wantedManual.current;
          wantedManual.current = undefined;
          const worker = client.current;
          if (!worker) return;
          const epoch = manualEpoch.current;
          const found = await worker.placeManual(
            req.draft
              ? {
                shotIndex: req.draft.photo.shotIndex,
                side: req.draft.side,
                overlapFrac: req.draft.overlapPct / 100,
                shiftYFrac: req.draft.shiftYPct / 100,
                commit: req.commit,
              }
              : null,
          );
          if (epoch !== manualEpoch.current || client.current !== worker) return;
          const nextJoined = { ...found, unreadableNames: unreadableNamesRef.current };
          joinedRef.current = nextJoined;
          setJoined(nextJoined);
          if (wantedManual.current === undefined) {
            void draw(wanted.current.view, wanted.current.edge);
          }
        }
      } catch (error) {
        if (!isAbortError(error)) fail(error);
      } finally {
        manualDrain.current = null;
        if (wantedManual.current !== undefined && client.current) void drainManual();
      }
    })();
    manualDrain.current = run;
    return run;
  };

  const updateManual = (next: ManualDraft | null, commit = false) => {
    if (!client.current || !joined) return;
    setManual(commit ? null : next);
    wantedManual.current = { draft: next, commit };
    void drainManual();
  };

  // Escape dismisses manual placement first instead of closing the whole panorama window.
  useEffect(() => {
    if (!manual) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setManual(null);
      wantedManual.current = { draft: null, commit: false };
      void drainManual();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `drainManual` reads refs directly; re-bind only while manual placement is open.
  }, [manual !== null]);

  const shown = joined && picture ? { ...joined, picture, size: picture.sizeInfo } : null;
  const working = progress !== null;
  const leave = useLeaveQuestion({
    open,
    hasWork: photos.length > 0 && !working,
    body: LEAVE_QUESTION_COPY.body([countNoun(photos.length, 'photo')]),
    onLeave: onClose,
  });
  const excludedPhotos = joined?.excludedPhotos ?? [];
  const cancel = <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{COPY.cancel}</button>;
  return (
    <>
      <Dialog
        dismissable={photos.length === 0}
        escapeDismissable={!manual}
        footer={shown ? (
          <>
            <button
              className={`${DIALOG_CANCEL_BUTTON_CLASS} mr-auto`}
              disabled={working}
              onClick={() => { stop(); setManual(null); setJoined(null); setPicture(null); setNotice(null); }}
              type="button"
            >
              {COPY.changePhotos}
            </button>
            {cancel}
            <button className={DIALOG_SUBMIT_BUTTON_CLASS} data-panorama-create="" disabled={working || fillingPreview} form={formId} type="submit">
              {COPY.create}
            </button>
          </>
        ) : working ? cancel : (
          <>
            {cancel}
            <button className={DIALOG_SUBMIT_BUTTON_CLASS} data-panorama-join="" disabled={photos.length < MIN_PHOTOS} form={formId} ref={submitRef} type="submit">
              {COPY.join}
            </button>
          </>
        )}
        icon={Panorama}
        initialFocusRef={start as RefObject<HTMLElement>}
        onOpenChange={(next) => { if (!next) { if (working) onClose(); else leave.ask(); } }}
        open={open}
      subtitle={shown ? COPY.subtitlePreview(shown.matchedCount, shown.size.finalWidth, shown.size.finalHeight) : COPY.subtitlePick(photos.length)}
      surfaceWidthClass={shown ? 'w-[min(1040px,calc(100vw-32px))]' : 'w-[min(680px,calc(100vw-32px))]'}
      title={COPY.title}
      tone="tool"
    >
      {shown ? (
        <form
          className="space-y-3"
          id={formId}
          onSubmit={(event) => { event.preventDefault(); if (!working && !fillingPreview) void create(); }}
        >
          {notice ? <p className="rounded-floating bg-danger-surface px-3.5 py-2 text-[12px] leading-4 text-primary" role="alert">{notice}</p> : null}
          {!manual && ((joined?.unreadableNames.length ?? 0) > 0 || excludedPhotos.length > 0) ? (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-floating bg-control-fill px-3.5 py-2 text-[12px] leading-4 text-secondary" role="status">
              <div className="min-w-0 flex-1 space-y-1" data-panorama-excluded="">
                {joined?.unreadableNames.length ? <p>{COPY.unreadable(joined.unreadableNames)}</p> : null}
                {excludedPhotos.map((item) => (
                  <p key={item.shotIndex}>{COPY.leftOutReason(item.name, item.reason)}</p>
                ))}
              </div>
              {excludedPhotos.length > 0 ? (
                <div className="flex shrink-0 flex-wrap gap-1.5">
                  {excludedPhotos.map((item) => (
                    <button
                      className="btn focus-ring rounded bg-elevated px-2.5 py-1 text-[12px] font-medium text-primary shadow-[0_0_0_1px_var(--control-hairline)] hover:bg-control-fill-hover disabled:opacity-50"
                      data-panorama-place-manual={item.name}
                      disabled={working}
                      key={item.shotIndex}
                      onClick={() => updateManual({
                        photo: item,
                        side: item.suggestedSide,
                        overlapPct: 30,
                        shiftYPct: 0,
                        leftNeighborName: shown.firstName,
                        rightNeighborName: shown.lastName ?? shown.firstName,
                        vertical: Boolean(shown.isVertical),
                      })}
                      type="button"
                    >
                      {COPY.placeBeside(item.neighborName)}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          <PanoramaPreview key={shown.matchedCount} lines={leveling} picture={shown.picture} />
          {progress ? <PhotoWorkProgress beside progress={progress} /> : manual ? (
            <div className="flex min-h-9 flex-wrap items-center justify-between gap-3 px-1 text-[12px]" data-panorama-manual-bar="">
              <ToggleGroup
                items={[
                  {
                    label: manual.vertical ? COPY.placeSideAbove(manual.leftNeighborName) : COPY.placeSideLeft(manual.leftNeighborName),
                    value: 'left',
                  },
                  {
                    label: manual.vertical ? COPY.placeSideBelow(manual.rightNeighborName) : COPY.placeSideRight(manual.rightNeighborName),
                    value: 'right',
                  },
                ]}
                label={manual.photo.name}
                onValueChange={(value) => { if (value === 'left' || value === 'right') updateManual({ ...manual, side: value }); }}
                value={manual.side}
              />
              <div className="flex items-center gap-2">
                <span className="text-secondary">{COPY.overlap}</span>
                <div className="w-24">
                  <Slider
                    defaultValue={30}
                    label={COPY.overlap}
                    max={60}
                    min={10}
                    onChange={(overlapPct) => updateManual({ ...manual, overlapPct })}
                    step={1}
                    value={manual.overlapPct}
                    valueText={`${manual.overlapPct}%`}
                  />
                </div>
                <span className="numeric w-8 text-right text-primary">{manual.overlapPct}%</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-secondary">{manual.vertical ? COPY.horizontalShift : COPY.verticalShift}</span>
                <div className="w-24">
                  <Slider
                    defaultValue={0}
                    label={manual.vertical ? COPY.horizontalShift : COPY.verticalShift}
                    max={25}
                    min={-25}
                    onChange={(shiftYPct) => updateManual({ ...manual, shiftYPct })}
                    origin={0}
                    step={1}
                    value={manual.shiftYPct}
                    valueText={`${shiftYPctText(manual.shiftYPct)}`}
                  />
                </div>
                <span className="numeric w-9 text-right text-primary">{shiftYPctText(manual.shiftYPct)}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  className="btn btn-ghost focus-ring min-h-8 rounded px-2.5 text-[12px] font-medium text-secondary hover:bg-button-fill hover:text-primary"
                  onClick={() => updateManual(null)}
                  type="button"
                >
                  {COPY.leaveOut}
                </button>
                <button
                  className="btn focus-ring min-h-8 rounded bg-control-fill px-3 text-[12px] font-medium text-primary shadow-[inset_0_0_0_1px_var(--control-hairline)] hover:bg-control-fill-hover"
                  data-panorama-manual-keep=""
                  onClick={() => updateManual(manual, true)}
                  type="button"
                >
                  {COPY.keepPlacement}
                </button>
              </div>
            </div>
          ) : <div className="flex min-h-9 flex-wrap items-center justify-between gap-4 px-1">
            <div className="flex items-center gap-2.5 text-[12px]" data-panorama-edge="">
              <span className="text-secondary">{COPY.edges}</span>
              <ToggleGroup
                items={EDGE_ITEMS}
                label={COPY.edges}
                onValueChange={(value) => {
                  if (value === 'crop' || value === 'fill' || value === 'keep') {
                    change({ cropToRectangle: value === 'crop' }, value);
                  }
                }}
                value={edgeMode}
              />
              {fillingPreview ? <span className="text-secondary">{COPY.fillingBorder}</span> : null}
            </div>
            <div
              className="flex w-72 items-center gap-3 text-[12px]"
              data-panorama-horizon=""
              onPointerCancelCapture={() => setLeveling(false)}
              onPointerDownCapture={() => setLeveling(true)}
              onPointerUpCapture={() => setLeveling(false)}
            >
              <span className="text-secondary">{COPY.straighten}</span>
              <div className="min-w-0 flex-1">
                <Slider
                  defaultValue={0}
                  fineDrag
                  label={COPY.straighten}
                  max={MAX_TILT_DEG}
                  min={-MAX_TILT_DEG}
                  onChange={(horizonTiltDeg) => change({ horizonTiltDeg })}
                  origin={0}
                  step={0.1}
                  value={view.horizonTiltDeg}
                  valueText={COPY.tilt(view.horizonTiltDeg)}
                />
              </div>
              <span className="numeric w-10 text-right text-primary">{COPY.tilt(view.horizonTiltDeg)}</span>
            </div>
          </div>}
          {shown.size.wasReduced ? (
            <p className="px-1 text-[12px] text-secondary" data-panorama-size="">{COPY.reducedSize(shown.size.nativeWidth, shown.size.nativeHeight)}</p>
          ) : null}
        </form>
      ) : progress ? <PhotoWorkProgress progress={progress} /> : (
        <form id={formId} onSubmit={(event) => { event.preventDefault(); if (photos.length >= MIN_PHOTOS) void join(); }}>
          <MultiPhotoPickStage
            chooseRef={start}
            copy={COPY}
            maxPhotos={MAX_PHOTOS}
            minPhotos={MIN_PHOTOS}
            notice={notice}
            onAddFiles={add}
            onRemove={remove}
            onToggleOpen={toggleOpen}
            openPhotos={openPhotos}
            photos={photos}
            shape="wide"
            submitRef={submitRef}
          />
        </form>
      )}
      </Dialog>
      {leave.question}
    </>
  );
}

/** File ▸ Join into a Panorama…, and the same for chosen photos of a project: overlapping photos become one wide picture in a new tab. */
export function PanoramaDialog({ chosen, onClose, open }: {
  readonly chosen: readonly LibraryDocumentRef[];
  readonly onClose: () => void;
  readonly open: boolean;
}) {
  return <PanoramaVisit chosen={chosen} key={useDialogVisit(open)} onClose={onClose} open={open} />;
}
