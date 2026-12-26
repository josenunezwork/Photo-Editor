import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react';
import { Eye, Grid3x3, Undo2 } from 'lucide-react';

import type { DraftThumbnailSampler, ReadbackPixels } from '@/engine/Compositor';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { closeChooseByEye, useChooseByEyeDialog } from '@/lib/shell/chooseByEyeState';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { flushPendingRasterCommit, hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { graphicsCaughtUp } from '@/ui/canvas/hooks/graphicsCaughtUp';
import { useBeforePress } from '@/ui/hooks/useBeforePress';
import { Dialog, Switch, Tooltip } from '@/ui/primitives';
import { BEFORE_COPY, BeforePill } from '@/ui/primitives/beforeCompare';
import { BUSY_REFUSED_CLASS, busyRefusal } from '@/ui/primitives/busyRefusal';
import { BUTTON_GHOST, BUTTON_TOGGLE } from '@/ui/primitives/buttonStyles';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';

import { CHOOSE_BY_EYE_COPY as COPY } from './chooseByEyeCopy';
import { documentWith, layersFor, LESS, MORE, stepped, stepsFor, UNCHANGED, type Choice, type Steps, type Way, type WayId } from './chooseByEyeMath';

/** The long edge of the photo in the middle, and of the versions round it: one sampler avoids compiling a second renderer, while side tiles are shrunk before keeping or drawing them. */
const LARGE = 1280, SMALL = 320;
/** A photo whose tab has just come to the front cannot be read at once. */
const TRIES = 40, AGAIN_MS = 250;
const TILE = '[data-way]';

/** Fast 4-tap area shrink so side tiles and tone statistics stay at SMALL without a second Compositor. */
function shrink(picture: ReadbackPixels, maxEdge: number): ReadbackPixels {
  const { width, height, data } = picture;
  const edge = Math.max(width, height);
  if (edge <= maxEdge) return picture;
  const scale = maxEdge / edge;
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(w * h * 4);
  const rx = width / w, ry = height / h;
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.min(height - 1, Math.floor((y + 0.25) * ry)) * width;
    const y1 = Math.min(height - 1, Math.floor((y + 0.75) * ry)) * width;
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.min(width - 1, Math.floor((x + 0.25) * rx));
      const x1 = Math.min(width - 1, Math.floor((x + 0.75) * rx));
      const a = (y0 + x0) * 4, b = (y0 + x1) * 4, c = (y1 + x0) * 4, d = (y1 + x1) * 4;
      const to = (row + x) * 4;
      out[to] = (data[a]! + data[b]! + data[c]! + data[d]! + 2) >> 2;
      out[to + 1] = (data[a + 1]! + data[b + 1]! + data[c + 1]! + data[d + 1]! + 2) >> 2;
      out[to + 2] = (data[a + 2]! + data[b + 2]! + data[c + 2]! + data[d + 2]! + 2) >> 2;
      out[to + 3] = (data[a + 3]! + data[b + 3]! + data[c + 3]! + data[d + 3]! + 2) >> 2;
    }
  }
  return { width: w, height: h, data: out };
}

interface PhotoInHand {
  readonly document: Document;
  readonly original: ReadbackPixels;
  readonly small: ReadbackPixels;
  readonly steps: Steps;
  /** The photo with a choice on it, through the renderer of the canvas: it looks here as it will look there. */
  readonly draw: (choice: Choice, signal: AbortSignal) => Promise<ReadbackPixels | null>;
}

const sample = async (sampler: DraftThumbnailSampler, document: Document, signal: AbortSignal): Promise<ReadbackPixels | null> =>
  (sampler.sampleAsync ? sampler.sampleAsync(document, signal) : sampler.sample(document));

const seenWith = (document: Document, choice: Choice, steps: Steps): Document =>
  ({ ...documentWith(document, layersFor(document, choice, steps, (type) => `choose-by-eye-${type}`)), revision: nextTransientRenderRevision(0) });

