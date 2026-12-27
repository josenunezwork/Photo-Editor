import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { isLibraryThumbnailReference } from '@/lib/library/documentThumbnailStore';
import { holdLibraryThumbnailUrl, loadLibraryThumbnailUrl } from '@/lib/library/libraryThumbnailUrls';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { PanoramaFound, PanoramaPhotoInput, PanoramaView } from '@/lib/panorama/panoramaProtocol';
import { PanoramaWorkerClient, type PanoramaPicture, type PanoramaProgress } from '@/lib/panorama/panoramaWorkerClient';
import { countNoun } from '@/lib/shell/copyFormat';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Panorama } from '@/ui/icons/glyphs/file';
import { Checkbox, Dialog, Slider } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import { MultiPhotoPickStage, PhotoWorkProgress } from './MultiPhotoPickStage';
import { drawRgbaToCanvas, isAbortError, isPhotoFile, readOpenTabPhotos, shortName } from './multiPhotoDocument';
import { PANORAMA_COPY as COPY } from './panoramaCopy';
import { createPanoramaDocument, readPanoramaLimits, readPanoramaPhoto, type PanoramaPhoto } from './panoramaDocument';
import { useDialogVisit } from './useDialogVisit';
import { LEAVE_QUESTION_COPY, useLeaveQuestion } from './useLeaveQuestion';

const MIN_PHOTOS = 2;
const MAX_PHOTOS = 8;
const MAX_TILT_DEG = 12;
const FIRST_VIEW: PanoramaView = { cropToRectangle: true, horizonTiltDeg: 0 };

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
  const [leveling, setLeveling] = useState(false);
  const client = useRef<PanoramaWorkerClient | null>(null);
  const job = useRef<AbortController | null>(null);
  const wanted = useRef(FIRST_VIEW);
  const drawing = useRef(false);
  const addedUrls = useRef<string[]>([]);

  const stop = () => {
    job.current?.abort();
    client.current?.dispose();
    client.current = null;
  };

  /** Without a worker nothing is joined any more, so the photos are shown again. */
  const fail = (error: unknown) => {
    if (!client.current?.isAlive) setJoined(null);
    setProgress(null);
    setNotice(error instanceof Error ? error.message : COPY.installFailed);
  };

  /** Shows what is wanted now: small at once, then sharp when nothing newer is wanted. */
  const draw = async (next: PanoramaView) => {
    wanted.current = next;
    const worker = client.current;
    if (!worker || drawing.current) return;
    drawing.current = true;
    const show = async (now: PanoramaView, sharp: boolean) => setPicture({ ...await worker.preview(now, sharp), uneven: !now.cropToRectangle });
    try {
      let drawn: PanoramaView | null = null;
      while (drawn !== wanted.current) {
        const now: PanoramaView = wanted.current;
        await show(now, false);
        if (now !== wanted.current) continue;
        await show(now, true);
        drawn = now;
      }
    } catch (error) {
      if (!isAbortError(error)) fail(error);
    } finally {
      drawing.current = false;
    }
  };

  const join = async () => {
    stop();
    if (!actions) { fail(new Error(COPY.rendererUnavailable)); return; }
    const controller = new AbortController();
    job.current = controller;
    const { signal } = controller;
    setNotice(null);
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
      setPicture({ ...await worker.preview(FIRST_VIEW, false, signal), uneven: false });
      setView(FIRST_VIEW);
      setJoined({ ...found, unreadableNames });
      setProgress(null);
      void draw(FIRST_VIEW);
    } catch (error) {
      if (signal.aborted) return;
      stop();
      fail(error);
    }
  };

  const create = async () => {
    const worker = client.current;
    if (!actions || !joined || !worker) return;
    const controller = new AbortController();
    job.current = controller;
    setNotice(null);
    setProgress({ fraction: 0, step: COPY.creating });
    try {
      const made = await createPanoramaDocument({
        actions, client: worker, name: joined.firstName, onProgress: setProgress, signal: controller.signal, view,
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
    const urls = addedUrls.current;
    return () => { for (const url of urls) URL.revokeObjectURL(url); };
  }, []);

  const add = (files: readonly File[]) => {
    const found = files.filter(isPhotoFile);
    const taken = found.slice(0, MAX_PHOTOS - photos.length).map((file) => {
      const url = URL.createObjectURL(file);
      addedUrls.current.push(url);
      return { file, id: url, name: file.name, url };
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

  const change = (next: Partial<PanoramaView>) => {
    const changed = { ...view, ...next };
    setView(changed);
    void draw(changed);
  };

  const shown = joined && picture ? { ...joined, picture, size: picture.sizeInfo } : null;
  const working = progress !== null;
  const leave = useLeaveQuestion({
    open,
    hasWork: photos.length > 0 && !working,
    body: LEAVE_QUESTION_COPY.body([countNoun(photos.length, 'photo')]),
    onLeave: onClose,
  });
  const missing = [
    ...(joined?.unreadableNames.length ? [COPY.unreadable(joined.unreadableNames)] : []),
    ...(joined?.excludedNames.length ? [COPY.leftOut(joined.excludedNames)] : []),
  ];
  const cancel = <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{COPY.cancel}</button>;
  return (
    <>
      <Dialog
        dismissable={photos.length === 0}
        escapeDismissable
        footer={shown ? (
          <>
            <button
              className={`${DIALOG_CANCEL_BUTTON_CLASS} mr-auto`}
              disabled={working}
              onClick={() => { stop(); setJoined(null); setNotice(null); }}
              type="button"
            >
              {COPY.changePhotos}
            </button>
            {cancel}
            <button className={DIALOG_SUBMIT_BUTTON_CLASS} data-panorama-create="" disabled={working} form={formId} type="submit">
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
    >
      {shown ? (
        <form
          className="space-y-3"
          id={formId}
          onSubmit={(event) => { event.preventDefault(); if (!working) void create(); }}
        >
          {notice ? <p className="rounded-floating bg-danger-surface px-3.5 py-2 text-[12px] leading-4 text-primary" role="alert">{notice}</p> : null}
          {missing.length > 0 ? (
            <p className="rounded-floating bg-control-fill px-3.5 py-2 text-[12px] leading-4 text-secondary" data-panorama-excluded="" role="status">
              {missing.join(' ')}
            </p>
          ) : null}
          <PanoramaPreview key={String(shown.picture.uneven)} lines={leveling} picture={shown.picture} />
          {progress ? <PhotoWorkProgress beside progress={progress} /> : <div className="flex min-h-9 items-center justify-between gap-6 px-1">
            <Checkbox
              checked={view.cropToRectangle}
              data-panorama-crop=""
              label={COPY.cutToRectangle}
              onChange={(event) => change({ cropToRectangle: event.target.checked })}
            />
            <div
              className="flex w-80 items-center gap-3 text-[12px]"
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
