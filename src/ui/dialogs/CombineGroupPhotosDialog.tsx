import {
  useCallback, useEffect, useMemo, useRef, useState,
  type DragEvent, type PointerEvent, type RefObject,
} from 'react';
import { Check, Eye, ImagePlus, Layers, Redo2, Undo2, X } from 'lucide-react';

import type { GroupPhotoInput, GroupPhotoPick, PreviewSeamOutline } from '@/lib/combineGroup/combineGroupProtocol';
import {
  CombineGroupWorkerClient, type AlignedGroupResult, type CombineProgress,
} from '@/lib/combineGroup/combineGroupWorkerClient';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog, Slider } from '@/ui/primitives';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import { openCombinedGroupDocument, rgbaToDataUrl } from './combineGroupDocument';
import { COMBINE_GROUP_COPY as COPY } from './combineGroupPhotosCopy';
import { useDialogVisit } from './useDialogVisit';

const PICK_WIDTH_CLASS = 'w-[min(680px,calc(100vw-32px))]';
const EDIT_WIDTH_CLASS = 'w-[min(1100px,calc(100vw-32px))]';
const PHOTO_ACCEPT = 'image/*,.avif,.heic,.heif,.hif,.tif,.tiff';
const MAX_SHOTS = 5;
const MIN_SHOTS = 2;
const EMPTY_EDIT: EditSnapshot = { baseIndex: 0, picks: [] };

interface ChosenPhoto {
  readonly id: string;
  readonly name: string;
  readonly url: string | null;
  readonly file?: File;
  readonly tabId?: string;
}

interface EditSnapshot {
  readonly baseIndex: number;
  readonly picks: readonly GroupPhotoPick[];
  /** When set, continuous Area size slider ticks on this pick update this undo step in place. */
  readonly resizePickId?: string;
}

interface ActiveSpot {
  readonly pickId: string | null;
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
}

interface SpotThumbItem {
  readonly shotIndex: number;
  readonly name: string;
  readonly covered: boolean;
  readonly url: string;
}

interface ShotDisplay {
  readonly index: number;
  readonly id: string;
  readonly name: string;
  readonly sameScene: boolean;
  readonly thumbUrl: string;
}

type Phase =
  | { readonly kind: 'pick'; readonly notice: string | null }
  | { readonly kind: 'aligning'; readonly progress: CombineProgress }
  | {
    readonly kind: 'edit';
    readonly refWidth: number;
    readonly refHeight: number;
    readonly previewWidth: number;
    readonly previewHeight: number;
    readonly bestBaseIndex: number;
    readonly shots: readonly ShotDisplay[];
    readonly leftOutNames: readonly string[];
  }
  | { readonly kind: 'building'; readonly progress: CombineProgress };

function readOpenTabPhotos(): readonly ChosenPhoto[] {
  const tabs = useDocumentTabsStore.getState().tabs.filter(({ session }) => session?.document);
  return tabs.map(({ displayTitle, id, preview, title }) => ({
    id: `tab:${id}`,
    name: displayTitle ?? title,
    tabId: id,
    url: preview ?? null,
  }));
}