/** Undefined while the photo is being read, null when it could not be. */
function usePhotoInHand(): PhotoInHand | null | undefined {
  const [photo, setPhoto] = useState<PhotoInHand | null>();
  useEffect(() => {
    const stop = new AbortController(), { signal } = stop;
    let letGo = () => {};
    const read = async (): Promise<PhotoInHand | null> => {
      flushPendingRasterCommit();
      const opened = useEditorStore.getState().document;
      if (opened) await awaitPendingFullResolutionUpgrade(opened.id);
      for (let tries = 0; tries < TRIES && !signal.aborted; tries += 1) {
        const { document } = useEditorStore.getState(), compositor = shopReadyPort()?.renderer();
        if (document && compositor) {
          await graphicsCaughtUp(compositor, signal);
          if (signal.aborted) return null;
          // One sampler reuses Compositor's cached child instead of compiling a second WebGL2 renderer on the main thread.
          const sampler = compositor.createDraftThumbnailSampler(document, LARGE);
          letGo = () => { sampler?.dispose(); };
          const original = sampler && await sample(sampler, document, signal);
          if (original) {
            const small = shrink(original, SMALL);
            const steps = stepsFor(small);
            return { document, original, small, steps, draw: (choice, stopped) => sample(sampler, seenWith(document, choice, steps), stopped) };
          }
          letGo();
        }
        await new Promise((again) => { window.setTimeout(again, AGAIN_MS); });
      }
      return null;
    };
    void read().catch(() => null).then((done) => { if (!signal.aborted) setPhoto(done); });
    return () => { stop.abort(); letGo(); };
  }, []);
  return photo;
}

const FRAME = 'relative block overflow-hidden bg-inset after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:shadow-[inset_0_0_0_1px_var(--tile-edge)]';

/** Draws at the size it is seen: a canvas the browser has to shrink loses its fine detail. */
function Picture({ picture }: Readonly<{ picture: ReadbackPixels }>) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = canvasRef.current, context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const { height, width } = picture, full = new OffscreenCanvas(width, height);
    full.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(picture.data), width, height), 0, 0);
    canvas.width = Math.min(width, Math.max(1, Math.round(canvas.clientWidth * window.devicePixelRatio)));
    canvas.height = Math.max(1, Math.round(canvas.width * height / width));
    context.imageSmoothingQuality = 'high';
    context.drawImage(full, 0, 0, canvas.width, canvas.height);
  }, [picture]);
  return <><span className="checkerboard absolute inset-px" /><canvas aria-hidden="true" className="absolute inset-0 h-full w-full" ref={canvasRef} /></>;
}

/** The nearest tile the way the arrow points. */
function tileToward(tiles: readonly HTMLElement[], from: HTMLElement, key: string): HTMLElement | undefined {
  const here = from.getBoundingClientRect(), isSideways = key === 'ArrowLeft' || key === 'ArrowRight', sign = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1;
  return tiles.map((tile) => {
    const { left, top } = tile.getBoundingClientRect(), right = left - here.left, down = top - here.top;
    return { ahead: sign * (isSideways ? right : down), aside: Math.abs(isSideways ? down : right), tile };
  }).filter(({ ahead }) => ahead > 1).sort((a, b) => a.ahead + 4 * a.aside - b.ahead - 4 * b.aside)[0]?.tile;
}

