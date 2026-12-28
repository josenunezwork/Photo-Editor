import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Palette, X } from 'lucide-react';

import { coverArea, largestFirst } from '@/lib/colorOldPhoto/coverUnder';
import { MATERIAL_CATALOG, materialEntry, materialLabel } from '@/lib/colorOldPhoto/materialSwatches';
import type { SwatchPreviewTile } from '@/lib/colorOldPhoto/previewTiles';
import type { HandNatural } from '@/lib/hand/contract';
import type { HandCover } from '@/lib/hand/shape';
import { askForModel, useAsksForModel } from '@/lib/shell/modelQuestion';
import { closeColorOldPhoto, useColorOldPhotoDialog } from '@/lib/shell/colorOldPhotoState';
import type { Point } from '@/model/types';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { lookWithFinder } from '@/ui/canvas/put-behind-lazy/lookWithFinder';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { PhotoSheetFooter, PhotoSheetTrouble } from '@/ui/dialogs/PhotoSheetParts';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';
import { Dialog, Slider } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { ProgressFill } from '@/ui/primitives/ProgressFill';
import { SwitchFace } from '@/ui/primitives/Switch';
import { WaitBlock } from '@/ui/primitives/Waiting';

import { COLOR_OLD_PHOTO_COPY as COPY } from './colorOldPhotoCopy';
import { KEEP_EDGE, openColorOldPhotoSession, type ColorOldPhotoSession } from './colorOldPhotoHost';
import { createColorOldPhotoLayers, type ColorOldPhotoLayers } from './colorOldPhotoLayers';
import { ColorOldPhotoOverlay } from './ColorOldPhotoOverlay';
import type { RestMood } from './colorOldPhotoProtocol';

interface ColoredThing {
  readonly id: string;
  readonly name: string;
  readonly cover: HandCover;
  readonly area: number;
  readonly material: HandNatural | null;
  readonly hex: string;
  readonly strength: number;
  readonly visible: boolean;
}

/** A touched thing awaiting a color click, or an already-colored thing open for editing. */
interface ActiveSelection {
  readonly thingId: string | null;
  readonly cover: HandCover;
  readonly material: HandNatural;
  readonly suggestions: readonly HandNatural[];
  readonly previews: readonly SwatchPreviewTile[];
  readonly customHex: string | null;
}

/** Draws one preview picture crisp at DPR on a small tile canvas. */
function SwatchTileCanvas({ tile }: Readonly<{ tile: SwatchPreviewTile }>) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current, ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.width = tile.width;
    canvas.height = tile.height;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(tile.data), tile.width, tile.height), 0, 0);
  }, [tile]);
  return <canvas aria-hidden="true" className="block h-full w-full object-cover" ref={ref} />;
}

const holds = ({ rect, data }: HandCover, x: number, y: number): boolean =>
  x >= rect.x && y >= rect.y && x < rect.x + rect.w && y < rect.y + rect.h && data[(y - rect.y) * rect.w + x - rect.x]! >= 0.5;

let nextThingNumber = 1;