function shortName(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function drawRgbaToCanvas(canvas: HTMLCanvasElement, rgba: Uint8Array, width: number, height: number): void {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
  if (!ctx) return;
  const copy = new Uint8ClampedArray(width * height * 4);
  copy.set(rgba.subarray(0, copy.length));
  ctx.putImageData(new ImageData(copy, width, height), 0, 0);
}

/** Progress panel shared by Aligning and Building stages, with a calm bar and step text. */
function WorkProgress({ progress }: { readonly progress: CombineProgress }) {
  const pct = Math.max(4, Math.min(100, Math.round(progress.fraction * 100)));
  return (
    <div className="flex min-h-[260px] flex-col items-center justify-center gap-4 px-6 py-8">
      <div className="w-full max-w-sm space-y-2.5">
        <div className="flex items-baseline justify-between gap-3 text-[13px]">
          <span className="text-primary">{progress.step}</span>
          <span className="numeric text-secondary">{pct}%</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-control-fill" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div
            className="h-full rounded-full bg-accent transition-[width] duration-[var(--mo-swap)] ease-pro"
            style={{ width: `${pct.toString()}%` }}
          />
        </div>
      </div>
    </div>
  );
}

/** Pick 2 to 5 shots from disk or open tabs. */
function PickStage({
  chooseRef,
  notice,
  onAddFiles,
  onRemove,
  onThumbError,
  onToggleOpen,
  openPhotos,
  photos,
}: {
  readonly chooseRef: RefObject<HTMLButtonElement>;
  readonly notice: string | null;
  readonly onAddFiles: (files: readonly File[]) => void;
  readonly onRemove: (id: string) => void;
  readonly onThumbError: (id: string) => void;
  readonly onToggleOpen: (photo: ChosenPhoto) => void;
  readonly openPhotos: readonly ChosenPhoto[];
  readonly photos: readonly ChosenPhoto[];
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const openPicker = () => fileInput.current?.click();
  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    onAddFiles(Array.from(event.dataTransfer.files));
  };

  return (
    <div className="space-y-4">
      <p className="text-[13px] leading-5 text-secondary">{COPY.pickIntro}</p>

      {notice ? (
        <div className="rounded-floating bg-danger-surface px-3.5 py-2.5 text-[12px] leading-4 text-primary" role="alert">
          {notice}
        </div>
      ) : null}

      <div
        className={
          'rounded-floating bg-control-fill p-4 transition-colors duration-[var(--mo-hover)] ease-pro '
          + (dragging ? 'outline outline-2 outline-offset-1 outline-[var(--ask)]' : 'shadow-[inset_0_0_0_1px_var(--control-hairline)]')
        }
        onDragLeave={() => setDragging(false)}
        onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
        onDrop={handleDrop}
      >
        {photos.length === 0 ? (
          <div className="flex min-h-[180px] flex-col items-center justify-center gap-3 text-center">
            <div className="grid h-10 w-10 place-items-center rounded-full bg-control-fill text-secondary">
              <ImagePlus aria-hidden size={20} />
            </div>
            <div className="text-[13px] text-secondary">{COPY.dropPrompt}</div>
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={openPicker} ref={chooseRef} type="button">
              {COPY.choosePhotos}
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-5 gap-2.5">
              {photos.map((photo) => (
                <div className="group relative flex flex-col gap-1.5" key={photo.id}>
                  <div className="relative aspect-square w-full overflow-hidden rounded bg-elevated shadow-[0_0_0_1px_var(--control-hairline)]">
                    {photo.url ? (
                      <img alt="" className="block h-full w-full object-cover" draggable={false} onError={() => onThumbError(photo.id)} src={photo.url} />
                    ) : (
                      <span className="grid h-full w-full place-items-center px-2 text-center text-[11px] text-secondary">
                        {shortName(photo.name)}
                      </span>
                    )}
                    <button
                      aria-label={COPY.removePhoto(photo.name)}
                      className="focus-ring absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-elevated text-primary opacity-90 shadow-floating transition-opacity duration-[var(--mo-hover)] ease-pro hover:opacity-100"
                      onClick={() => onRemove(photo.id)}
                      type="button"
                    >
                      <X aria-hidden size={12} />
                    </button>
                  </div>
                  <span className="truncate text-[11px] text-secondary" title={photo.name}>{shortName(photo.name)}</span>
                </div>
              ))}
              {photos.length < MAX_SHOTS ? (
                <button
                  aria-label={COPY.addMore}
                  className="focus-ring flex aspect-square w-full flex-col items-center justify-center gap-1 rounded bg-control-fill text-secondary transition-colors duration-[var(--mo-hover)] ease-pro hover:bg-control-fill-hover hover:text-primary"
                  onClick={openPicker}
                  ref={chooseRef}
                  type="button"
                >
                  <ImagePlus aria-hidden size={18} />
                  <span className="text-[11px]">{COPY.addMore}</span>
                </button>
              ) : null}
            </div>
            {photos.length < MIN_SHOTS ? (
              <div className="text-[12px] text-secondary">{COPY.needMore}</div>
            ) : null}
          </div>
        )}
        <input
          accept={PHOTO_ACCEPT}
          aria-label={COPY.choosePhotos}
          className="hidden"
          data-combine-group-input=""
          multiple
          onChange={(event) => { onAddFiles(Array.from(event.target.files ?? [])); event.target.value = ''; }}
          ref={fileInput}
          tabIndex={-1}
          type="file"
        />
      </div>

      {openPhotos.length > 0 ? (
        <div className="space-y-1.5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.openPhotos}</div>
          <div className="flex flex-wrap gap-2" role="group" aria-label={COPY.openPhotos}>
            {openPhotos.map((photo) => {
              const selected = photos.some((p) => p.id === photo.id);
              return (
                <button
                  aria-label={photo.name}
                  aria-pressed={selected}
                  className={
                    'focus-ring relative h-11 w-11 overflow-hidden rounded bg-control-fill transition-opacity duration-[var(--mo-hover)] ease-pro '
                    + (selected ? 'shadow-[0_0_0_1.5px_var(--accent)]' : 'opacity-70 hover:opacity-100')
                  }
                  key={photo.id}
                  onClick={() => onToggleOpen(photo)}
                  title={photo.name}
                  type="button"
                >
                  {photo.url ? <img alt="" className="block h-full w-full object-cover" draggable={false} src={photo.url} /> : null}
                  {selected ? (
                    <span aria-hidden="true" className="absolute bottom-0.5 right-0.5 grid h-3.5 w-3.5 place-items-center rounded-full bg-elevated text-primary">
                      <Check size={10} strokeWidth={3} />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Main Combine Group Photos body, re-keyed per dialog visit. */
function CombineGroupBody({
  chooseRef,
  onActiveSpotChange,
  onCancel,
  onDone,
  onPhaseChange,
  onSubtitle,
  open,
  openPhotos,
  registerFooter,
}: {
  readonly chooseRef: RefObject<HTMLButtonElement>;
  readonly onActiveSpotChange: (active: boolean) => void;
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
  const [photos, setPhotos] = useState<readonly ChosenPhoto[]>([]);
  const [history, setHistory] = useState<readonly EditSnapshot[]>([{ baseIndex: 0, picks: [] }]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const [activeSpot, setActiveSpot] = useState<ActiveSpot | null>(null);
  const [spotThumbs, setSpotThumbs] = useState<readonly SpotThumbItem[]>([]);
  const [outlines, setOutlines] = useState<readonly PreviewSeamOutline[]>([]);
  const [pickThumbs, setPickThumbs] = useState<Readonly<Record<string, string>>>({});
  const [zoomMode, setZoomMode] = useState<'fit' | 'actual'>('fit');
  const [showingOriginal, setShowingOriginal] = useState(false);
  const [showingGuides, setShowingGuides] = useState(true);

  const clientRef = useRef<CombineGroupWorkerClient | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const blobUrlsRef = useRef<Set<string>>(new Set());
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const previewRgbaRef = useRef<{ readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null>(null);
  const originalRgbaRef = useRef<{ readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null>(null);
  const showingOriginalRef = useRef(false);
  showingOriginalRef.current = showingOriginal;
  const dragPanRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number; moved: boolean } | null>(null);
  const pickSeqRef = useRef(1);
  const renderInFlightRef = useRef(false);
  const pendingRenderRef = useRef<EditSnapshot | null>(null);
  const sampleInFlightRef = useRef(false);
  const pendingSampleRef = useRef<ActiveSpot | null>(null);
  const renderedBaseIndexRef = useRef<number | null>(null);

  const currentEdit = history[historyIdx] ?? EMPTY_EDIT;
  const canUndo = historyIdx > 0;
  const canRedo = historyIdx + 1 < history.length;

  useEffect(() => {
    const urls = blobUrlsRef.current;
    return () => {
      abortRef.current?.abort();
      clientRef.current?.dispose();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, []);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      abortRef.current = null;
      clientRef.current?.dispose();
      clientRef.current = null;
    }
  }, [open]);

  useEffect(() => {
    const wide = phase.kind === 'edit' || phase.kind === 'building';
    const busy = phase.kind === 'aligning' || phase.kind === 'building';
    onPhaseChange(wide, busy);
    if (phase.kind === 'pick') onSubtitle(COPY.subtitlePick(photos.length));
    else if (phase.kind === 'aligning') onSubtitle(COPY.aligning);
    else if (phase.kind === 'building') onSubtitle(COPY.creatingPhoto);
    else onSubtitle(COPY.subtitleEdit(phase.shots.filter((s) => s.sameScene).length, currentEdit.picks.length));
  }, [currentEdit.picks.length, onPhaseChange, onSubtitle, phase, photos.length]);

  useEffect(() => {
    onActiveSpotChange(phase.kind === 'edit' && activeSpot !== null);
  }, [activeSpot, onActiveSpotChange, phase.kind]);

  const pushSnapshot = useCallback((next: EditSnapshot) => {
    setHistory((prev) => [...prev.slice(0, historyIdx + 1), next]);
    setHistoryIdx((idx) => idx + 1);
  }, [historyIdx]);

  const syncSpotAfterJump = useCallback((target: EditSnapshot | undefined) => {
    setActiveSpot((cur) => {
      if (!cur?.pickId || !target) return null;
      const kept = target.picks.find((p) => p.id === cur.pickId);
      return kept ? { pickId: kept.id, cx: kept.cx, cy: kept.cy, radius: kept.radius } : null;
    });
    setSpotThumbs([]);
  }, []);

  const undo = useCallback(() => {
    if (!canUndo) return;
    const nextIdx = historyIdx - 1;
    setHistoryIdx(nextIdx);
    syncSpotAfterJump(history[nextIdx]);
  }, [canUndo, history, historyIdx, syncSpotAfterJump]);

  const redo = useCallback(() => {
    if (!canRedo) return;
    const nextIdx = historyIdx + 1;
    setHistoryIdx(nextIdx);
    syncSpotAfterJump(history[nextIdx]);
  }, [canRedo, history, historyIdx, syncSpotAfterJump]);

  // Support Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z, and Escape (dismiss spot chooser before closing the dialog).
  useEffect(() => {
    if (phase.kind !== 'edit') return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && activeSpot) {
        event.preventDefault();
        event.stopPropagation();
        setActiveSpot(null);
        setSpotThumbs([]);
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      if (!mod) return;
      if (event.key.toLowerCase() === 'z' && !event.shiftKey) {
        if (canUndo) { event.preventDefault(); undo(); }
      } else if ((event.key.toLowerCase() === 'z' && event.shiftKey) || event.key.toLowerCase() === 'y') {
        if (canRedo) { event.preventDefault(); redo(); }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeSpot, canRedo, canUndo, phase.kind, redo, undo]);

  const addFiles = useCallback((files: readonly File[]) => {
    const valid = files.filter((file) => file.type.startsWith('image/') || /\.(?:avif|heic|heif|hif|tiff?|jpe?g|png|webp)$/iu.test(file.name));
    if (valid.length === 0) return;
    let clipped = false;
    setPhotos((prev) => {
      const room = Math.max(0, MAX_SHOTS - prev.length);
      if (valid.length > room) clipped = true;
      const take = valid.slice(0, room).map((file): ChosenPhoto => {
        const url = URL.createObjectURL(file);
        blobUrlsRef.current.add(url);
        return { id: url, name: file.name, url, file };
      });
      return [...prev, ...take];
    });
    if (clipped) setPhase({ kind: 'pick', notice: COPY.maxFive });
    else setPhase((cur) => (cur.kind === 'pick' && cur.notice ? { kind: 'pick', notice: null } : cur));
  }, []);

  const removePhoto = useCallback((id: string) => {
    setPhotos((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const clearBrokenThumb = useCallback((id: string) => {
    setPhotos((prev) => prev.map((p) => (p.id === id ? { ...p, url: null } : p)));
  }, []);

  const toggleOpenPhoto = useCallback((photo: ChosenPhoto) => {
    setPhotos((prev) => {
      if (prev.some((p) => p.id === photo.id)) return prev.filter((p) => p.id !== photo.id);
      if (prev.length >= MAX_SHOTS) return prev;
      return [...prev, photo];
    });
  }, []);

  const cancelWork = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    clientRef.current?.dispose();
    clientRef.current = null;
    onCancel();
  }, [onCancel]);

  const startAlign = useCallback(async () => {
    if (photos.length < MIN_SHOTS) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase({ kind: 'aligning', progress: { fraction: 0.04, step: COPY.aligning } });

    try {
      const inputs: GroupPhotoInput[] = [];
      for (const p of photos) {
        if (controller.signal.aborted) return;
        if (p.file) {
          inputs.push({ id: p.id, name: p.name, file: p.file });
        } else if (p.tabId && actions?.photoLayouts) {
          // Read open tabs one at a time so a skipped tab can never pair another tab's pixels with the wrong name.
          const read = await actions.photoLayouts.readPhotos([p.tabId]);
          const file = read.files[0];
          if (file) inputs.push({ id: p.id, name: p.name, file });
        }
      }
      if (controller.signal.aborted) return;
      if (inputs.length < MIN_SHOTS) {
        setPhase({ kind: 'pick', notice: COPY.needMore });
        return;
      }

      clientRef.current?.dispose();
      const client = new CombineGroupWorkerClient();
      clientRef.current = client;

      const result: AlignedGroupResult = await client.align(inputs, controller.signal, (progress) => {
        if (!controller.signal.aborted) setPhase({ kind: 'aligning', progress });
      });
      if (controller.signal.aborted) return;

      if (result.matchedCount < 2) {
        client.dispose();
        clientRef.current = null;
        setPhase({ kind: 'pick', notice: COPY.notSameSceneAll });
        return;
      }

      const shots: ShotDisplay[] = result.shots.map((shot) => ({
        index: shot.index,
        id: shot.id,
        name: shot.name,
        sameScene: shot.sameScene,
        thumbUrl: rgbaToDataUrl(shot.thumbRgba, shot.thumbWidth, shot.thumbHeight),
      }));
      const leftOutNames = shots.filter((s) => !s.sameScene).map((s) => shortName(s.name));

      const baseFrame = { width: result.previewWidth, height: result.previewHeight, rgba: result.previewRgba };
      originalRgbaRef.current = baseFrame;
      previewRgbaRef.current = baseFrame;
      renderedBaseIndexRef.current = result.bestBaseIndex;
      const initialEdit: EditSnapshot = { baseIndex: result.bestBaseIndex, picks: [] };
      // Skip redundant worker re-render right after align already delivered the initial base preview.
      lastRenderedRef.current = initialEdit;
      renderInFlightRef.current = false;
      pendingRenderRef.current = null;
      sampleInFlightRef.current = false;
      pendingSampleRef.current = null;
      setHistory([initialEdit]);
      setHistoryIdx(0);
      setActiveSpot(null);
      setSpotThumbs([]);
      setOutlines([]);
      setPickThumbs({});
      setZoomMode('fit');
      setShowingOriginal(false);
      setPhase({
        kind: 'edit',
        refWidth: result.refWidth,
        refHeight: result.refHeight,
        previewWidth: result.previewWidth,
        previewHeight: result.previewHeight,
        bestBaseIndex: result.bestBaseIndex,
        shots,
        leftOutNames,
      });
    } catch (error) {
      if (isAbortError(error)) return;
      clientRef.current?.dispose();
      clientRef.current = null;
      setPhase({
        kind: 'pick',
        notice: error instanceof Error ? error.message : 'Could not line up these photos.',
      });
    }
  }, [actions, photos]);

  // Paint the live or original preview onto the canvas whenever phase or toggle changes.
  const paintCurrentCanvas = useCallback((showOrig: boolean) => {
    const canvas = previewCanvasRef.current;
    const frame = showOrig ? originalRgbaRef.current : previewRgbaRef.current;
    if (canvas && frame) drawRgbaToCanvas(canvas, frame.rgba, frame.width, frame.height);
  }, []);

  useEffect(() => {
    if (phase.kind === 'edit') paintCurrentCanvas(showingOriginal);
  }, [paintCurrentCanvas, phase.kind, showingOriginal]);

  // Coalesce preview renders (latest-wins, 1 in flight) so dragging Area size never floods the worker queue.
  const lastRenderedRef = useRef<EditSnapshot | null>(null);
  const drainRenderQueue = useCallback(() => {
    if (renderInFlightRef.current) return;
    const next = pendingRenderRef.current;
    const client = clientRef.current;
    if (!next || !client) return;
    pendingRenderRef.current = null;
    renderInFlightRef.current = true;
    const needBaseRefresh = renderedBaseIndexRef.current !== next.baseIndex && next.picks.length > 0;
    const work = async () => {
      try {
        const rendered = await client.renderPreview(next.baseIndex, next.picks);
        if (clientRef.current !== client) return;
        previewRgbaRef.current = { width: rendered.width, height: rendered.height, rgba: rendered.rgba };
        if (next.picks.length === 0) {
          originalRgbaRef.current = { width: rendered.width, height: rendered.height, rgba: rendered.rgba };
          renderedBaseIndexRef.current = next.baseIndex;
        }
        setOutlines(rendered.outlines);
        paintCurrentCanvas(showingOriginalRef.current);
        if (needBaseRefresh && !pendingRenderRef.current) {
          const baseOnly = await client.renderPreview(next.baseIndex, []);
          if (clientRef.current === client) {
            originalRgbaRef.current = { width: baseOnly.width, height: baseOnly.height, rgba: baseOnly.rgba };
            renderedBaseIndexRef.current = next.baseIndex;
            if (showingOriginalRef.current) paintCurrentCanvas(true);
          }
        }
      } catch {
        // Cancelled or stale worker session; nothing to surface.
      } finally {
        renderInFlightRef.current = false;
        if (pendingRenderRef.current) drainRenderQueue();
      }
    };
    void work();
  }, [paintCurrentCanvas]);

  useEffect(() => {
    if (phase.kind !== 'edit') return;
    if (lastRenderedRef.current === currentEdit) return;
    lastRenderedRef.current = currentEdit;
    pendingRenderRef.current = currentEdit;
    drainRenderQueue();
  }, [currentEdit, drainRenderQueue, phase.kind]);

  // Coalesce spot thumbnail sampling (latest-wins, 1 in flight) while sliding Area size.
  const drainSampleQueue = useCallback(() => {
    if (sampleInFlightRef.current) return;
    const spot = pendingSampleRef.current;
    const client = clientRef.current;
    if (!spot || !client) return;
    pendingSampleRef.current = null;
    sampleInFlightRef.current = true;
    void client.sampleSpot(spot.cx, spot.cy, spot.radius).then((samples) => {
      if (clientRef.current !== client) return;
      setSpotThumbs(samples.map((s) => ({
        shotIndex: s.shotIndex,
        name: s.name,
        covered: s.covered,
        url: rgbaToDataUrl(s.rgba, s.width, s.height),
      })));
    }, () => undefined).finally(() => {
      sampleInFlightRef.current = false;
      if (pendingSampleRef.current) drainSampleQueue();
    });
  }, []);

  useEffect(() => {
    if (phase.kind !== 'edit' || !activeSpot) {
      pendingSampleRef.current = null;
      return;
    }
    pendingSampleRef.current = activeSpot;
    drainSampleQueue();
  }, [activeSpot, drainSampleQueue, phase.kind]);

  /** Scrolls the 100% stage so the given reference-pixel point lands in the center of the view. */
  const centerStageOn = useCallback((refX: number, refY: number, refW: number, refH: number, prevW: number, prevH: number) => {
    requestAnimationFrame(() => {
      const stage = stageRef.current;
      if (!stage) return;
      const px = (refX / refW) * prevW;
      const py = (refY / refH) * prevH;
      stage.scrollLeft = Math.max(0, Math.round(px - stage.clientWidth * 0.5));
      stage.scrollTop = Math.max(0, Math.round(py - stage.clientHeight * 0.5));
    });
  }, []);

  const handlePhotoClick = useCallback((clientX: number, clientY: number) => {
    if (phase.kind !== 'edit') return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const box = canvas.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return;
    const nx = Math.max(0, Math.min(1, (clientX - box.left) / box.width));
    const ny = Math.max(0, Math.min(1, (clientY - box.top) / box.height));
    const cx = nx * phase.refWidth;
    const cy = ny * phase.refHeight;

    // Clicking near an existing pick re-opens that pick for adjustment or switching.
    const existing = currentEdit.picks.find((p) => Math.hypot(p.cx - cx, p.cy - cy) <= Math.max(p.radius * 0.65, Math.min(phase.refWidth, phase.refHeight) * 0.04));
    if (existing) {
      setActiveSpot({ pickId: existing.id, cx: existing.cx, cy: existing.cy, radius: existing.radius });
      return;
    }

    const defaultRadius = Math.round(Math.min(phase.refWidth, phase.refHeight) * 0.1);
    setActiveSpot({ pickId: null, cx, cy, radius: defaultRadius });
  }, [currentEdit.picks, phase]);

  const chooseShotForActiveSpot = useCallback((shotIndex: number, thumbUrl: string) => {
    if (!activeSpot) return;
    if (shotIndex === currentEdit.baseIndex) {
      // Choosing the base shot takes that spot back.
      if (activeSpot.pickId) {
        const nextPicks = currentEdit.picks.filter((p) => p.id !== activeSpot.pickId);
        pushSnapshot({ baseIndex: currentEdit.baseIndex, picks: nextPicks });
        setActiveSpot({ ...activeSpot, pickId: null });
      }
      return;
    }
    if (activeSpot.pickId) {
      const nextPicks = currentEdit.picks.map((p) => (
        p.id === activeSpot.pickId ? { ...p, shotIndex } : p
      ));
      pushSnapshot({ baseIndex: currentEdit.baseIndex, picks: nextPicks });
      setPickThumbs((prev) => ({ ...prev, [activeSpot.pickId!]: thumbUrl }));
    } else {
      const id = `pick-${(pickSeqRef.current++).toString()}`;
      const newPick: GroupPhotoPick = {
        id,
        shotIndex,
        cx: activeSpot.cx,
        cy: activeSpot.cy,
        radius: activeSpot.radius,
      };
      pushSnapshot({ baseIndex: currentEdit.baseIndex, picks: [...currentEdit.picks, newPick] });
      setActiveSpot({ ...activeSpot, pickId: id });
      setPickThumbs((prev) => ({ ...prev, [id]: thumbUrl }));
    }
  }, [activeSpot, currentEdit, pushSnapshot]);

  const resizeActiveSpot = useCallback((nextRadius: number) => {
    if (!activeSpot) return;
    setActiveSpot({ ...activeSpot, radius: nextRadius });
    if (activeSpot.pickId) {
      const nextPicks = currentEdit.picks.map((p) => (
        p.id === activeSpot.pickId ? { ...p, radius: nextRadius } : p
      ));
      const resized: EditSnapshot = { baseIndex: currentEdit.baseIndex, picks: nextPicks, resizePickId: activeSpot.pickId };
      // First resize tick pushes a dedicated Undo step; subsequent drag ticks on the same pick coalesce into it.
      if (currentEdit.resizePickId === activeSpot.pickId) {
        setHistory((prev) => {
          const copy = prev.slice(0, historyIdx + 1);
          copy[historyIdx] = resized;
          return copy;
        });
      } else {
        pushSnapshot(resized);
      }
    }
  }, [activeSpot, currentEdit, historyIdx, pushSnapshot]);

  const removePick = useCallback((pickId: string) => {
    const nextPicks = currentEdit.picks.filter((p) => p.id !== pickId);
    pushSnapshot({ baseIndex: currentEdit.baseIndex, picks: nextPicks });
    if (activeSpot?.pickId === pickId) setActiveSpot(null);
  }, [activeSpot?.pickId, currentEdit, pushSnapshot]);

  const switchBaseShot = useCallback((baseIndex: number) => {
    if (baseIndex === currentEdit.baseIndex) return;
    // Remove any pick that now matches the new base shot.
    const nextPicks = currentEdit.picks.filter((p) => p.shotIndex !== baseIndex);
    pushSnapshot({ baseIndex, picks: nextPicks });
    setActiveSpot(null);
    setSpotThumbs([]);
  }, [currentEdit, pushSnapshot]);

  const buildAndOpenDocument = useCallback(async () => {
    if (phase.kind !== 'edit' || !actions) return;
    const client = clientRef.current;
    if (!client) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase({ kind: 'building', progress: { fraction: 0.04, step: COPY.creatingPhoto } });

    try {
      const built = await client.buildFullRes(currentEdit.baseIndex, currentEdit.picks, controller.signal, (p) => {
        if (!controller.signal.aborted) {
          setPhase({ kind: 'building', progress: { fraction: p.fraction * 0.65, step: p.step } });
        }
      });
      if (controller.signal.aborted) return;

      await openCombinedGroupDocument(built, actions, controller.signal, (fraction, step) => {
        if (!controller.signal.aborted) {
          setPhase({ kind: 'building', progress: { fraction: 0.65 + fraction * 0.35, step } });
        }
      });
      if (controller.signal.aborted) return;
      client.dispose();
      clientRef.current = null;
      onDone();
    } catch (error) {
      if (isAbortError(error)) return;
      actions.showToast?.(error instanceof Error ? error.message : COPY.installFailed, 'error');
      setPhase({ kind: 'pick', notice: error instanceof Error ? error.message : COPY.installFailed });
    }
  }, [actions, currentEdit.baseIndex, currentEdit.picks, onDone, phase.kind]);

  // Register contextual footer actions for the current phase.
  useEffect(() => {
    if (phase.kind === 'pick') {
      registerFooter(
        <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={cancelWork} type="button">{COPY.cancel}</button>
          <button
            className={DIALOG_SUBMIT_BUTTON_CLASS}
            disabled={photos.length < MIN_SHOTS}
            onClick={() => void startAlign()}
            type="button"
          >
            {COPY.alignAction}
          </button>
        </>,
      );
    } else if (phase.kind === 'aligning' || phase.kind === 'building') {
      registerFooter(
        <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={cancelWork} type="button">{COPY.cancel}</button>,
      );
    } else {
      registerFooter(
        <div className="flex w-full items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <button
              className={DIALOG_CANCEL_BUTTON_CLASS}
              onClick={() => {
                clientRef.current?.dispose();
                clientRef.current = null;
                setPhase({ kind: 'pick', notice: null });
              }}
              type="button"
            >
              {COPY.changePhotos}
            </button>
            <button
              aria-label={COPY.undo}
              className={DIALOG_CANCEL_BUTTON_CLASS + ' gap-1'}
              disabled={!canUndo}
              onClick={undo}
              title={COPY.undo}
              type="button"
            >
              <Undo2 aria-hidden size={14} />
              <span>{COPY.undo}</span>
            </button>
            <button
              aria-label={COPY.redo}
              className={DIALOG_CANCEL_BUTTON_CLASS + ' gap-1'}
              disabled={!canRedo}
              onClick={redo}
              title={COPY.redo}
              type="button"
            >
              <Redo2 aria-hidden size={14} />
              <span>{COPY.redo}</span>
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={cancelWork} type="button">{COPY.cancel}</button>
            <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => void buildAndOpenDocument()} type="button">
              {COPY.createPhoto}
            </button>
          </div>
        </div>,
      );
    }
  }, [buildAndOpenDocument, canRedo, canUndo, cancelWork, phase.kind, photos.length, redo, registerFooter, startAlign, undo]);

  if (phase.kind === 'pick') {
    return (
      <PickStage
        chooseRef={chooseRef}
        notice={phase.notice}
        onAddFiles={addFiles}
        onRemove={removePhoto}
        onThumbError={clearBrokenThumb}
        onToggleOpen={toggleOpenPhoto}
        openPhotos={openPhotos}
        photos={photos}
      />
    );
  }

  if (phase.kind === 'aligning' || phase.kind === 'building') {
    return <WorkProgress progress={phase.progress} />;
  }

  const matchedShots = phase.shots.filter((s) => s.sameScene);
  const minDim = Math.min(phase.refWidth, phase.refHeight);
  const minRadius = Math.max(24, Math.round(minDim * 0.035));
  const maxRadius = Math.max(minRadius + 20, Math.round(minDim * 0.32));
  const activePick = activeSpot?.pickId ? currentEdit.picks.find((p) => p.id === activeSpot.pickId) ?? null : null;
  const activeShotIndex = activePick ? activePick.shotIndex : currentEdit.baseIndex;
  const activeOutline = activeSpot?.pickId ? outlines.find((o) => o.pickId === activeSpot.pickId) ?? null : null;

  // Position floating spot popover to the side of the clicked spot so it never hides the face being judged.
  const spotNx = activeSpot ? activeSpot.cx / phase.refWidth : 0.5;
  const spotNy = activeSpot ? activeSpot.cy / phase.refHeight : 0.5;
  const placeLeft = spotNx > 0.58;
  const placeAbove = spotNy > 0.68;

  const onCanvasPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const stage = stageRef.current;
    if (zoomMode === 'actual' && stage) {
      dragPanRef.current = {
        x: event.clientX,
        y: event.clientY,
        scrollLeft: stage.scrollLeft,
        scrollTop: stage.scrollTop,
        moved: false,
      };
    } else {
      dragPanRef.current = null;
    }
  };

  const onCanvasPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragPanRef.current;
    const stage = stageRef.current;
    if (!drag || !stage || zoomMode !== 'actual') return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) > 5) drag.moved = true;
    if (drag.moved) {
      stage.scrollLeft = drag.scrollLeft - dx;
      stage.scrollTop = drag.scrollTop - dy;
    }
  };

  const onCanvasPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const moved = dragPanRef.current?.moved === true;
    dragPanRef.current = null;
    if (!moved) handlePhotoClick(event.clientX, event.clientY);
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_272px] gap-4">
      {/* Left: main interactive photo stage */}
      <div className="flex min-w-0 flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[12px] text-secondary">{zoomMode === 'actual' ? COPY.panHint : COPY.clickHint}</span>
          <div className="flex shrink-0 items-center gap-1.5">
            <div className="inline-flex rounded bg-control-fill p-0.5" role="group" aria-label={COPY.zoomGroup}>
              <button
                aria-pressed={zoomMode === 'fit'}
                className={
                  'focus-ring rounded px-2 py-0.5 text-[11px] font-medium transition-colors duration-[var(--mo-hover)] ease-pro '
                  + (zoomMode === 'fit' ? 'bg-elevated text-primary' : 'text-secondary hover:text-primary')
                }
                onClick={() => setZoomMode('fit')}
                type="button"
              >
                {COPY.fit}
              </button>
              <button
                aria-pressed={zoomMode === 'actual'}
                className={
                  'focus-ring rounded px-2 py-0.5 text-[11px] font-medium transition-colors duration-[var(--mo-hover)] ease-pro '
                  + (zoomMode === 'actual' ? 'bg-elevated text-primary' : 'text-secondary hover:text-primary')
                }
                onClick={() => {
                  setZoomMode('actual');
                  const tx = activeSpot ? activeSpot.cx : phase.refWidth * 0.5;
                  const ty = activeSpot ? activeSpot.cy : phase.refHeight * 0.5;
                  centerStageOn(tx, ty, phase.refWidth, phase.refHeight, phase.previewWidth, phase.previewHeight);
                }}
                type="button"
              >
                {COPY.actualSize}
              </button>
            </div>
            <button
              aria-pressed={showingGuides}
              className={
                'focus-ring inline-flex h-6 items-center rounded px-2 text-[11px] font-medium transition-colors duration-[var(--mo-hover)] ease-pro disabled:opacity-45 '
                + (showingGuides ? 'bg-control-fill text-primary hover:bg-control-fill-hover' : 'bg-control-fill text-secondary hover:bg-control-fill-hover hover:text-primary')
              }
              disabled={!activeSpot && currentEdit.picks.length === 0}
              onClick={() => setShowingGuides((v) => !v)}
              type="button"
            >
              {showingGuides ? COPY.hideOutline : COPY.showOutline}
            </button>
            <button
              aria-pressed={showingOriginal}
              className={
                'focus-ring inline-flex h-6 items-center gap-1.5 rounded px-2 text-[11px] font-medium transition-colors duration-[var(--mo-hover)] ease-pro disabled:opacity-45 '
                + (showingOriginal ? 'bg-action text-on-action' : 'bg-control-fill text-secondary hover:bg-control-fill-hover hover:text-primary')
              }
              disabled={currentEdit.picks.length === 0}
              onBlur={() => setShowingOriginal(false)}
              onPointerDown={() => setShowingOriginal(true)}
              onPointerLeave={() => setShowingOriginal(false)}
              onPointerUp={() => setShowingOriginal(false)}
              type="button"
            >
              <Eye aria-hidden size={12} />
              <span>{COPY.original}</span>
            </button>
          </div>
        </div>

        <div
          className={
            'relative h-[clamp(340px,calc(100vh-240px),520px)] w-full rounded-floating bg-canvas '
            + (zoomMode === 'actual' ? 'overflow-auto' : 'grid place-items-center overflow-hidden p-3')
          }
          ref={stageRef}
        >
          <div
            className={'relative inline-block select-none ' + (zoomMode === 'actual' ? 'cursor-crosshair' : 'max-h-full max-w-full cursor-crosshair')}
            onPointerDown={onCanvasPointerDown}
            onPointerMove={onCanvasPointerMove}
            onPointerUp={onCanvasPointerUp}
          >
            <canvas
              aria-label={COPY.title}
              className={
                'block rounded-[2px] shadow-[0_0_0_1px_var(--control-hairline)] '
                + (zoomMode === 'actual' ? '' : 'max-h-[clamp(316px,calc(100vh-264px),496px)] max-w-full object-contain')
              }
              data-combine-group-preview=""
              ref={previewCanvasRef}
              style={zoomMode === 'actual' ? { width: phase.previewWidth, height: phase.previewHeight } : { width: 'auto', height: 'auto' }}
            />

            {/* Quiet spot markers and active seam ring (coral accent only, no blue, no glow). */}
            {!showingOriginal && showingGuides ? (
              <svg
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 h-full w-full"
                preserveAspectRatio="none"
                viewBox="0 0 1000 1000"
              >
                {activeSpot ? (
                  activeOutline && activeOutline.points.length >= 3 ? (
                    <polygon
                      fill="none"
                      points={activeOutline.points.map((pt) => `${(pt.x * 1000).toFixed(1)},${(pt.y * 1000).toFixed(1)}`).join(' ')}
                      stroke="var(--ask)"
                      strokeDasharray="10 6"
                      strokeWidth="2.5"
                      vectorEffect="non-scaling-stroke"
                    />
                  ) : (
                    <ellipse
                      cx={(activeSpot.cx / phase.refWidth) * 1000}
                      cy={(activeSpot.cy / phase.refHeight) * 1000}
                      fill="none"
                      rx={(activeSpot.radius / phase.refWidth) * 1000}
                      ry={(activeSpot.radius / phase.refHeight) * 1000}
                      stroke="var(--ask)"
                      strokeDasharray="10 6"
                      strokeWidth="2.5"
                      vectorEffect="non-scaling-stroke"
                    />
                  )
                ) : null}
              </svg>
            ) : null}

            {/* Small numbered pins sit at the top edge of the spot so they never cover a person's face. */}
            {!showingOriginal && showingGuides ? currentEdit.picks.map((pick, idx) => {
              const isSelected = activeSpot?.pickId === pick.id;
              const pinY = Math.max(phase.refHeight * 0.03, pick.cy - pick.radius * 1.05);
              return (
                <button
                  aria-label={COPY.partNumber(idx + 1)}
                  className={
                    'focus-ring absolute -translate-x-1/2 -translate-y-1/2 grid h-5 w-5 place-items-center rounded-full text-[10px] font-semibold shadow-floating transition-transform duration-[var(--mo-hover)] ease-pro '
                    + (isSelected ? 'bg-[var(--ask)] text-white scale-110' : 'bg-elevated text-primary opacity-85 hover:opacity-100')
                  }
                  key={pick.id}
                  onClick={(event) => {
                    event.stopPropagation();
                    setActiveSpot({ pickId: pick.id, cx: pick.cx, cy: pick.cy, radius: pick.radius });
                  }}
                  onPointerDown={(event) => event.stopPropagation()}
                  onPointerUp={(event) => event.stopPropagation()}
                  style={{
                    left: `${((pick.cx / phase.refWidth) * 100).toFixed(2)}%`,
                    top: `${((pinY / phase.refHeight) * 100).toFixed(2)}%`,
                  }}
                  type="button"
                >
                  {idx + 1}
                </button>
              );
            }) : null}
          </div>

          {/* Floating spot choices popover beside the clicked spot (kept out of the way of the clicked face). */}
          {activeSpot && spotThumbs.length > 0 && !showingOriginal && zoomMode === 'fit' ? (
            <div
              className="absolute z-10 w-fit max-w-[calc(100%-24px)] rounded-floating bg-elevated p-2.5 shadow-floating [box-shadow:0_0_0_1px_var(--control-hairline),var(--shadow-floating)]"
              data-combine-spot-popover=""
              onPointerDown={(event) => event.stopPropagation()}
              style={{
                left: placeLeft ? '12px' : undefined,
                right: placeLeft ? undefined : '12px',
                top: placeAbove ? '12px' : undefined,
                bottom: placeAbove ? undefined : '12px',
              }}
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-secondary">{COPY.spotTitle}</span>
                <button
                  aria-label={COPY.closeSpot}
                  className="focus-ring grid h-5 w-5 place-items-center rounded text-secondary hover:bg-control-fill hover:text-primary"
                  onClick={() => { setActiveSpot(null); setSpotThumbs([]); }}
                  type="button"
                >
                  <X aria-hidden size={12} />
                </button>
              </div>
              <div className="flex gap-2 overflow-x-auto pb-0.5">
                {spotThumbs.map((thumb) => {
                  const chosen = thumb.shotIndex === activeShotIndex;
                  return (
                    <button
                      aria-label={shortName(thumb.name)}
                      aria-pressed={chosen}
                      className={
                        'focus-ring flex w-[68px] shrink-0 flex-col items-center gap-1 rounded p-1 transition-colors duration-[var(--mo-hover)] ease-pro '
                        + (chosen
                          ? 'bg-accent-surface shadow-[inset_0_0_0_1.5px_var(--ask)]'
                          : 'bg-control-fill hover:bg-control-fill-hover')
                        + (!thumb.covered ? ' opacity-45' : '')
                      }
                      data-spot-shot={thumb.shotIndex}
                      disabled={!thumb.covered}
                      key={thumb.shotIndex}
                      onClick={() => chooseShotForActiveSpot(thumb.shotIndex, thumb.url)}
                      type="button"
                    >
                      <img alt="" className="block h-[60px] w-[60px] rounded-[2px] object-cover" draggable={false} src={thumb.url} />
                      <span className="w-full truncate text-center text-[10px] text-primary">
                        {thumb.covered ? shortName(thumb.name) : COPY.outsideShot}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* Right: calm inspector panel for Base shot, active spot size, and Taken parts list */}
      <div className="flex min-w-0 flex-col gap-4">
        {phase.leftOutNames.length > 0 ? (
          <div className="rounded-floating bg-control-fill px-3 py-2 text-[12px] leading-4 text-secondary">
            {COPY.leftOut(phase.leftOutNames)}
          </div>
        ) : null}

        {/* Base photo selector */}
        <div className="space-y-2">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.basePhoto}</div>
          <div className="grid grid-cols-3 gap-1.5" role="group" aria-label={COPY.basePhoto}>
            {matchedShots.map((shot) => {
              const isBase = shot.index === currentEdit.baseIndex;
              return (
                <button
                  aria-label={shortName(shot.name)}
                  aria-pressed={isBase}
                  className={'flex flex-col items-center gap-1 rounded-floating p-1.5 ' + choiceCard(isBase)}
                  data-base-shot={shot.index}
                  key={shot.id}
                  onClick={() => switchBaseShot(shot.index)}
                  title={shot.name}
                  type="button"
                >
                  <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[2px] bg-canvas">
                    <img alt="" className="block h-full w-full object-cover" draggable={false} src={shot.thumbUrl} />
                    {shot.index === phase.bestBaseIndex ? (
                      <span className="absolute bottom-0.5 left-0.5 rounded bg-elevated px-1 text-[9px] font-medium text-primary">
                        {COPY.bestBadge}
                      </span>
                    ) : null}
                  </div>
                  <span className="w-full truncate text-center text-[10px] text-primary">{shortName(shot.name)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active spot controls */}
        {activeSpot ? (
          <div className="space-y-3 rounded-floating bg-control-fill p-3">
            <div className="flex items-center justify-between gap-2">
              <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.areaSize}</span>
              {activePick ? (
                <button
                  className="focus-ring text-[11px] text-secondary underline-offset-2 hover:text-primary hover:underline"
                  onClick={() => removePick(activePick.id)}
                  type="button"
                >
                  {COPY.takeBack}
                </button>
              ) : null}
            </div>
            <div className="flex items-center gap-2.5">
              <div className="min-w-0 flex-1">
                <Slider
                  defaultValue={Math.round(minDim * 0.1)}
                  label={COPY.areaSize}
                  max={maxRadius}
                  min={minRadius}
                  onChange={(val) => resizeActiveSpot(Math.round(val))}
                  step={Math.max(1, Math.round(minDim * 0.01))}
                  value={Math.max(minRadius, Math.min(maxRadius, activeSpot.radius))}
                  valueText={`${Math.round((activeSpot.radius / minDim) * 100).toString()}%`}
                />
              </div>
              <span className="numeric w-9 text-right text-[11px] text-secondary">
                {Math.round((activeSpot.radius / minDim) * 100)}%
              </span>
            </div>

            {zoomMode === 'actual' && spotThumbs.length > 0 ? (
              <div className="grid grid-cols-3 gap-1.5 pt-1">
                {spotThumbs.map((thumb) => {
                  const chosen = thumb.shotIndex === activeShotIndex;
                  return (
                    <button
                      aria-label={shortName(thumb.name)}
                      aria-pressed={chosen}
                      className={
                        'focus-ring flex flex-col items-center gap-1 rounded p-1 '
                        + (chosen ? 'bg-accent-surface shadow-[inset_0_0_0_1.5px_var(--ask)]' : 'bg-control-fill hover:bg-control-fill-hover')
                        + (!thumb.covered ? ' opacity-45' : '')
                      }
                      data-spot-shot={thumb.shotIndex}
                      disabled={!thumb.covered}
                      key={thumb.shotIndex}
                      onClick={() => chooseShotForActiveSpot(thumb.shotIndex, thumb.url)}
                      type="button"
                    >
                      <img alt="" className="block aspect-square w-full rounded-[2px] object-cover" draggable={false} src={thumb.url} />
                      <span className="w-full truncate text-center text-[10px] text-primary">
                        {thumb.covered ? shortName(thumb.name) : COPY.outsideShot}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Taken parts list */}
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.changesHeading}</div>
          {currentEdit.picks.length === 0 ? (
            <p className="text-[12px] leading-4 text-muted">{COPY.noPartsYet}</p>
          ) : (
            <div className="flex flex-col gap-1.5 overflow-y-auto pr-0.5">
              {currentEdit.picks.map((pick, idx) => {
                const shot = phase.shots[pick.shotIndex];
                const selected = activeSpot?.pickId === pick.id;
                const thumb = pickThumbs[pick.id];
                return (
                  <div
                    className={
                      'flex items-center gap-2 rounded-floating p-1.5 transition-colors duration-[var(--mo-hover)] ease-pro '
                      + (selected ? 'bg-accent-surface shadow-[inset_0_0_0_1.5px_var(--ask)]' : 'bg-control-fill hover:bg-control-fill-hover')
                    }
                    key={pick.id}
                  >
                    <button
                      className="focus-ring flex min-w-0 flex-1 items-center gap-2 text-left"
                      onClick={() => {
                        setActiveSpot({ pickId: pick.id, cx: pick.cx, cy: pick.cy, radius: pick.radius });
                        if (zoomMode === 'actual') {
                          centerStageOn(pick.cx, pick.cy, phase.refWidth, phase.refHeight, phase.previewWidth, phase.previewHeight);
                        }
                      }}
                      type="button"
                    >
                      {thumb ? (
                        <img alt="" className="h-8 w-8 shrink-0 rounded-[2px] object-cover" draggable={false} src={thumb} />
                      ) : (
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[2px] bg-canvas text-[11px] font-medium text-secondary">
                          {idx + 1}
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12px] text-primary">{shortName(shot?.name ?? 'Photo')}</div>
                        <div className="text-[11px] text-secondary">{COPY.partNumber(idx + 1)}</div>
                      </div>
                    </button>
                    <button
                      aria-label={`${COPY.takeBack} ${COPY.partNumber(idx + 1)}`}
                      className="focus-ring grid h-6 w-6 shrink-0 place-items-center rounded text-secondary hover:bg-elevated hover:text-primary"
                      onClick={() => removePick(pick.id)}
                      title={COPY.takeBack}
                      type="button"
                    >
                      <X aria-hidden size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Edit ▸ Combine Group Photos…: align 2-5 group shots and seamlessly swap any spot into a layered new document. */
export function CombineGroupPhotosDialog({ onOpenChange, open }: { readonly onOpenChange: (open: boolean) => void; readonly open: boolean }) {
  const visit = useDialogVisit(open);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const [subtitle, setSubtitle] = useState<string>(COPY.subtitlePick(0));
  const [wide, setWide] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hasActiveSpot, setHasActiveSpot] = useState(false);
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
      escapeDismissable={!busy && !hasActiveSpot}
      footer={footer}
      icon={Layers}
      initialFocusRef={chooseRef as RefObject<HTMLElement>}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass={wide ? EDIT_WIDTH_CLASS : PICK_WIDTH_CLASS}
      title={COPY.title}
      tone="tool"
    >
      <CombineGroupBody
        chooseRef={chooseRef}
        key={visit}
        onActiveSpotChange={setHasActiveSpot}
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