function ChooseByEye() {
  const photo = usePhotoInHand();
  const size = useEditorStore((state) => state.document);
  const [choices, setChoices] = useState<readonly Choice[]>([UNCHANGED]);
  const [isFine, setIsFine] = useState(false);
  const [chosen, setChosen] = useState<ReadbackPixels | null>(null);
  const [versions, setVersions] = useState<ReadonlyMap<WayId, ReadbackPixels | null>>(new Map());
  const [showsBefore, setShowsBefore] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const groupRef = useRef<HTMLDivElement>(null), middleRef = useRef<HTMLDivElement>(null);
  const choice = choices.at(-1)!, step = isFine ? 0.5 : 1;

  const isUnchanged = Object.values(choice).every((taken) => taken === 0);

  useEffect(() => {
    if (!photo) return undefined;
    const stop = new AbortController(), { signal } = stop;
    const show = async () => {
      const large = isUnchanged ? photo.original : await photo.draw(choice, signal);
      if (signal.aborted) return;
      setChosen(large);
      const fallbackTile = isUnchanged ? photo.small : (large && shrink(large, SMALL));
      // Draw and commit one shrunk tile at a time so one shared sampler never contends with itself and React never copies 8 large canvases in one frame.
      for (const way of [...LESS, ...MORE]) {
        if (signal.aborted) return;
        const target = stepped(choice, way, step, photo.steps);
        const drawn = target ? await photo.draw(target, signal) : null;
        if (signal.aborted) return;
        const tile = target ? (drawn && shrink(drawn, SMALL)) : fallbackTile;
        setVersions((prev) => {
          const next = new Map(prev);
          next.set(way.id, tile);
          return next;
        });
      }
    };
    void show().catch(() => { if (!signal.aborted) setProblem(COPY.unread); });
    return () => stop.abort();
  }, [choice, isUnchanged, photo, step]);

  const choose = (way: Way) => {
    const next = photo && stepped(choice, way, step, photo.steps);
    if (!next) return;
    setProblem(null);
    setShowsBefore(false);
    setChoices([...choices, next]);
  };
  const goBack = () => { if (choices.length > 1) { setShowsBefore(false); setChoices(choices.slice(0, -1)); } };
  const apply = () => {
    if (!photo) return;
    if (shopReadyPort()?.editIsActive() || hasPendingRasterCommit()) { setProblem(COPY.busy); return; }
    const { commitDocumentChange, document } = useEditorStore.getState();
    const after = documentWith(photo.document, layersFor(photo.document, choice, photo.steps));
    if (document !== photo.document || !commitDocumentChange(COPY.title, photo.document, after)) { setProblem(COPY.changed); return; }
    shopReadyPort()?.markDirty();
    closeChooseByEye();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const isUndo = event.key.toLowerCase() === 'z' && (event.metaKey || event.ctrlKey) && !event.shiftKey;
    if (event.key === 'Backspace' || isUndo) { event.preventDefault(); goBack(); return; }
    // From the photo in the middle the arrows reach the versions on either side of it.
    const from = event.target === groupRef.current ? middleRef.current : (event.target as HTMLElement).closest<HTMLElement>(TILE);
    if (!from || !event.key.startsWith('Arrow') || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    tileToward([...event.currentTarget.querySelectorAll<HTMLElement>(TILE)], from, event.key)?.focus();
  };

  const beforePress = useBeforePress({ showing: showsBefore, onChange: setShowsBefore });
  const shape = size ? size.width / size.height : 1.5, isTall = shape < 0.9, hasChosen = Object.values(choice).some((taken) => taken !== 0);
  const middle = showsBefore ? photo?.original : chosen;
  const refusal = photo === null ? COPY.unread : problem;
  const isReading = photo === undefined || (photo !== null && versions.size === 0);

  const tile = (way: Way, index: number) => {
    const picture = versions.get(way.id), isOver = photo ? !stepped(choice, way, step, photo.steps) : photo === null;
    return <Tooltip content={!photo || !isOver ? '' : way.axis === 'color' && !photo.steps.hasColor ? COPY.noColor : COPY.end} key={way.id}>
      <button aria-disabled={isOver || undefined} className={`${choiceCard(false)} block min-w-[92px] rounded p-1 pb-0.5 ${isOver ? 'cursor-not-allowed opacity-dim' : ''}`}
        data-way={way.id} onClick={() => choose(way)} type="button">
        <span aria-hidden="true" className={`${FRAME} mx-auto rounded-[3px]`} style={{ aspectRatio: shape, width: 'var(--tile)' }}>
          {picture ? <Picture picture={picture} /> : refusal ? null : <SkeletonSheen index={index} />}
        </span>
        <span className="block truncate pt-1 text-center text-[12px] leading-4 text-primary">{COPY.ways[way.id]}</span>
      </button>
    </Tooltip>;
  };
  const side = (ways: readonly Way[]) => <div className={`grid shrink-0 gap-2 ${isTall ? 'grid-cols-2' : 'grid-cols-1'}`}>{ways.map(tile)}</div>;

  return <Dialog
    footer={<>
      <span className="mr-auto self-center text-[12px] leading-4">{refusal ? <span className="text-danger" role="alert">{refusal}</span> : isReading ? <span className="text-secondary">{COPY.reading}</span> : null}</span>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={closeChooseByEye} type="button">{COPY.cancel}</button>
      <button className={`${DIALOG_SUBMIT_BUTTON_CLASS} ${BUSY_REFUSED_CLASS}`} type="button" {...busyRefusal(!hasChosen, apply, hasChosen ? undefined : COPY.nothingChosen)}>{COPY.apply}</button>
    </>}
    icon={Grid3x3} initialFocusRef={groupRef as RefObject<HTMLElement>} onOpenChange={(next) => { if (!next) closeChooseByEye(); }} open subtitle={COPY.hint}
    surfaceWidthClass="w-[min(1120px,calc(100vw-24px))]" title={COPY.title} tone="tool">
    <div aria-label={COPY.versions} className="flex items-center justify-center gap-5 outline-none" onKeyDown={onKeyDown} ref={groupRef} role="group" tabIndex={-1}
      style={{ '--shape': shape, '--tile': isTall ? 'min(116px, calc(((100vh - 236px) / 2 - 32px) * var(--shape)))' : 'min(152px, calc(((100vh - 236px) / 4 - 32px) * var(--shape)))' } as CSSProperties}>
      {side(LESS)}
      <div className="flex min-w-0 flex-1 flex-col items-center gap-3">
        <div className={`${FRAME} rounded-[4px]`} data-middle="" ref={middleRef} style={{ aspectRatio: shape, width: 'min(100%, calc((100vh - 248px) * var(--shape)))' }}>
          {middle ? <Picture picture={middle} /> : refusal ? null : <SkeletonSheen />}
          {showsBefore ? <BeforePill className="left-3 top-3" /> : null}
        </div>
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
          <Tooltip content={showsBefore ? BEFORE_COPY.backTip : BEFORE_COPY.tip}>
            <button aria-disabled={!hasChosen || undefined} aria-pressed={showsBefore} className={`${BUTTON_TOGGLE} select-none`} type="button" {...(hasChosen ? beforePress : {})}>
              <Eye aria-hidden="true" className="h-3.5 w-3.5" />{BEFORE_COPY.before}
            </button>
          </Tooltip>
          <button className={`${BUTTON_GHOST} ${BUSY_REFUSED_CLASS}`} type="button" {...busyRefusal(choices.length < 2, goBack)}><Undo2 aria-hidden="true" className="h-3.5 w-3.5" />{COPY.stepBack}</button>
          <Switch checked={isFine} label={COPY.smallerSteps} onChange={(event) => setIsFine(event.target.checked)} />
        </div>
        <p className="sr-only" role="status">{photo === undefined ? COPY.reading : photo ? COPY.now(layersFor(photo.document, choice, photo.steps).map(({ name }) => name).join(', ')) : ''}</p>
      </div>
      {side(MORE)}
    </div>
  </Dialog>;
}

export function ChooseByEyeDialog() {
  return useChooseByEyeDialog((state) => state.open) ? <ChooseByEye /> : null;
}
