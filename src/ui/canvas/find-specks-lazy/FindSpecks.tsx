import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { SpeckFind } from '@/lib/specks/findSpecks';
import { leastSpeckScore, USUAL_SPECK_AMOUNT } from '@/lib/specks/speckAmount';
import { planSpeckPatches } from '@/lib/specks/speckPatches';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { closeFindSpecks } from '@/ui/canvas/findSpecksState';
import { hidePointerReadout, placeBesidePointer } from '@/ui/canvas/hooks/pointerReadout';
import {
  commitFindOverlayPatches,
  FindOverlayBar,
  layerPixelsAreEmpty,
  panOverlayPointIntoView,
  readLayerPixelsSrgb,
  shouldPassFindOverlayKey,
  useFindOverlayEscape,
  useFindOverlayFocus,
  useFindOverlayTarget,
  type FindOverlayTarget,
} from '@/ui/canvas/pixelOps/findOverlayLayer';
import { healReadableLayer } from '@/ui/canvas/pixelOps/healTurnedLayer';
import type { WholeLayerPixelOpRun } from '@/ui/canvas/pixelOps/wholeLayerPixelOpRun';
import { Tooltip } from '@/ui/primitives/Tooltip';
import type { CleanedPatch } from './commitCleanedSpecks';
import { FIND_SPECKS_COPY as COPY } from './findSpecksCopy';
import { areaIsInReach, speckAt, speckIsInReach, speckRingPath } from './speckRings';
import { fillSpecks, searchForSpecks } from './speckWorkerHost';

const LOUPE_PX = 132;

export interface FindSpecksProps {
  /** Seats the bar where the selection's own readout stands. */
  readonly barClassName: string;
  readonly commitLayerTileCommand: WholeLayerPixelOpRun['commitLayerTileCommand'];
  readonly compositorRef: RefObject<Compositor | null>;
  readonly dirtyRef: { current: boolean };
  readonly editIsActive: () => boolean;
  readonly showToast: ShowNotification;
  /** Held Space pans, so the overlay lets the press through. */
  readonly spacePressedRef: RefObject<boolean>;
}

type Phase =
  | { readonly kind: 'looking' }
  | { readonly kind: 'found' }
  | { readonly kind: 'cleaning'; readonly fraction: number }
  | { readonly kind: 'stopped'; readonly reason: string };

/** Lets the page paint and take input between two pieces of work. */
const breathe = () => new Promise<void>((next) => { window.setTimeout(next, 0); });

/** Specks a layer mask hides are nobody's concern. */
function hideMasked(finds: readonly SpeckFind[], compositor: Compositor, layer: Layer): readonly SpeckFind[] {
  const sample = layer.hasMask && layer.maskEnabled ? compositor.captureEffectiveMaskSample(layer, 1024) : null;
  if (!sample) return finds;
  const { w, h } = layerSourceSize(layer);
  return finds.filter(({ x, y }) => {
    const u = Math.min(sample.width - 1, Math.floor((x / w) * sample.width)), v = Math.min(sample.height - 1, Math.floor((y / h) * sample.height));
    return sample.data[(v * sample.width + u) * 4]! >= 128;
  });
}

/** Healing ▸ Find Specks: rings every speck of dust on the photo and cleans them in one step. */
export function FindSpecks(props: FindSpecksProps) {
  const target = useFindOverlayTarget(props.editIsActive, COPY, closeFindSpecks);
  return target !== null ? <FindSpecksOverlay {...props} target={target} /> : null;
}