function ColorOldPhotoSheet() {
  usePhotoSheetPreviewHold();
  const actions = useCanvasActions();
  const surfaceStyle = usePhotoSheetOverPanels(true);
  const sessionRef = useRef<ColorOldPhotoSession | null>(null);
  const layersRef = useRef<ColorOldPhotoLayers | null>(null);
  const clickAbortRef = useRef<AbortController | null>(null);
  const restAbortRef = useRef<AbortController | null>(null);
  const keepAbortRef = useRef<AbortController | null>(null);
  const firstFocusRef = useRef<HTMLButtonElement>(null);

  const [ready, setReady] = useState(false);
  const [hasPaperTone, setHasPaperTone] = useState(false);
  const [removePaperTone, setRemovePaperTone] = useState(false);
  const [hasColor, setHasColor] = useState(false);
  const [things, setThings] = useState<readonly ColoredThing[]>([]);
  const [active, setActive] = useState<ActiveSelection | null>(null);
  const [showAllMaterials, setShowAllMaterials] = useState(false);
  const [restEnabled, setRestEnabled] = useState(true);
  const [restMood, setRestMood] = useState<RestMood>('fit');
  const [restStrength, setRestStrength] = useState(75);
  const [showsBefore, setShowsBefore] = useState(false);
  const [busyTouch, setBusyTouch] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [keepingShare, setKeepingShare] = useState<number | null>(null);
  const [rendering, setRendering] = useState(0);
  const [renderTick, setRenderTick] = useState(0);
  const sheetBodyRef = useRef<HTMLDivElement>(null);
  const questionSeat = useRef<HTMLDivElement>(null);
  const touchAgain = useRef<(at: Point, mode: 'replace' | 'add' | 'subtract') => void>(() => undefined);
  const isAsked = useAsksForModel();
  const openDocId = useEditorStore((state) => (state.hubOpen ? null : state.document?.id ?? null));

  // Close the sheet cleanly if the person switches tabs or opens Start while coloring.
  useEffect(() => {
    if (ready && sessionRef.current && openDocId !== sessionRef.current.photo.document.id) closeColorOldPhoto();
  }, [openDocId, ready]);

  // Open the photo and warm local priors + worker once when the sheet mounts.
  useEffect(() => {
    const stop = new AbortController();
    void openColorOldPhotoSession(stop.signal).then((result) => {
      if (stop.signal.aborted) {
        if (typeof result !== 'string') result.dispose();
        return;
      }
      const { resourceBridge } = useEditorStore.getState();
      if (typeof result === 'string' || !actions || !resourceBridge) {
        if (typeof result !== 'string') result.dispose();
        setTrouble(typeof result === 'string' ? result : COPY.unread);
        return;
      }
      sessionRef.current = result;
      layersRef.current = createColorOldPhotoLayers(actions, result.photo, result.workWidth, result.workHeight, resourceBridge, setTrouble);
      setHasPaperTone(result.hasPaperTone);
      setHasColor(result.hasColor);
      setRemovePaperTone(result.hasPaperTone && !result.hasColor);
      setRestEnabled(!result.hasColor);
      setReady(true);
    });
    return () => {
      stop.abort();
      clickAbortRef.current?.abort();
      restAbortRef.current?.abort();
      keepAbortRef.current?.abort();
      layersRef.current?.letGo();
      layersRef.current = null;
      sessionRef.current?.dispose();
      sessionRef.current = null;
    };
  }, [actions]);

  // Keep the live canvas preview synchronized with layer list, paper tone, rest tone, and Before toggle.
  useEffect(() => {
    if (!ready || !layersRef.current) return undefined;
    const frame = requestAnimationFrame(() => {
      layersRef.current?.show({
        showsBefore,
        removePaperTone,
        restVisible: restEnabled && things.some((t) => t.visible && t.strength > 0),
        restOpacity: restStrength / 100,
        entries: largestFirst(things).map((t) => ({ id: t.id, name: t.name, opacity: t.strength / 100, visible: t.visible })),
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, showsBefore, removePaperTone, restEnabled, restStrength, things, renderTick]);

  // Re-render the quiet rest-of-photo layer whenever colored things or rest mood change.
  const visibleColorKey = things.map((t) => `${t.id}:${t.hex}:${t.visible ? t.strength : 0}`).join('|');
  useEffect(() => {
    const session = sessionRef.current, layers = layersRef.current;
    if (!ready || !session || !layers) return undefined;
    restAbortRef.current?.abort();
    const visibleThings = things.filter((t) => t.visible && t.strength > 0);
    if (!restEnabled || !visibleThings.length) {
      void layers.layRestPreview(null, new AbortController().signal).then(() => setRenderTick((n) => n + 1));
      return undefined;
    }
    const stop = new AbortController();
    restAbortRef.current = stop;
    void session.renderRest(
      visibleThings.map((t) => ({ cover: t.cover, hex: t.hex, strength: t.strength / 100 })),
      restMood,
      stop.signal,
    ).then(async (patch) => {
      if (stop.signal.aborted) return;
      await layers.layRestPreview(patch, stop.signal);
      if (!stop.signal.aborted) setRenderTick((n) => n + 1);
    }).catch(() => undefined);
    return () => stop.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by visibleColorKey + restMood + restEnabled.
  }, [ready, visibleColorKey, restMood, restEnabled]);

  const uniqueName = useCallback((base: string, list: readonly ColoredThing[]): string => {
    const names = new Set(list.map((t) => t.name));
    if (!names.has(base)) return base;
    for (let n = 2; ; n += 1) {
      const candidate = `${base} ${String(n)}`;
      if (!names.has(candidate)) return candidate;
    }
  }, []);

  /** Renders a thing, and those that lie below it anew where they reach under it. */
  const renderWithNeighbors = useCallback(async (thing: ColoredThing, others: readonly ColoredThing[]) => {
    const session = sessionRef.current, layers = layersRef.current, isOpen = () => layersRef.current === layers;
    if (!session || !layers) return;
    const all = largestFirst([...others.filter((t) => t.id !== thing.id), thing]), at = all.indexOf(thing), alive = new AbortController().signal;
    const before = others.find((t) => t.id === thing.id);
    // A new color on the same place changes nothing below it.
    const below = before?.cover === thing.cover ? [] : all.slice(0, at);
    for (const one of [thing, ...below]) {
      const patch = await session.renderThing(one.cover, all.slice(all.indexOf(one) + 1).filter((t) => t.visible).map((t) => t.cover), one.material, one.hex, alive).catch(() => null);
      if (!isOpen()) return;
      await layers.layPreview(one.id, one.name, patch, alive);
      if (!isOpen()) return;
      setRenderTick((n) => n + 1);
    }
  }, []);

  /** Applies a chosen color (`hex`, with optional material or custom color) to the active touched thing. */
  const applyColorToActive = useCallback(async (hex: string, material: HandNatural | null) => {
    const session = sessionRef.current, layers = layersRef.current;
    if (!session || !layers || !active) return;
    setShowsBefore(false);
    setStatusNote(null);
    const id = active.thingId ?? `color-thing-${String(nextThingNumber++)}`;
    const label = materialLabel(material);
    const nextThing: ColoredThing = active.thingId
      ? {
          ...(things.find((t) => t.id === active.thingId) ?? { id, name: label, strength: 100, visible: true }),
          cover: active.cover,
          area: coverArea(active.cover),
          material,
          hex,
          name: material ? (things.find((t) => t.id === active.thingId && t.material === material)?.name ?? uniqueName(label, things.filter((t) => t.id !== id))) : uniqueName(label, things.filter((t) => t.id !== id)),
        }
      : { id, name: uniqueName(label, things), cover: active.cover, area: coverArea(active.cover), material, hex, strength: 100, visible: true };

    setThings((prev) => (prev.some((t) => t.id === id) ? prev.map((t) => (t.id === id ? nextThing : t)) : [...prev, nextThing]));
    setActive((prev) => (prev ? { ...prev, thingId: id, customHex: material ? null : hex } : null));

    setRendering((c) => c + 1);
    try {
      await renderWithNeighbors(nextThing, things);
    } finally {
      setRendering((c) => Math.max(0, c - 1));
    }
  }, [active, renderWithNeighbors, things, uniqueName]);

  /** Handles a click on the open photo: touch a new thing, refine active (Shift/Alt), or re-select an existing thing. */
  const handleTouch = useCallback((at: Point, mode: 'replace' | 'add' | 'subtract') => {
    const session = sessionRef.current;
    if (!session || keepingShare !== null) return;
    clickAbortRef.current?.abort();
    const stop = new AbortController();
    clickAbortRef.current = stop;
    setBusyTouch(true);
    setStatusNote(null);
    setShowsBefore(false);

    const combine = mode !== 'replace' && active ? mode : 'replace';
    const x = Math.floor(at.x * session.workWidth / session.photo.document.width), y = Math.floor(at.y * session.workHeight / session.photo.document.height);
    const wantsMore = mode === 'replace' && active !== null && holds(active.cover, x, y);
    void lookWithFinder((options) => session.segmentAt(at, {
      ...options,
      baseCover: combine !== 'replace' || wantsMore ? active?.cover ?? null : null,
      combine,
      wantsMore,
      material: combine !== 'replace' || wantsMore ? active?.material ?? null : null,
      existingCovers: things.map((t) => ({ id: t.id, cover: t.cover })),
      signal: stop.signal,
    }), () => touchAgain.current(at, mode), stop.signal, questionSeat.current ?? undefined).then(async (res) => {
      if (!res || stop.signal.aborted) return;
      if (!res.found) { setBusyTouch(false); return; }
      setBusyTouch(false);
      if (res.matchedExistingId) {
        const existing = things.find((t) => t.id === res.matchedExistingId);
        if (existing) {
          const mat = existing.material ?? res.guess;
          const previews = await session.previewsFor(existing.cover, mat, stop.signal).catch(() => []);
          if (!stop.signal.aborted) {
            setActive({
              thingId: existing.id,
              cover: existing.cover,
              material: mat,
              suggestions: [mat, ...res.suggestions.filter((m) => m !== mat)].slice(0, 4),
              previews,
              customHex: existing.material ? null : existing.hex,
            });
          }
        }
        return;
      }
      if (!res.cover) {
        setStatusNote(COPY.nothingFound);
        return;
      }
      if (active && (combine !== 'replace' || (wantsMore && res.expanded !== false))) {
        // Re-render the existing colored thing immediately with its expanded/trimmed mask.
        const updatedActive: ActiveSelection = { ...active, cover: res.cover, previews: res.previews };
        setActive(updatedActive);
        if (active.thingId) {
          const existing = things.find((t) => t.id === active.thingId);
          if (existing) {
            setThings((prev) => prev.map((t) => (t.id === existing.id ? { ...t, cover: res.cover!, area: coverArea(res.cover!) } : t)));
            await renderWithNeighbors({ ...existing, cover: res.cover, area: coverArea(res.cover) }, things);
          }
        }
        return;
      }
      setShowAllMaterials(false);
      setActive({
        thingId: null,
        cover: res.cover,
        material: res.guess,
        suggestions: res.suggestions,
        previews: res.previews,
        customHex: null,
      });
    }).catch(() => {
      if (!stop.signal.aborted) {
        setBusyTouch(false);
        setStatusNote(COPY.nothingFound);
      }
    });
  }, [active, keepingShare, renderWithNeighbors, things]);
  useLayoutEffect(() => { touchAgain.current = handleTouch; });
  useEffect(() => () => askForModel(null), []);

  /** Switches the offered material for the active thing and refreshes its 6 preview pictures immediately. */
  const handleSelectMaterial = useCallback((material: HandNatural) => {
    const session = sessionRef.current;
    setShowAllMaterials(false);
    if (!session || !active || (active.material === material && !active.customHex)) return;
    const stop = new AbortController();
    setActive((prev) => (prev ? { ...prev, material, customHex: null } : null));
    void session.previewsFor(active.cover, material, stop.signal).then((previews) => {
      if (!stop.signal.aborted) setActive((prev) => (prev && prev.material === material ? { ...prev, previews } : prev));
    }).catch(() => undefined);
  }, [active]);

  /** Re-renders visible layers below `targetArea` when an upper layer is hidden, shown, or removed so `coverUnder` edges stay exact. */
  const rerenderBelow = useCallback(async (targetArea: number, nextThings: readonly ColoredThing[]) => {
    const session = sessionRef.current, layers = layersRef.current, isOpen = () => layersRef.current === layers;
    if (!session || !layers) return;
    const all = largestFirst(nextThings), alive = new AbortController().signal;
    const below = all.filter((one) => one.visible && one.area > targetArea);
    if (!below.length) return;
    setRendering((c) => c + 1);
    try {
      for (const one of below) {
        const idx = all.indexOf(one);
        const patch = await session.renderThing(one.cover, all.slice(idx + 1).filter((t) => t.visible).map((t) => t.cover), one.material, one.hex, alive).catch(() => null);
        if (!isOpen()) return;
        await layers.layPreview(one.id, one.name, patch, alive);
        if (!isOpen()) return;
        setRenderTick((n) => n + 1);
      }
    } finally {
      setRendering((c) => Math.max(0, c - 1));
    }
  }, []);

  /** Opens an existing colored thing from the list so the person can change its color, material, or strength. */
  const handlePickExisting = useCallback((thing: ColoredThing) => {
    const session = sessionRef.current;
    if (!session) return;
    const mat = thing.material ?? 'wool';
    const stop = new AbortController();
    void session.previewsFor(thing.cover, mat, stop.signal).then((previews) => {
      if (stop.signal.aborted) return;
      setShowAllMaterials(false);
      setActive({
        thingId: thing.id,
        cover: thing.cover,
        material: mat,
        suggestions: [mat, ...(['skin', 'hair', 'wool', 'wood', 'leaves', 'sky'] as const).filter((m) => m !== mat)].slice(0, 4),
        previews,
        customHex: thing.material ? null : thing.hex,
      });
    }).catch(() => undefined);
  }, []);

  const handleRemoveThing = useCallback((id: string) => {
    const removed = things.find((t) => t.id === id);
    const nextThings = things.filter((t) => t.id !== id);
    layersRef.current?.removePreview(id);
    setThings(nextThings);
    setActive((prev) => (prev?.thingId === id ? null : prev));
    setRenderTick((n) => n + 1);
    if (removed) void rerenderBelow(removed.area, nextThings);
  }, [rerenderBelow, things]);

  const handleToggleVisible = useCallback((id: string) => {
    const target = things.find((t) => t.id === id);
    if (!target) return;
    const nextThings = things.map((t) => (t.id === id ? { ...t, visible: !t.visible } : t));
    setThings(nextThings);
    void rerenderBelow(target.area, nextThings);
  }, [rerenderBelow, things]);

  // Cmd/Ctrl+Z while the window is open removes the last colored part cleanly.
  useEffect(() => addCanvasKeyListener(window, 'keydown', (event) => {
    if (event.target instanceof HTMLInputElement) return;
    if (event.key.toLowerCase() !== 'z' || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
    if (!things.length) return;
    event.preventDefault();
    event.stopPropagation();
    const last = things.at(-1)!;
    handleRemoveThing(last.id);
  }, { capture: true }), [handleRemoveThing, things]);

  const handleCancel = () => {
    keepAbortRef.current?.abort();
    closeColorOldPhoto();
  };

  const handleKeep = async () => {
    const session = sessionRef.current, layers = layersRef.current;
    if (!session || !layers) return;
    if (hasPendingRasterCommit()) { setTrouble(COPY.busy); return; }
    const stop = new AbortController();
    keepAbortRef.current = stop;
    setTrouble(null);
    const { width, height } = session.photo.document, needsFull = Math.max(session.workWidth, session.workHeight) < Math.min(KEEP_EDGE, Math.max(width, height));
    const state = {
      removePaperTone,
      restVisible: restEnabled && things.some((t) => t.visible && t.strength > 0),
      restOpacity: restStrength / 100,
      entries: largestFirst(things).map((t) => ({ id: t.id, name: t.name, opacity: t.strength / 100, visible: t.visible })),
    };

    try {
      let fullPatches = null;
      if (needsFull && things.some((t) => t.visible && t.strength > 0)) {
        setKeepingShare(0.05);
        fullPatches = await session.renderFull(
          {
            things: largestFirst(things).map((t) => ({ id: t.id, cover: t.cover, material: t.material, hex: t.hex, strength: t.strength / 100, visible: t.visible })),
            restEnabled: state.restVisible,
            restMood,
            restStrength: restStrength / 100,
          },
          stop.signal,
          (share) => setKeepingShare(0.05 + share * 0.75),
        );
        if (stop.signal.aborted) return;
        if (!fullPatches) { setKeepingShare(null); setTrouble(COPY.changed); return; }
      }
      const reason = await layers.keep(state, fullPatches, stop.signal, (share) => {
        if (needsFull) setKeepingShare(0.8 + share * 0.2);
      });
      if (stop.signal.aborted) return;
      setKeepingShare(null);
      if (reason) setTrouble(reason);
      else closeColorOldPhoto();
    } catch {
      if (!stop.signal.aborted) { setKeepingShare(null); setTrouble(COPY.failed); }
    }
  };

  const activeThing = active?.thingId ? things.find((t) => t.id === active.thingId) ?? null : null;
  const hasAnyChange = removePaperTone || things.some((t) => t.visible && t.strength > 0);
  const canKeep = ready && !busyTouch && trouble === null && keepingShare === null && rendering === 0 && hasAnyChange;
  const materialButtons = showAllMaterials ? MATERIAL_CATALOG.map((m) => m.id) : (active ? [...new Set([active.material, ...active.suggestions])].slice(0, 4) : []);
  const customColorValue = active?.customHex ?? activeThing?.hex ?? (active ? materialEntry(active.material).swatches[2].hex : '#9c6a3e');

  return <>
    {ready && trouble === null && sessionRef.current ? (
      <ColorOldPhotoOverlay
        activeCover={showsBefore ? null : active?.cover ?? null}
        isBusy={busyTouch || keepingShare !== null}
        onTouch={handleTouch}
        questionSeat={questionSeat}
        workHeight={sessionRef.current.workHeight}
        workWidth={sessionRef.current.workWidth}
      />
    ) : null}
    <Dialog
      footer={<PhotoSheetFooter canKeep={canKeep} copy={COPY} onBefore={setShowsBefore} onCancel={handleCancel} onKeep={() => void handleKeep()} showsBefore={showsBefore} />}
      icon={Palette}
      initialFocusRef={active ? firstFocusRef : sheetBodyRef}
      onOpenChange={(next) => { if (!next) handleCancel(); }}
      open
      overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      subtitle={COPY.subtitle}
      surfaceClassName="!z-[51]"
      surfaceStyle={surfaceStyle}
      surfaceWidthClass="w-[min(372px,calc(100vw-24px))]"
      title={COPY.title}
      tone="tool"
    >
      <div aria-busy={!ready && !trouble} className="flex max-h-[calc(100vh-196px)] flex-col gap-3 overflow-y-auto outline-none" data-busy-touch={busyTouch ? 'true' : undefined} data-color-old-photo-sheet="" ref={sheetBodyRef} tabIndex={-1}>
        {!ready && !trouble ? (
          <div className="wait-quiet space-y-2.5" role="status">
            <p className="text-[12px] leading-4 text-secondary">{COPY.reading}</p>
            <WaitBlock className="h-24" index={0} />
            <WaitBlock className="h-10" index={1} />
          </div>
        ) : null}

        {keepingShare !== null ? (
          <div className="space-y-1.5" role="status">
            <p className="text-[12px] leading-4 text-secondary">{COPY.keeping}</p>
            <span className="block h-1 overflow-hidden rounded-full bg-control-track"><ProgressFill percent={keepingShare * 100} /></span>
          </div>
        ) : null}

        {ready && !active ? (
          <div className="rounded-floating bg-control-fill px-3 py-3 text-[12px] leading-5 text-secondary">
            <p className="flex items-center gap-2">
              {busyTouch && !isAsked ? <BusyMark size={12} /> : null}
              <span>{busyTouch && !isAsked ? COPY.finding : COPY.prompt}</span>
            </p>
            {hasColor ? <p className="mt-1.5 text-primary">{COPY.hasColor}</p> : null}
            {statusNote ? <p className="mt-1.5 text-primary" role="status">{statusNote}</p> : null}
          </div>
        ) : null}

        {ready && active ? (
          <section className="flex flex-col gap-2.5" data-color-old-photo-picker="">
            <div className="flex flex-wrap items-center gap-1" data-color-old-photo-materials="">
              {materialButtons.map((id, idx) => {
                const isSelected = active.material === id && !active.customHex;
                return (
                  <button
                    aria-pressed={isSelected}
                    className={`${choiceCard(isSelected)} h-6 rounded px-2 text-[12px] leading-4 text-primary ${isSelected ? 'font-medium' : ''}`}
                    data-material={id}
                    key={id}
                    onClick={() => handleSelectMaterial(id)}
                    ref={idx === 0 ? firstFocusRef : undefined}
                    type="button"
                  >
                    {materialLabel(id)}
                  </button>
                );
              })}
              <button
                className="focus-ring h-6 rounded px-2 text-[12px] leading-4 text-secondary hover:bg-button-fill hover:text-primary"
                data-material-more=""
                onClick={() => setShowAllMaterials((v) => !v)}
                type="button"
              >
                {showAllMaterials ? COPY.lessMaterials : COPY.moreMaterials}
              </button>
              <label className={`${choiceCard(Boolean(active.customHex))} ml-auto inline-flex h-6 cursor-pointer items-center gap-1.5 rounded px-2 text-[12px] leading-4 text-primary ${active.customHex ? 'font-medium' : ''}`}>
                <span className="h-3 w-3 rounded-full border border-[var(--tile-edge)]" style={{ backgroundColor: customColorValue }} />
                <span>{COPY.anyColor}</span>
                <input
                  aria-label={COPY.anyColor}
                  className="sr-only"
                  data-color-custom=""
                  onChange={(event) => void applyColorToActive(event.target.value, null)}
                  type="color"
                  value={customColorValue}
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-2" data-color-old-photo-swatches="">
              {active.previews.map((tile) => {
                const isPicked = activeThing?.hex.toLowerCase() === tile.hex.toLowerCase() && activeThing.material === active.material;
                return (
                  <button
                    aria-pressed={isPicked}
                    className={`${choiceCard(isPicked)} flex flex-col overflow-hidden rounded p-1 text-left`}
                    data-swatch-hex={tile.hex}
                    data-swatch-name={tile.name}
                    key={`${active.material}-${tile.hex}`}
                    onClick={() => void applyColorToActive(tile.hex, active.material)}
                    type="button"
                  >
                    <span className="relative block aspect-[4/3] w-full overflow-hidden rounded-[3px] bg-inset">
                      <SwatchTileCanvas tile={tile} />
                    </span>
                    <span className="mt-1 block truncate text-center text-[11px] leading-4 text-primary">{tile.name}</span>
                  </button>
                );
              })}
            </div>

            {activeThing ? (
              <div className="flex items-center gap-2.5 pt-0.5">
                <span className="text-[12px] leading-4 text-secondary">{COPY.strength}</span>
                <div className="min-w-0 flex-1">
                  <Slider
                    ariaLabel={COPY.strength}
                    defaultValue={100}
                    label={COPY.strength}
                    max={100}
                    min={0}
                    onChange={(value) => {
                      setShowsBefore(false);
                      setThings((prev) => prev.map((t) => (t.id === activeThing.id ? { ...t, strength: Math.round(value) } : t)));
                    }}
                    step={1}
                    value={activeThing.strength}
                    valueText={`${String(activeThing.strength)}%`}
                  />
                </div>
                <span className="numeric w-8 text-right text-[12px] text-secondary">{activeThing.strength}%</span>
              </div>
            ) : null}

            <p className="flex items-center gap-1.5 text-[11px] leading-4 text-secondary">
              {busyTouch ? <BusyMark size={12} /> : null}
              <span>{busyTouch ? COPY.finding : statusNote ?? COPY.hint}</span>
            </p>
          </section>
        ) : null}

        {ready && things.length > 0 ? (
          <section className="flex flex-col gap-1 border-t border-hairline pt-2" data-color-old-photo-list="">
            <span className="text-[11px] font-medium uppercase tracking-wide text-secondary">{COPY.coloredThings}</span>
            <ul className="max-h-[120px] space-y-0.5 overflow-y-auto pr-0.5">
              {things.map((thing) => {
                const isCurrent = active?.thingId === thing.id;
                return (
                  <li className={`flex items-center gap-2 rounded px-2 py-0.5 text-[12px] ${isCurrent ? 'bg-control-fill text-primary' : 'hover:bg-control-fill text-primary'}`} data-colored-item={thing.id} key={thing.id}>
                    <button className="focus-ring flex min-w-0 flex-1 items-center gap-2 rounded text-left" onClick={() => handlePickExisting(thing)} type="button">
                      <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-[var(--tile-edge)]" style={{ backgroundColor: thing.hex }} />
                      <span className={`truncate ${thing.visible ? '' : 'opacity-dim'}`}>{thing.name}</span>
                      <span className="numeric ml-auto text-[11px] text-secondary">{thing.strength}%</span>
                    </button>
                    <button
                      aria-label={thing.visible ? COPY.hidePart : COPY.showPart}
                      className="focus-ring rounded p-1 text-secondary hover:bg-button-fill hover:text-primary"
                      onClick={() => handleToggleVisible(thing.id)}
                      type="button"
                    >
                      {thing.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                    </button>
                    <button
                      aria-label={COPY.removePart}
                      className="focus-ring rounded p-1 text-secondary hover:bg-button-fill hover:text-primary"
                      onClick={() => handleRemoveThing(thing.id)}
                      type="button"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {ready && things.length > 0 ? (
          <section className="flex flex-col gap-2 border-t border-hairline pt-2.5" data-color-old-photo-rest="">
            <button
              aria-checked={restEnabled}
              className="focus-ring flex w-full items-center gap-3 rounded text-left"
              onClick={() => setRestEnabled((v) => !v)}
              role="switch"
              type="button"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] font-medium leading-4 text-primary">{COPY.restOfPhoto}</span>
                <span className="block text-[11px] leading-4 text-secondary">{COPY.restOfPhotoNote}</span>
              </span>
              <SwitchFace on={restEnabled} />
            </button>
            {restEnabled ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-1">
                  {(['fit', 'warm', 'cool'] as const).map((mood) => (
                    <button
                      aria-pressed={restMood === mood}
                      className={`${choiceCard(restMood === mood)} h-6 rounded px-2 text-[11px] leading-4 text-primary ${restMood === mood ? 'font-medium' : ''}`}
                      data-rest-mood={mood}
                      key={mood}
                      onClick={() => setRestMood(mood)}
                      type="button"
                    >
                      {COPY.restMoods[mood]}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="text-[12px] leading-4 text-secondary">{COPY.strength}</span>
                  <div className="min-w-0 flex-1">
                    <Slider ariaLabel={COPY.restOfPhoto} defaultValue={75} label={COPY.restOfPhoto} max={100} min={0} onChange={(v) => setRestStrength(Math.round(v))} step={1} value={restStrength} valueText={`${String(restStrength)}%`} />
                  </div>
                  <span className="numeric w-8 text-right text-[12px] text-secondary">{restStrength}%</span>
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        {ready && hasPaperTone ? (
          <section className="border-t border-hairline pt-2.5" data-color-old-photo-paper="">
            <button
              aria-checked={removePaperTone}
              className="focus-ring flex w-full items-center gap-3 rounded text-left"
              onClick={() => setRemovePaperTone((v) => !v)}
              role="switch"
              type="button"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] font-medium leading-4 text-primary">{COPY.paperTone}</span>
                <span className="block text-[11px] leading-4 text-secondary">{COPY.paperToneNote}</span>
              </span>
              <SwitchFace on={removePaperTone} />
            </button>
          </section>
        ) : null}

        <PhotoSheetTrouble copy={COPY} onCompareOff={() => { setTrouble(null); setRenderTick((n) => n + 1); }} trouble={trouble} />
      </div>
    </Dialog>
  </>;
}

export function ColorOldPhotoDialog() {
  return useColorOldPhotoDialog((state) => state.open) ? <ColorOldPhotoSheet /> : null;
}
