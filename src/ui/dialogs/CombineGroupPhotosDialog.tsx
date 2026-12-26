import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type PointerEvent, type RefObject,
} from 'react';
import { Eye, Layers, Redo2, Undo2, X } from 'lucide-react';

import type { GroupPhotoInput, GroupPhotoPick, PreviewSeamOutline } from '@/lib/combineGroup/combineGroupProtocol';
import {
  CombineGroupWorkerClient, type AlignedGroupResult, type CombineProgress, type RenderedGroupTile,
} from '@/lib/combineGroup/combineGroupWorkerClient';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import { CombineGroupInspector, type ShotDisplay, type SpotThumbItem } from './CombineGroupInspector';
import {
  CombineGroupPickStage, MAX_SHOTS, MIN_SHOTS, shortName, type ChosenPhoto,
} from './CombineGroupPickStage';
import {
  basePointToRef, openCombinedGroupDocument, prepareGroupPhotoFile, refSpotToBase, rgbaToDataUrl,
} from './combineGroupDocument';
import { COMBINE_GROUP_COPY as COPY } from './combineGroupPhotosCopy';
import { useDialogVisit } from './useDialogVisit';

const PICK_WIDTH_CLASS = 'w-[min(680px,calc(100vw-32px))]';
const EDIT_WIDTH_CLASS = 'w-[min(1100px,calc(100vw-32px))]';
const ACTUAL_TILE_MARGIN = 128;
const ACTUAL_TILE_MAX_W = 1400;
const ACTUAL_TILE_MAX_H = 1100;
const EMPTY_EDIT: EditSnapshot = { baseIndex: 0, picks: [] };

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

type Phase =
  | { readonly kind: 'pick'; readonly notice: string | null }
  | { readonly kind: 'aligning'; readonly progress: CombineProgress }
  | {
    readonly kind: 'edit';
    readonly refWidth: number;
    readonly refHeight: number;
    readonly bestBaseIndex: number;
    readonly shots: readonly ShotDisplay[];
    readonly leftOutNames: readonly string[];
  };