function FindSpecksOverlay({
  barClassName, commitLayerTileCommand, compositorRef, dirtyRef, editIsActive, showToast, spacePressedRef, target,
}: FindSpecksProps & { readonly target: FindOverlayTarget | string }) {
  const viewport = useEditorStore((state) => state.viewport);
  const canvasWidth = useEditorStore((state) => state.canvasSize.width);
  const [phase, setPhase] = useState<Phase>(() => (typeof target === 'string' ? { kind: 'stopped', reason: target } : { kind: 'looking' }));
  const [finds, setFinds] = useState<readonly SpeckFind[]>([]);
  const [busyAreas, setBusyAreas] = useState(0);
  const [amount, setAmount] = useState(USUAL_SPECK_AMOUNT);
  const [leftOut, setLeftOut] = useState<ReadonlySet<SpeckFind>>(() => new Set());
  const [pointed, setPointed] = useState<SpeckFind | null>(null);
  const [pointedByKeyboard, setPointedByKeyboard] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const loupeRef = useRef<HTMLDivElement>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement>(null);
  const work = useRef<AbortController | null>(null);

  useFindOverlayFocus(overlayRef, 'data-find-specks');

  useEffect(() => {
    if (typeof target === 'string') return undefined;
    const { layer } = target;
    const controller = new AbortController();
    work.current = controller;
    const look = async () => {
      const compositor = compositorRef.current;
      const pixels = compositor && await readLayerPixelsSrgb(compositor, layer, controller.signal);
      if (controller.signal.aborted) return;
      if (!compositor || !pixels) { setPhase({ kind: 'stopped', reason: COPY.unreadable }); return; }
      // "No specks found" on an empty work layer would pass for an answer about the photo under it.
      if (layerPixelsAreEmpty(pixels)) { setPhase({ kind: 'stopped', reason: COPY.empty }); return; }
      const { w: width, h: height } = layerSourceSize(layer);
      const search = await searchForSpecks(width, height, pixels.buffer, controller.signal);
      if (!search) return;
      const inReach = search.finds.filter((find) => speckIsInReach(find, layer, target.document, target.document.selection ?? null));
      // Reading order, so the arrow keys go across the photo and not from the plainest to the faintest.
      const rowHeight = Math.max(1, height / 12);
      const inOrder = [...hideMasked(inReach, compositor, layer)]
        .sort((a, b) => Math.floor(a.y / rowHeight) - Math.floor(b.y / rowHeight) || a.x - b.x);
      setFinds(inOrder);
      setBusyAreas(search.busyAreas.filter((area) => areaIsInReach(area, layer, target.document.selection ?? null)).length);
      setPhase({ kind: 'found' });
    };
    look().catch(() => { if (!controller.signal.aborted) setPhase({ kind: 'stopped', reason: COPY.failed }); });
    return () => controller.abort();
  }, [compositorRef, target]);
  useEffect(() => () => work.current?.abort(), []);

  const layer = typeof target === 'string' ? null : target.layer;
  const least = leastSpeckScore(amount);
  const shown = useMemo(() => finds.filter((find) => find.score >= least), [finds, least]);
  const kept = useMemo(() => shown.filter((find) => !leftOut.has(find)), [leftOut, shown]);
  const rings = useMemo(() => (layer ? shown.map((find) => speckRingPath(find, layer, viewport.zoom)) : []), [layer, shown, viewport.zoom]);
  const ready = phase.kind === 'found';

  const toggle = (find: SpeckFind) => {
    const next = new Set(leftOut);
    if (!next.delete(find)) next.add(find);
    setLeftOut(next);
  };

  /** Draws the speck and what is round it, larger, and seats the glass at a point of the overlay. */
  const point = (find: SpeckFind | null, at?: { x: number; y: number }, byKeyboard = false) => {
    const loupe = loupeRef.current, canvas = loupeCanvasRef.current;
    if (find !== pointed) setPointed(find);
    if (find !== null && byKeyboard !== pointedByKeyboard) setPointedByKeyboard(byKeyboard);
    if (!find || !layer || !loupe || !canvas) { hidePointerReadout(loupe); return; }
    if (find !== pointed) {
      const { w, h } = layerSourceSize(layer);
      const side = Math.min(w, h, Math.max(36, Math.round(find.halfLength * 3.2)));
      const x = Math.max(0, Math.min(w - side, Math.round(find.x - side / 2))), y = Math.max(0, Math.min(h - side, Math.round(find.y - side / 2)));
      const pixels = compositorRef.current?.readLayerRegionPixelsSrgb(healReadableLayer(layer), { x, y, w: side, h: side });
      const context = canvas.getContext('2d');
      if (!pixels || !context) { hidePointerReadout(loupe); return; }
      canvas.width = side;
      canvas.height = side;
      context.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), side, side), 0, 0);
    }
    if (at) placeBesidePointer(loupe, at);
  };

  const clean = async () => {
    if (typeof target === 'string' || !ready || kept.length === 0) return;
    const compositor = compositorRef.current;
    if (!compositor) return;
    point(null);
    // The pressed button goes inert, and Escape must still find someone to stop this.
    overlayRef.current?.focus({ preventScroll: true });
    const controller = new AbortController();
    work.current = controller;
    setPhase({ kind: 'cleaning', fraction: 0 });
    const giveUp = (reason: string) => { showToast(reason, 'error'); setPhase({ kind: 'found' }); };
    const size = layerSourceSize(target.layer), readable = healReadableLayer(target.layer);
    try {
      const jobs = [];
      for (const plan of planSpeckPatches(kept, size.w, size.h)) {
        const pixels = compositor.readLayerRegionPixelsSrgb(readable, plan.surround);
        if (!pixels) { giveUp(COPY.unreadable); return; }
        jobs.push({ plan, surround: pixels.data });
        if (jobs.length % 16 === 0) await breathe();
        if (controller.signal.aborted) return;
      }
      const filled = await fillSpecks(jobs, finds, controller.signal, (fraction) => setPhase({ kind: 'cleaning', fraction }));
      if (!filled) return;
      const patches = jobs.flatMap(({ plan, surround }, index): CleanedPatch[] => {
        const after = filled[index];
        if (!after) return [];
        const { rect, surround: from } = plan;
        const before = new Uint8Array(rect.w * rect.h * 4);
        for (let y = 0; y < rect.h; y += 1) {
          const start = ((rect.y - from.y + y) * from.w + rect.x - from.x) * 4;
          before.set(surround.subarray(start, start + rect.w * 4), y * rect.w * 4);
        }
        return [{ plan, before, after }];
      });
      if (patches.length === 0) { giveUp(COPY.notCleaned); return; }
      // A mark with nothing opaque round it had to stay; the notice counts only what went.
      const cleaned = kept.filter(({ x, y }) => patches.some(({ plan: { rect } }) => x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h));
      commitFindOverlayPatches(
        patches.map(({ plan, before, after }) => ({ rect: plan.rect, mask: plan.mask, before, after })),
        {
          target, compositor, compositorRef, dirtyRef, editIsActive, commitLayerTileCommand, showToast,
          tileSize: 64, historyLabel: COPY.history, changedCopy: COPY.changed, doneCopy: COPY.done(cleaned.length),
          onDone: closeFindSpecks, onAbortClose: closeFindSpecks,
        },
      );
    } catch {
      dirtyRef.current = true;
      if (!controller.signal.aborted) giveUp(COPY.notCleaned);
    }
  };

  const stop = () => {
    work.current?.abort();
    if (phase.kind === 'cleaning') setPhase({ kind: 'found' });
    else closeFindSpecks();
  };
  useFindOverlayEscape(stop);

  const localPoint = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const findUnder = ({ x, y }: { x: number; y: number }) => (layer && ready
    ? shown[speckAt(shown, { x: (x - viewport.panX) / viewport.zoom, y: (y - viewport.panY) / viewport.zoom }, layer, viewport.zoom)] ?? null : null);
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    // The active tool's own hover has no business under the rings. A pan still passes.
    if (event.buttons !== 0) { point(null); return; }
    event.stopPropagation();
    const at = localPoint(event);
    point(findUnder(at), at);
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || spacePressedRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true });
    const find = findUnder(localPoint(event));
    if (find) toggle(find);
  };

  const step = (by: number) => {
    if (!layer || shown.length === 0) return;
    const find = shown[((pointed ? shown.indexOf(pointed) : by > 0 ? -1 : 0) + by + shown.length) % shown.length]!;
    point(find, panOverlayPointIntoView(layer, find, overlayRef.current), true);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const command = event.metaKey || event.ctrlKey;
    // Space pans and Cmd with + − 0 1 zooms as ever; every other key would act on the photo under the rings.
    if (shouldPassFindOverlayKey(event)) return;
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); stop(); return; }
    // The bar's own controls keep their keys: arrows move the slider, Enter presses a button.
    if (event.target !== overlayRef.current) return;
    if (event.key === 'Enter') { event.preventDefault(); if (!event.repeat) void clean(); return; }
    if (ready && /^Arrow/u.test(event.key)) { event.preventDefault(); step(event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1); return; }
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); if (pointed && ready) toggle(pointed); return; }
    if (command) event.preventDefault();
  };

  const out = shown.length - kept.length;
  const status = phase.kind === 'looking' ? COPY.looking : phase.kind === 'stopped' ? phase.reason
    : phase.kind === 'cleaning' ? COPY.cleaning
      : shown.length === 0 ? COPY.none(typeof target !== 'string' && Boolean(target.document.selection?.bounds)) : COPY.found(kept.length);
  const busy = phase.kind === 'looking' || phase.kind === 'cleaning';

  return (
    <>
      <div
        aria-label={COPY.instructions}
        className="absolute inset-0 z-[9] touch-none overflow-hidden outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--accent-hover)]"
        data-find-specks="rings"
        onDoubleClick={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerLeave={() => point(null)}
        onPointerMove={onPointerMove}
        ref={overlayRef}
        role="group"
        style={{ cursor: pointed ? 'pointer' : 'default' }}
        tabIndex={0}
      >
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full animate-fade-in overflow-visible" fill="none" key={ready ? 'found' : 'none'}>
          <g transform={`matrix(${viewport.zoom} 0 0 ${viewport.zoom} ${viewport.panX} ${viewport.panY})`}>
            {phase.kind === 'found' || phase.kind === 'cleaning' ? shown.map((find, index) => {
              const taken = !leftOut.has(find), d = rings[index], active = find === pointed;
              return (
                <g data-speck-ring={taken ? 'kept' : 'left-out'} key={`${find.x},${find.y}`} opacity={taken || active ? 1 : 0.7}>
                  <path d={d} stroke="var(--canvas-ink-casing)" strokeWidth={active ? 4.5 : 2.5} vectorEffect="non-scaling-stroke" />
                  <path d={d} stroke={active ? 'var(--door)' : 'var(--canvas-ink)'} strokeDasharray={taken ? undefined : '2 3'}
                    strokeWidth={active ? 2.5 : 1.25} vectorEffect="non-scaling-stroke" />
                </g>
              );
            }) : null}
          </g>
        </svg>
        <div
          className="pointer-events-none absolute left-0 top-0 z-page flex-col items-center gap-1.5 rounded-floating border border-hairline bg-panel p-2 text-[11px] leading-4 text-secondary shadow-floating [&:not([hidden])]:flex"
          data-find-specks-loupe=""
          hidden
          ref={loupeRef}
        >
          <span className="relative block overflow-hidden rounded-full" style={{ height: LOUPE_PX, width: LOUPE_PX }}>
            <canvas className="block h-full w-full" ref={loupeCanvasRef} />
            <span className="absolute inset-0 rounded-full border border-strong" />
          </span>
          <span className="w-32 text-center">
            {pointed && leftOut.has(pointed) ? (pointedByKeyboard ? COPY.takeKey : COPY.take) : (pointedByKeyboard ? COPY.leaveKey : COPY.leave)}
          </span>
        </div>
      </div>
      <FindOverlayBar
        actionDisabled={!ready || kept.length === 0}
        actionLabel={(ready && finds.length > 0) || phase.kind === 'cleaning' ? COPY.clean(kept.length) : null}
        busy={busy}
        cancelLabel={COPY.cancel}
        className={barClassName}
        dataAttr="data-find-specks"
        extra={ready && busyAreas > 0 && canvasWidth >= 720 ? (
          <Tooltip content={COPY.busyAreas(busyAreas)} side="top">
            <span className="shrink-0 whitespace-nowrap text-[11px] text-secondary">{`· ${COPY.busyAreasShort(busyAreas)}`}</span>
          </Tooltip>
        ) : null}
        leftOutText={ready && out > 0 ? COPY.leftOut(out) : null}
        onAction={() => void clean()}
        onCancel={stop}
        onKeyDown={onKeyDown}
        progress={phase.kind === 'cleaning' ? phase.fraction : null}
        slider={ready && finds.length > 0 ? {
          defaultValue: USUAL_SPECK_AMOUNT, high: COPY.many, label: COPY.slider, low: COPY.few,
          onChange: (next) => { point(null); setAmount(next); }, tooltip: COPY.sliderTooltip, value: amount, valueText: COPY.found(shown.length),
        } : null}
        srStatus={ready && pointed ? COPY.at(shown.indexOf(pointed) + 1, shown.length, !leftOut.has(pointed)) : null}
        status={status}
      />
    </>
  );
}