function readOpenTabPhotos(): readonly ChosenPhoto[] {
  const tabs = useDocumentTabsStore.getState().tabs.filter(({ session }) => session?.document);
  return tabs.map(({ displayTitle, id, preview, title }) => ({
    id: `tab:${id}`,
    name: displayTitle ?? title,
    tabId: id,
    url: preview ?? null,
  }));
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
  const [buildingProgress, setBuildingProgress] = useState<CombineProgress | null>(null);
  const [editNotice, setEditNotice] = useState<string | null>(null);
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
  const [actualTileBox, setActualTileBox] = useState<{
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null>(null);

  const isBuilding = buildingProgress !== null;
  const currentEdit = history[historyIdx] ?? EMPTY_EDIT;
  const canUndo = historyIdx > 0;
  const canRedo = historyIdx + 1 < history.length;

  const clientRef = useRef<CombineGroupWorkerClient | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const blobUrlsRef = useRef<Set<string>>(new Set());
  const photosRef = useRef<readonly ChosenPhoto[]>(photos);
  photosRef.current = photos;
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  const currentEditRef = useRef<EditSnapshot>(currentEdit);
  currentEditRef.current = currentEdit;
  const zoomModeRef = useRef<'fit' | 'actual'>(zoomMode);
  zoomModeRef.current = zoomMode;
  const isBuildingRef = useRef(isBuilding);
  isBuildingRef.current = isBuilding;
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const actualTileCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const previewRgbaRef = useRef<{ readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null>(null);
  const originalRgbaRef = useRef<{ readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null>(null);
  const actualTileDataRef = useRef<{ readonly edit: EditSnapshot; readonly tile: RenderedGroupTile } | null>(null);
  const showingOriginalRef = useRef(false);
  showingOriginalRef.current = showingOriginal;
  const dragPanRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    scrollLeft: number;
    scrollTop: number;
    moved: boolean;
  } | null>(null);
  const pickSeqRef = useRef(1);
  const renderInFlightRef = useRef(false);
  const pendingRenderRef = useRef<EditSnapshot | null>(null);
  const sampleInFlightRef = useRef(false);
  const pendingSampleRef = useRef<{ readonly baseIndex: number; readonly spot: ActiveSpot } | null>(null);
  const tileInFlightRef = useRef(false);
  const pendingTileReqRef = useRef<{
    readonly edit: EditSnapshot;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null>(null);
  const tileTimerRef = useRef<number | null>(null);
  const renderedBaseIndexRef = useRef<number | null>(null);

  useEffect(() => {
    const urls = blobUrlsRef.current;
    return () => {
      if (tileTimerRef.current !== null) {
        window.clearTimeout(tileTimerRef.current);
        tileTimerRef.current = null;
      }
      abortRef.current?.abort();
      clientRef.current?.dispose();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, []);

  useEffect(() => {
    if (!open) {
      if (tileTimerRef.current !== null) {
        window.clearTimeout(tileTimerRef.current);
        tileTimerRef.current = null;
      }
      abortRef.current?.abort();
      abortRef.current = null;
      clientRef.current?.dispose();
      clientRef.current = null;
    }
  }, [open]);

  useEffect(() => {
    const wide = phase.kind === 'edit';
    const busy = phase.kind === 'aligning' || isBuilding;
    onPhaseChange(wide, busy);
    if (phase.kind === 'pick') onSubtitle(COPY.subtitlePick(photos.length));
    else if (phase.kind === 'aligning') onSubtitle(COPY.aligning);
    else if (isBuilding) onSubtitle(COPY.creatingPhoto);
    else onSubtitle(COPY.subtitleEdit(phase.shots.filter((s) => s.sameScene).length, currentEdit.picks.length));
  }, [currentEdit.picks.length, isBuilding, onPhaseChange, onSubtitle, phase, photos.length]);

  useEffect(() => {
    onActiveSpotChange(phase.kind === 'edit' && !isBuilding && activeSpot !== null);
  }, [activeSpot, isBuilding, onActiveSpotChange, phase.kind]);

  const pushSnapshot = useCallback((next: EditSnapshot) => {
    setEditNotice(null);
    setHistory((prev) => [...prev.slice(0, historyIdx + 1), next]);
    setHistoryIdx((idx) => idx + 1);
  }, [historyIdx]);

  const syncSpotAfterJump = useCallback((target: EditSnapshot | undefined) => {
    setEditNotice(null);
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
    if (phase.kind !== 'edit' || isBuilding) return undefined;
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
  }, [activeSpot, canRedo, canUndo, isBuilding, phase.kind, redo, undo]);

  const addFiles = useCallback((files: readonly File[]) => {
    const valid = files.filter((file) => (
      file.type.startsWith('image/')
      || /\.(?:avif|heic|heif|hif|dng|nef|arw|tiff?|jpe?g|png|webp)$/iu.test(file.name)
    ));
    if (valid.length === 0) return;
    const prev = photosRef.current;
    const room = Math.max(0, MAX_SHOTS - prev.length);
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
    if (clipped) setPhase({ kind: 'pick', notice: COPY.maxFive });
    else setPhase((cur) => (cur.kind === 'pick' && cur.notice ? { kind: 'pick', notice: null } : cur));
  }, []);

  const removePhoto = useCallback((id: string) => {
    const next = photosRef.current.filter((p) => p.id !== id);
    photosRef.current = next;
    setPhotos(next);
    setPhase((cur) => (cur.kind === 'pick' && cur.notice === COPY.maxFive ? { kind: 'pick', notice: null } : cur));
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
      setPhase((cur) => (cur.kind === 'pick' && cur.notice === COPY.maxFive ? { kind: 'pick', notice: null } : cur));
      return;
    }
    if (prev.length >= MAX_SHOTS) {
      setPhase({ kind: 'pick', notice: COPY.maxFive });
      return;
    }
    const next = [...prev, photo];
    photosRef.current = next;
    setPhotos(next);
    setPhase((cur) => (cur.kind === 'pick' && cur.notice ? { kind: 'pick', notice: null } : cur));
  }, []);

  const cancelWork = useCallback(() => {
    if (tileTimerRef.current !== null) {
      window.clearTimeout(tileTimerRef.current);
      tileTimerRef.current = null;
    }
    abortRef.current?.abort();
    abortRef.current = null;
    clientRef.current?.dispose();
    clientRef.current = null;
    setBuildingProgress(null);
    onCancel();
  }, [onCancel]);

  const startAlign = useCallback(async () => {
    const chosen = photosRef.current;
    if (chosen.length < MIN_SHOTS) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBuildingProgress(null);
    setEditNotice(null);
    setPhase({ kind: 'aligning', progress: { fraction: 0.04, step: COPY.preparingPhoto(1, chosen.length) } });

    try {
      const inputs: GroupPhotoInput[] = [];
      for (let i = 0; i < chosen.length; i += 1) {
        const p = chosen[i]!;
        if (controller.signal.aborted) return;
        setPhase({
          kind: 'aligning',
          progress: {
            fraction: 0.04 + (i / chosen.length) * 0.16,
            step: COPY.preparingPhoto(i + 1, chosen.length),
          },
        });
        if (p.file) {
          const readyFile = await prepareGroupPhotoFile(p.file, controller.signal);
          if (controller.signal.aborted) return;
          inputs.push({ id: p.id, name: p.name, file: readyFile });
        } else if (p.tabId && actions?.photoLayouts) {
          // Read open tabs one at a time so a skipped tab can never pair another tab's pixels with the wrong name.
          const read = await actions.photoLayouts.readPhotos([p.tabId]);
          if (controller.signal.aborted) return;
          const file = read.files[0];
          if (file) {
            const readyFile = await prepareGroupPhotoFile(file, controller.signal);
            if (controller.signal.aborted) return;
            inputs.push({ id: p.id, name: p.name, file: readyFile });
          }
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
        if (!controller.signal.aborted) {
          setPhase({
            kind: 'aligning',
            progress: { fraction: 0.2 + progress.fraction * 0.8, step: progress.step },
          });
        }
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
        width: shot.width,
        height: shot.height,
        previewWidth: shot.previewWidth,
        previewHeight: shot.previewHeight,
        transform: shot.transform,
        sameScene: shot.sameScene,
        thumbUrl: rgbaToDataUrl(shot.thumbRgba, shot.thumbWidth, shot.thumbHeight),
      }));
      const leftOutNames = shots.filter((s) => !s.sameScene).map((s) => shortName(s.name));

      const baseFrame = { width: result.previewWidth, height: result.previewHeight, rgba: result.previewRgba };
      originalRgbaRef.current = baseFrame;
      previewRgbaRef.current = baseFrame;
      actualTileDataRef.current = null;
      renderedBaseIndexRef.current = result.bestBaseIndex;
      const initialEdit: EditSnapshot = { baseIndex: result.bestBaseIndex, picks: [] };
      // Skip redundant worker re-render right after align already delivered the initial base preview.
      lastRenderedRef.current = initialEdit;
      renderInFlightRef.current = false;
      pendingRenderRef.current = null;
      sampleInFlightRef.current = false;
      pendingSampleRef.current = null;
      tileInFlightRef.current = false;
      pendingTileReqRef.current = null;
      setHistory([initialEdit]);
      setHistoryIdx(0);
      setActiveSpot(null);
      setSpotThumbs([]);
      setOutlines([]);
      setPickThumbs({});
      setActualTileBox(null);
      setZoomMode('fit');
      setShowingOriginal(false);
      setPhase({
        kind: 'edit',
        refWidth: result.refWidth,
        refHeight: result.refHeight,
        bestBaseIndex: result.bestBaseIndex,
        shots,
        leftOutNames,
      });
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) return;
      clientRef.current?.dispose();
      clientRef.current = null;
      setPhase({
        kind: 'pick',
        notice: error instanceof Error ? error.message : 'Could not line up these photos.',
      });
    }
  }, [actions]);

  // Paint the live or original preview onto the canvas whenever edit mounts, toggles, or returns from building.
  const paintCurrentCanvas = useCallback((showOrig: boolean) => {
    const canvas = previewCanvasRef.current;
    const frame = showOrig ? originalRgbaRef.current : previewRgbaRef.current;
    if (canvas && frame) drawRgbaToCanvas(canvas, frame.rgba, frame.width, frame.height);
  }, []);

  const paintActualTile = useCallback((showOrig: boolean) => {
    const canvas = actualTileCanvasRef.current;
    const entry = actualTileDataRef.current;
    if (!canvas || !entry) return;
    const bytes = showOrig ? (entry.tile.originalRgba ?? entry.tile.rgba) : entry.tile.rgba;
    drawRgbaToCanvas(canvas, bytes, entry.tile.width, entry.tile.height);
  }, []);

  useLayoutEffect(() => {
    if (phase.kind === 'edit' && !isBuilding) {
      paintCurrentCanvas(showingOriginal);
      paintActualTile(showingOriginal);
    }
  }, [actualTileBox, isBuilding, paintActualTile, paintCurrentCanvas, phase.kind, showingOriginal]);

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
    const job = pendingSampleRef.current;
    const client = clientRef.current;
    if (!job || !client) return;
    pendingSampleRef.current = null;
    sampleInFlightRef.current = true;
    void client.sampleSpot(job.baseIndex, job.spot.cx, job.spot.cy, job.spot.radius).then((samples) => {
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
    pendingSampleRef.current = { baseIndex: currentEdit.baseIndex, spot: activeSpot };
    drainSampleQueue();
  }, [activeSpot, currentEdit.baseIndex, drainSampleQueue, phase.kind]);

  // Coalesce true 1:1 full-resolution viewport tile renders (latest-wins, 1 in flight) in 100% zoom mode.
  const drainTileQueue = useCallback(() => {
    if (tileInFlightRef.current) return;
    const req = pendingTileReqRef.current;
    const client = clientRef.current;
    if (!req || !client) return;
    pendingTileReqRef.current = null;
    tileInFlightRef.current = true;
    void client.renderTile(req.edit.baseIndex, req.edit.picks, {
      x: req.x,
      y: req.y,
      width: req.width,
      height: req.height,
    }).then((tile) => {
      if (
        clientRef.current !== client
        || zoomModeRef.current !== 'actual'
        || currentEditRef.current !== req.edit
      ) return;
      actualTileDataRef.current = { edit: req.edit, tile };
      setActualTileBox({ x: tile.x, y: tile.y, width: tile.width, height: tile.height });
    }, () => undefined).finally(() => {
      tileInFlightRef.current = false;
      if (pendingTileReqRef.current) drainTileQueue();
    });
  }, []);

  const requestActualTileNow = useCallback(() => {
    const curPhase = phaseRef.current;
    const stage = stageRef.current;
    if (curPhase.kind !== 'edit' || isBuildingRef.current || zoomModeRef.current !== 'actual' || !stage) return;
    const edit = currentEditRef.current;
    const baseShot = curPhase.shots[edit.baseIndex];
    if (!baseShot || (baseShot.width <= baseShot.previewWidth && baseShot.height <= baseShot.previewHeight)) {
      return;
    }
    const viewW = Math.max(1, stage.clientWidth);
    const viewH = Math.max(1, stage.clientHeight);
    const scrollL = stage.scrollLeft;
    const scrollT = stage.scrollTop;

    // Reuse the existing 1:1 tile if it matches the current edit and still covers the visible viewport.
    const existing = actualTileDataRef.current;
    if (
      existing
      && existing.edit === edit
      && existing.tile.x <= scrollL
      && existing.tile.y <= scrollT
      && existing.tile.x + existing.tile.width >= Math.min(baseShot.width, scrollL + viewW)
      && existing.tile.y + existing.tile.height >= Math.min(baseShot.height, scrollT + viewH)
    ) {
      return;
    }

    const x0 = Math.max(0, Math.floor(scrollL) - ACTUAL_TILE_MARGIN);
    const y0 = Math.max(0, Math.floor(scrollT) - ACTUAL_TILE_MARGIN);
    const x1 = Math.min(baseShot.width, Math.ceil(scrollL + viewW) + ACTUAL_TILE_MARGIN);
    const y1 = Math.min(baseShot.height, Math.ceil(scrollT + viewH) + ACTUAL_TILE_MARGIN);
    const width = Math.min(ACTUAL_TILE_MAX_W, Math.max(0, x1 - x0));
    const height = Math.min(ACTUAL_TILE_MAX_H, Math.max(0, y1 - y0));
    if (width < 1 || height < 1) return;

    pendingTileReqRef.current = { edit, x: x0, y: y0, width, height };
    drainTileQueue();
  }, [drainTileQueue]);

  const scheduleActualTile = useCallback((delayMs = 140) => {
    if (tileTimerRef.current !== null) {
      window.clearTimeout(tileTimerRef.current);
      tileTimerRef.current = null;
    }
    if (delayMs <= 0) {
      requestActualTileNow();
      return;
    }
    tileTimerRef.current = window.setTimeout(() => {
      tileTimerRef.current = null;
      requestActualTileNow();
    }, delayMs);
  }, [requestActualTileNow]);

  useEffect(() => {
    if (phase.kind !== 'edit' || isBuilding || zoomMode !== 'actual') {
      if (tileTimerRef.current !== null) {
        window.clearTimeout(tileTimerRef.current);
        tileTimerRef.current = null;
      }
      pendingTileReqRef.current = null;
      if (zoomMode !== 'actual') {
        actualTileDataRef.current = null;
        setActualTileBox(null);
      }
      return;
    }
    // Hide stale 1:1 tile whenever the edit snapshot changed so live preview updates show right away.
    if (actualTileDataRef.current && actualTileDataRef.current.edit !== currentEdit) {
      actualTileDataRef.current = null;
      setActualTileBox(null);
    }
    scheduleActualTile(actualTileDataRef.current ? 0 : 120);
  }, [currentEdit, isBuilding, phase.kind, scheduleActualTile, zoomMode]);

  /** Scrolls the 100% stage so the given base-shot full-res pixel lands in the center of the view. */
  const centerStageOn = useCallback((baseX: number, baseY: number) => {
    requestAnimationFrame(() => {
      const stage = stageRef.current;
      if (!stage) return;
      stage.scrollLeft = Math.max(0, Math.round(baseX - stage.clientWidth * 0.5));
      stage.scrollTop = Math.max(0, Math.round(baseY - stage.clientHeight * 0.5));
      scheduleActualTile(0);
    });
  }, [scheduleActualTile]);

  const handlePhotoClick = useCallback((clientX: number, clientY: number) => {
    if (phase.kind !== 'edit') return;
    const baseShot = phase.shots[currentEdit.baseIndex] ?? phase.shots[phase.bestBaseIndex];
    const canvas = previewCanvasRef.current;
    if (!canvas || !baseShot) return;
    const box = canvas.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return;
    const nx = Math.max(0, Math.min(1, (clientX - box.left) / box.width));
    const ny = Math.max(0, Math.min(1, (clientY - box.top) / box.height));
    const bx = nx * baseShot.width;
    const by = ny * baseShot.height;
    setEditNotice(null);

    // Clicking near an existing pick re-opens that pick for adjustment or switching.
    const existing = currentEdit.picks.find((p) => {
      const pb = refSpotToBase(p.cx, p.cy, p.radius, baseShot.transform, phase.refWidth, phase.refHeight, baseShot.width, baseShot.height);
      return Math.hypot(pb.x - bx, pb.y - by) <= Math.max(pb.radius * 0.65, Math.min(baseShot.width, baseShot.height) * 0.04);
    });
    if (existing) {
      setActiveSpot({ pickId: existing.id, cx: existing.cx, cy: existing.cy, radius: existing.radius });
      return;
    }

    const mappedRef = basePointToRef(bx, by, baseShot.transform, baseShot.width, baseShot.height, phase.refWidth, phase.refHeight);
    const defaultRadiusInRef = Math.round((Math.min(baseShot.width, baseShot.height) * 0.1) / (mappedRef.scale || 1));
    setActiveSpot({ pickId: null, cx: mappedRef.x, cy: mappedRef.y, radius: defaultRadiusInRef });
  }, [currentEdit.baseIndex, currentEdit.picks, phase]);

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
    setEditNotice(null);
    setBuildingProgress({ fraction: 0.04, step: COPY.creatingPhoto });

    try {
      const built = await client.buildFullRes(currentEdit.baseIndex, currentEdit.picks, controller.signal, (p) => {
        if (!controller.signal.aborted) {
          setBuildingProgress({ fraction: p.fraction * 0.65, step: p.step });
        }
      });
      if (controller.signal.aborted) return;

      const opened = await openCombinedGroupDocument(built, actions, controller.signal, (fraction, step) => {
        if (!controller.signal.aborted) {
          setBuildingProgress({ fraction: 0.65 + fraction * 0.35, step });
        }
      });
      if (controller.signal.aborted) return;
      if (!opened) {
        // The editor refused opening a new tab (tab limit, active canvas edit, or busy) and already toasted the reason.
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
        // Keep the aligned session, worker, and taken parts intact so the person can adjust and retry.
        setEditNotice(message);
      } else {
        clientRef.current?.dispose();
        clientRef.current = null;
        setPhase({ kind: 'pick', notice: message });
      }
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
    } else if (phase.kind === 'aligning' || isBuilding) {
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
                setEditNotice(null);
                setActualTileBox(null);
                actualTileDataRef.current = null;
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
  }, [buildAndOpenDocument, canRedo, canUndo, cancelWork, isBuilding, phase.kind, photos.length, redo, registerFooter, startAlign, undo]);

  if (phase.kind === 'pick') {
    return (
      <CombineGroupPickStage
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

  if (phase.kind === 'aligning') {
    return <WorkProgress progress={phase.progress} />;
  }

  if (buildingProgress) {
    return <WorkProgress progress={buildingProgress} />;
  }

  const matchedShots = phase.shots.filter((s) => s.sameScene);
  const activeBaseShot = phase.shots[currentEdit.baseIndex] ?? phase.shots[phase.bestBaseIndex] ?? matchedShots[0]!;
  const baseW = activeBaseShot.width;
  const baseH = activeBaseShot.height;
  const minDim = Math.min(baseW, baseH);
  const minRadius = Math.max(24, Math.round(minDim * 0.035));
  const maxRadius = Math.max(minRadius + 20, Math.round(minDim * 0.32));
  const activePick = activeSpot?.pickId ? currentEdit.picks.find((p) => p.id === activeSpot.pickId) ?? null : null;
  const activeShotIndex = activePick ? activePick.shotIndex : currentEdit.baseIndex;
  const activeOutline = activeSpot?.pickId ? outlines.find((o) => o.pickId === activeSpot.pickId) ?? null : null;
  const activeSpotInBase = activeSpot
    ? refSpotToBase(activeSpot.cx, activeSpot.cy, activeSpot.radius, activeBaseShot.transform, phase.refWidth, phase.refHeight, baseW, baseH)
    : null;

  // Position floating spot popover to the side of the clicked spot so it never hides the face being judged.
  const spotNx = activeSpotInBase ? activeSpotInBase.x / baseW : 0.5;
  const spotNy = activeSpotInBase ? activeSpotInBase.y / baseH : 0.5;
  const placeLeft = spotNx > 0.58;
  const placeAbove = spotNy > 0.68;

  const onCanvasPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const stage = stageRef.current;
    if (zoomMode === 'actual' && stage) {
      dragPanRef.current = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        scrollLeft: stage.scrollLeft,
        scrollTop: stage.scrollTop,
        moved: false,
      };
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Synthetic events may lack an active pointer. */ }
    } else {
      dragPanRef.current = null;
    }
  };

  const onCanvasPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragPanRef.current;
    const stage = stageRef.current;
    if (!drag || !stage || zoomMode !== 'actual') return;
    if ((event.buttons & 1) === 0) {
      dragPanRef.current = null;
      return;
    }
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
    const drag = dragPanRef.current;
    const moved = drag?.moved === true;
    dragPanRef.current = null;
    if (drag && event.currentTarget.hasPointerCapture?.(drag.pointerId)) {
      try { event.currentTarget.releasePointerCapture(drag.pointerId); } catch { /* Already released. */ }
    }
    if (!moved) handlePhotoClick(event.clientX, event.clientY);
    else scheduleActualTile(0);
  };

  const onCanvasPointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragPanRef.current;
    dragPanRef.current = null;
    if (drag && event.currentTarget.hasPointerCapture?.(drag.pointerId)) {
      try { event.currentTarget.releasePointerCapture(drag.pointerId); } catch { /* Already released. */ }
    }
    if (drag?.moved) scheduleActualTile(0);
  };

  return (
    <div className="space-y-3">
      {editNotice ? (
        <div className="flex items-start justify-between gap-3 rounded-floating bg-danger-surface px-3.5 py-2.5 text-[12px] leading-4 text-primary" role="alert">
          <span>{editNotice}</span>
          <button
            aria-label={COPY.cancel}
            className="focus-ring -mr-1 -mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded text-secondary hover:bg-control-fill hover:text-primary"
            onClick={() => setEditNotice(null)}
            type="button"
          >
            <X aria-hidden size={12} />
          </button>
        </div>
      ) : null}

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
                  const tx = activeSpotInBase ? activeSpotInBase.x : baseW * 0.5;
                  const ty = activeSpotInBase ? activeSpotInBase.y : baseH * 0.5;
                  centerStageOn(tx, ty);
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
          onScroll={() => {
            if (zoomMode === 'actual' && !dragPanRef.current) scheduleActualTile(140);
          }}
          ref={stageRef}
        >
          <div
            className={'relative inline-block select-none ' + (zoomMode === 'actual' ? 'cursor-crosshair' : 'max-h-full max-w-full cursor-crosshair')}
            onPointerCancel={onCanvasPointerCancel}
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
              style={zoomMode === 'actual' ? { width: baseW, height: baseH } : { width: 'auto', height: 'auto' }}
            />

            {/* True 1:1 full-resolution viewport tile rendered on demand in 100% mode over the scaled preview. */}
            {zoomMode === 'actual' && actualTileBox ? (
              <canvas
                aria-hidden="true"
                className="pointer-events-none absolute block"
                data-combine-group-actual-tile=""
                ref={actualTileCanvasRef}
                style={{
                  left: actualTileBox.x,
                  top: actualTileBox.y,
                  width: actualTileBox.width,
                  height: actualTileBox.height,
                }}
              />
            ) : null}

            {/* Quiet spot markers and active seam ring (coral accent only, no blue, no glow). */}
            {!showingOriginal && showingGuides ? (
              <svg
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 h-full w-full"
                preserveAspectRatio="none"
                viewBox="0 0 1000 1000"
              >
                {activeSpotInBase ? (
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
                      cx={(activeSpotInBase.x / baseW) * 1000}
                      cy={(activeSpotInBase.y / baseH) * 1000}
                      fill="none"
                      rx={(activeSpotInBase.radius / baseW) * 1000}
                      ry={(activeSpotInBase.radius / baseH) * 1000}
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
              const pickInBase = refSpotToBase(pick.cx, pick.cy, pick.radius, activeBaseShot.transform, phase.refWidth, phase.refHeight, baseW, baseH);
              const pinY = Math.max(baseH * 0.03, pickInBase.y - pickInBase.radius * 1.05);
              return (
                <button
                  aria-label={COPY.partNumber(idx + 1)}
                  className={
                    'focus-ring absolute -translate-x-1/2 -translate-y-1/2 grid h-5 w-5 place-items-center rounded-full text-[11px] font-semibold shadow-floating transition-transform duration-[var(--mo-hover)] ease-pro '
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
                    left: `${((pickInBase.x / baseW) * 100).toFixed(2)}%`,
                    top: `${((pinY / baseH) * 100).toFixed(2)}%`,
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
                      <span className="w-full truncate text-center text-[11px] text-primary">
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
      <CombineGroupInspector
        activePickId={activePick?.id ?? null}
        activeShotIndex={activeShotIndex}
        activeSpotInBase={activeSpotInBase}
        baseIndex={currentEdit.baseIndex}
        bestBaseIndex={phase.bestBaseIndex}
        leftOutNames={phase.leftOutNames}
        matchedShots={matchedShots}
        maxRadius={maxRadius}
        minDim={minDim}
        minRadius={minRadius}
        onChooseSpotShot={chooseShotForActiveSpot}
        onRemovePick={removePick}
        onResizeSpotInRef={resizeActiveSpot}
        onSelectPick={(pick) => {
          setActiveSpot({ pickId: pick.id, cx: pick.cx, cy: pick.cy, radius: pick.radius });
          if (zoomMode === 'actual') {
            const pt = refSpotToBase(pick.cx, pick.cy, pick.radius, activeBaseShot.transform, phase.refWidth, phase.refHeight, baseW, baseH);
            centerStageOn(pt.x, pt.y);
          }
        }}
        onSwitchBaseShot={switchBaseShot}
        picks={currentEdit.picks}
        pickThumbs={pickThumbs}
        shots={phase.shots}
        spotThumbs={spotThumbs}
        zoomMode={zoomMode}
      />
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
