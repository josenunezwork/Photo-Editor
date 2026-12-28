import { readHandPlan, type HandPlan, type HandStroke } from '@/lib/hand/contract';
import { LOOK_EDGE, type HandLook } from '@/lib/hand/look';
import type { HandPatch } from '@/lib/hand/patch';
import type { HandReport, HandWork } from '@/lib/hand/play';
import { outsideStroke, planPlaces } from '@/lib/hand/readPlaces';
import type { HandCover, HandRect } from '@/lib/hand/shape';
import type { HandPhoto, HandPoint } from '@/lib/hand/snapPath';
import { piecesOf } from '@/lib/hand/strokePieces';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import type { Compositor } from '@/engine/Compositor';
import type { TransientDocumentPreviewActionResult, TransientDocumentPreviewClearReason, TransientDocumentPreviewPresentation, TransientDocumentPreviewRequest } from '@/lib/shell/transientDocumentPreview';
import { replaceLayers, setDocumentSelection, type Document } from '@/model/Document';
import { isCompositeChannelView } from '@/model/EditorValueTypes';
import { createGroupLayer, createId, createRasterLayer, type Layer } from '@/model/Layer';
import { createSelectionFromNormalizedMask, selectionValueAt, type Selection } from '@/model/Selection';
import { commandPublishedForWitness, useEditorStore } from '@/state/editorStore';
import { prefersReducedMotionNow } from '@/ui/hooks/usePrefersReducedMotion';
import type { HandCanvasPorts } from './handCanvasPorts';

/**
 * A program's strokes on the open photo. They arrive as a draft over the photo: every stroke is a small layer of its own,
 * in one group. Nothing is written before the person keeps it, and then it is one step in History. A plan that selects
 * shows what it selects under a red veil, and becomes the photo's selection.
 */
export interface HandCanvasCopy {
  /** Name of the group and of the step in History. */
  readonly name: string;
  readonly strokeName: (stroke: HandStroke, index: number) => string;
  readonly presentation: TransientDocumentPreviewPresentation;
}

/** What the canvas lends: the photo's pixels, and a draft drawn over it. */
export interface HandCanvasPort {
  readonly renderer: Pick<Compositor, 'readCompositeRegionPixelsSrgbAsync' | 'captureCompositeSampleAsync' | 'isContextLost'>;
  readonly preview: (request: TransientDocumentPreviewRequest) => TransientDocumentPreviewActionResult;
  readonly awaitDisplayed: (ownerToken: string, leaseToken: string) => Promise<boolean>;
}

export type HandAnswerOnCanvas = { readonly wrong: string } | { readonly reports: readonly HandReport[]; readonly shown: boolean; readonly fillModelMissing?: boolean };

/** A draft put aside, so that an earlier and better one can come back without playing it again. */
export interface HandCanvasDraft { readonly plan: HandPlan; readonly works: readonly HandWork[]; readonly strengths: readonly number[] }

/** How strong the mark of a selected place is over the photo. */
const VEIL = 0.5;
/** New strokes go onto the photo in steps of so many milliseconds: a stroke in at least the first number of them and at most the second, or the third where it comes up softly; all strokes together in no more than the last. */
const STEP = 28, LEAST_STEPS = 3, STEPS = 24, SOFT_STEPS = 12, ALL_STEPS = 64;
/** So many steps pass before the next stroke begins: a hand has to get there. */
const REST = 2;
/** More than so many bytes of strokes are shown at once: their pieces take as much memory again. */
const MOST_CUT = 64 * 1024 * 1024;

/** Always prefer chunked async GPU uploads when available so even small `arrive()` pieces never trigger a sync GPU readback stall. */
const ASYNC_INSTALL_PIXELS = 0;
/** Large composite reads are split into horizontal strips so Compositor's zero-alpha pass never stalls the main thread > 50 ms. */
const READ_STRIP_PIXELS = 1_200_000;
/** Patches larger than this fade in smoothly on their already-installed layer instead of cutting and uploading extra piece textures in `arrive()`. */
const MOST_PIECE_PIXELS = 1_500_000;

/** Yields one macrotask without `setTimeout`'s 4 ms nesting clamp so strip loops stay fast and never block the page. */
const yieldTurn = (): Promise<void> => new Promise((resolve) => {
  const ch = new MessageChannel();
  ch.port1.onmessage = () => resolve();
  ch.port2.postMessage(0);
});

/** One stroke as a layer. All of them stay with the renderer while the draft is there: a new strength needs no new pixels. */
interface StrokeLayer { readonly layer: Layer; readonly patch: HandPatch; readonly index: number; readonly share?: number }

const moved = <T extends HandPoint>(p: T, dx: number, dy: number): T => ({ ...p, x: p.x + dx, y: p.y + dy });

/** The same plan for a picture that begins `dx`, `dy` further left and up. */
function shifted(plan: HandPlan, dx: number, dy: number): HandPlan {
  return { ...plan, strokes: plan.strokes.map((s) => ({ ...s, path: s.path.map((p) => moved(p, dx, dy)), thing: s.thing.map((p) => moved(p, dx, dy)), to: s.to.map((p) => moved(p, dx, dy)), from: s.from && moved(s.from, dx, dy) })) };
}
const lengthOf = (path: readonly HandPoint[]): number => path.reduce((sum, p, i) => sum + (i ? Math.hypot(p.x - path[i - 1]!.x, p.y - path[i - 1]!.y) : 0), 0);
const movedCover = ({ rect, data }: HandCover, dx: number, dy: number): HandCover => ({ rect: { ...rect, x: rect.x + dx, y: rect.y + dy }, data });

/** Clips a stroke's patch to the active selection by multiplying each pixel's alpha with selection coverage. */
function clipToSelection(patch: HandPatch, selection: Selection): HandPatch | null {
  const { rect, data } = patch, { bounds } = selection;
  if (!bounds || rect.x + rect.w <= bounds.x || rect.y + rect.h <= bounds.y || rect.x >= bounds.x + bounds.w || rect.y >= bounds.y + bounds.h) return null;
  let any = false;
  for (let y = 0; y < rect.h; y += 1) {
    for (let x = 0; x < rect.w; x += 1) {
      const at = (y * rect.w + x) * 4, alpha = data[at + 3]!;
      if (alpha === 0) continue;
      const next = Math.round(alpha * selectionValueAt(selection, rect.x + x, rect.y + y));
      data[at + 3] = next;
      if (next > 0) any = true;
      else { data[at] = 0; data[at + 1] = 0; data[at + 2] = 0; }
    }
  }
  return any ? patch : null;
}

export function openHandCanvas(port: HandCanvasPort, copy: HandCanvasCopy, ports: HandCanvasPorts, onLost: (reason: TransientDocumentPreviewClearReason) => void) {
  const initial = useEditorStore.getState(), { document, resourceBridge: bridge, history } = initial;
  if (!document || !bridge?.installLayerPixelsChecked) return null;
  const ownerToken = createId('hand');
  const group = createGroupLayer({ name: copy.name, width: document.width, height: document.height, collapsed: true });
  let plan: HandPlan | null = null, works: readonly HandWork[] = [], strengths: readonly number[] = [];
  /** The layers the renderer holds now; which showing of them is the last; and whether it is on the canvas. */
  let held: readonly StrokeLayer[] = [], showing: object | null = null, lease: string | null = null, displayed = false;
  /** The pieces of new strokes that lie on the photo so far, while these go on one after the other. */
  let arriving: readonly StrokeLayer[] | null = null;

  const current = () => {
    const live = useEditorStore.getState();
    return live.document === document && live.history === history && live.resourceBridge === bridge && !live.quickMaskActive
      && !live.automationDocumentIsolationActive && !live.automationIsolationQuarantine && !live.studioPublicationTransitionQuarantine
      && isCompositeChannelView(live.channelView) && !port.renderer.isContextLost();
  };
  const read = async (of: Document, rect: HandRect, signal: AbortSignal): Promise<HandPhoto | null> => {
    try {
      if (!current()) return null;
      if (rect.w * rect.h <= READ_STRIP_PIXELS) {
        const data = (await port.renderer.readCompositeRegionPixelsSrgbAsync(of, rect, signal))?.data;
        return data && current() ? { width: rect.w, height: rect.h, data } : null;
      }
      const stripH = Math.max(128, Math.floor(READ_STRIP_PIXELS / Math.max(1, rect.w)));
      const out = new Uint8ClampedArray(rect.w * rect.h * 4);
      for (let y = 0; y < rect.h; y += stripH) {
        if (signal.aborted || !current()) return null;
        const h = Math.min(stripH, rect.h - y);
        const part = await port.renderer.readCompositeRegionPixelsSrgbAsync(of, { x: rect.x, y: rect.y + y, w: rect.w, h }, signal);
        if (!part || !current()) return null;
        out.set(part.data, y * rect.w * 4);
        if (y + h < rect.h) await yieldTurn();
      }
      return { width: rect.w, height: rect.h, data: out };
    } catch { return null; }
  };
  /** A close-up of the photo, or of the draft over it. The whole of a large photo comes from the graphics card already small. */
  async function picture(of: Document, box: HandRect | undefined, signal: AbortSignal): Promise<HandLook | null> {
    const { width, height } = document!, x = Math.round(Math.min(width - 1, Math.max(0, box?.x ?? 0))), y = Math.round(Math.min(height - 1, Math.max(0, box?.y ?? 0)));
    const rect = { x, y, w: Math.max(1, Math.round(Math.min(width - x, box?.w ?? width))), h: Math.max(1, Math.round(Math.min(height - y, box?.h ?? height))) };
    if (rect.w === width && rect.h === height && Math.max(width, height) > LOOK_EDGE) {
      const small = current() ? await port.renderer.captureCompositeSampleAsync(of, LOOK_EDGE, signal, undefined, true).catch(() => null) : null;
      return small && current() ? { seen: { box: [0, 0, width, height], size: [small.width, small.height] }, pixels: new Uint8ClampedArray(small.data) } : null;
    }
    const photo = await read(of, rect, signal), look = photo && await ports.look(photo, signal);
    return look && { ...look, seen: { ...look.seen, box: [rect.x, rect.y, rect.w, rect.h] } };
  }

  const install = (entries: readonly StrokeLayer[]): void => {
    const target = useEditorStore.getState().resourceBridge, done: string[] = [];
    try {
      for (const { layer, patch } of entries) {
        if (!target?.installLayerPixelsChecked?.(layer, patch.rect.w, patch.rect.h, new Uint8Array(patch.data.buffer, patch.data.byteOffset, patch.data.byteLength))) throw new Error('hand-layer-refused');
        done.push(layer.id);
      }
    } catch (error) { for (const id of done) target?.disposeLayer(id); throw error; }
  };
  const installAsync = async (entries: readonly StrokeLayer[], signal?: AbortSignal): Promise<void> => {
    const target = useEditorStore.getState().resourceBridge, done: string[] = [];
    try {
      for (const { layer, patch } of entries) {
        const bytes = new Uint8Array(patch.data.buffer, patch.data.byteOffset, patch.data.byteLength);
        const stripRows = Math.max(128, Math.min(384, Math.floor(1_200_000 / Math.max(1, patch.rect.w))));
        const ok = target?.installLayerPixelsCheckedAsync && patch.rect.w * patch.rect.h > ASYNC_INSTALL_PIXELS
          ? await target.installLayerPixelsCheckedAsync(layer, patch.rect.w, patch.rect.h, bytes, { signal, stripRows })
          : target?.installLayerPixelsChecked?.(layer, patch.rect.w, patch.rect.h, bytes) === true;
        if (!ok) throw new Error('hand-layer-refused');
        done.push(layer.id);
      }
    } catch (error) { for (const id of done) target?.disposeLayer(id); throw error; }
  };
  const dispose = (entries: readonly StrokeLayer[]): void => { for (const { layer } of entries) useEditorStore.getState().resourceBridge?.disposeLayer(layer.id); };
  const bytesOf = (entries: readonly StrokeLayer[]) => entries.reduce((sum, { patch }) => sum + patch.data.byteLength, 0);
  const selects = () => plan?.strokes[0]?.tool === 'select';
  /** Strokes that are switched off are left out. */
  const inUse = () => held.filter(({ index }) => strengths[index]! > 0);
  /** The photo with its strokes over it, each as strong as the person left it. */
  const withStrokes = (visible = true, strokes: readonly StrokeLayer[] = inUse()): Document => ({
    ...replaceLayers(document, [...document.layers, { ...group, name: copy.name, visible }, ...strokes.map(({ layer, index, share = 1 }) => ({ ...layer, opacity: strengths[index]! * share * (selects() ? VEIL : 1) }))], document.activeLayerId), revision: document.revision,
  });

  const clear = (): void => {
    const before = lease, gone = held;
    showing = null; lease = null; displayed = false; held = []; arriving = null;
    if (before) port.preview({ kind: 'clear', ownerToken, leaseToken: before });
    dispose(gone);
  };

  /** Puts the strokes on the canvas, in place of how they were shown before. */
  async function draw(visible = true): Promise<boolean> {
    if (!held.length || !current()) { displayed = false; return false; }
    const me = {}, before = showing;
    showing = me;
    const shown = port.preview({
      kind: 'show', ownerToken, sourceDocument: document!, previewDocument: withStrokes(visible, arriving ?? inUse()), affectedEffectNodeIds: [], presentation: copy.presentation,
      onCleared: (reason) => { if (showing === me) { lease = null; clear(); onLost(reason); } },
    });
    if (shown.code !== 'shown') { showing = before; displayed = false; return false; }
    lease = shown.leaseToken; displayed = false;
    const seen = await port.awaitDisplayed(ownerToken, shown.leaseToken);
    if (showing !== me) return false;
    if (!seen || !current()) { clear(); return false; }
    displayed = true;
    return true;
  }

  const layerOf = (patch: HandPatch, index: number): StrokeLayer => ({ patch, index, layer: createRasterLayer({
    name: copy.strokeName(plan!.strokes[index]!, index), width: patch.rect.w, height: patch.rect.h, offset: { x: patch.rect.x, y: patch.rect.y }, parentId: group.id,
  }) });

  /**
   * Lets new strokes go onto the photo one after the other, as a hand sets them: a line from its first point to its last,
   * everything else softly as a whole.
   * Whatever is done with them meanwhile shows all of them at once. Answers when the first piece is on the photo.
   */
  async function arrive(): Promise<boolean> {
    const mine = held, whole = Math.max(document!.width, document!.height), began = performance.now();
    const pathOf = ({ index, patch }: StrokeLayer): readonly HandPoint[] => {
      const { tool, area } = plan!.strokes[index]!, { path } = works[index]!.report;
      return area || tool === 'push' || path.length < 2 || patch.rect.w * patch.rect.h > MOST_PIECE_PIXELS ? [] : path;
    };
    const counts = mine.map((stroke) => {
      const path = pathOf(stroke), { w, h } = stroke.patch.rect;
      return Math.min(path.length ? STEPS : SOFT_STEPS, Math.max(LEAST_STEPS, Math.ceil((path.length ? lengthOf(path) : Math.hypot(w, h)) / whole * STEPS * 1.5)));
    });
    const fewer = Math.min(1, ALL_STEPS / counts.reduce((sum, n) => sum + n + REST, 0));
    const steps = mine.flatMap((stroke, i) => {
      const count = Math.max(1, Math.round(counts[i]! * fewer));
      return [...(i ? Array<null>(REST).fill(null) : []), ...Array.from({ length: count }, (_, n) => ({ stroke, n, count }))];
    });
    const pace = STEP * Math.min(1, ALL_STEPS / steps.length), ours = () => held === mine && arriving !== null;
    let at = 0, pieces: Iterator<HandPatch | null, void> | null = null, cut: readonly StrokeLayer[] = [];
    const step = async (upTo: number): Promise<boolean> => {
      const before = arriving, startedAt = performance.now();
      let on = arriving ?? [], installedPiece = false;
      for (; at < upTo; at += 1) {
        const next = steps[at];
        if (!next) continue;
        const { stroke, n, count } = next, { index, patch } = stroke, path = pathOf(stroke);
        // The last piece of a line is the stroke itself.
        if (n === count - 1 || !path.length) { on = [...on.filter((piece) => piece.index !== index), { ...stroke, share: (n + 1) / count }]; continue; }
        // Never queue multiple heavy piece uploads in a single frame: if we already uploaded one and fell behind, finish the rest on the next frame or jump straight to the full stroke once its last step is due.
        if (installedPiece && performance.now() - startedAt >= 12) break;
        const endAt = at + (count - 1 - n);
        if (upTo > endAt) {
          at = endAt;
          pieces = null;
          on = [...on.filter((piece) => piece.index !== index), { ...stroke, share: 1 }];
          continue;
        }
        if (n === 0) pieces = piecesOf(patch, path, count);
        const patchOfPiece = pieces?.next().value;
        if (!patchOfPiece) continue;
        const piece = layerOf(patchOfPiece, index);
        await installAsync([piece]);
        if (!ours() && before !== null) { dispose([piece]); return false; }
        installedPiece = true;
        cut = [...cut, piece]; on = [...on, piece];
      }
      if (before && on === before) return true;
      arriving = on;
      const drawn = await draw();
      dispose(cut.filter((piece) => !on.includes(piece)));
      cut = cut.filter((piece) => on.includes(piece));
      return drawn;
    };
    const rest = async (): Promise<void> => {
      try {
        while (at < steps.length && ours()) {
          await new Promise(requestAnimationFrame);
          const due = Math.min(steps.length, 1 + Math.floor((performance.now() - began) / pace));
          if (ours() && due > at && !await step(due)) break;
        }
      } catch { /* The strokes themselves are shown below. */ }
      if (ours()) { arriving = null; if (at < steps.length) await draw(); }
      dispose(cut);
    };
    const first = await step(1);
    if (first) void rest(); else dispose(cut);
    return first;
  }

  async function show(anew = false, signal?: AbortSignal): Promise<boolean> {
    clear();
    const next = works.flatMap(({ patch }, index): StrokeLayer[] => (patch ? [layerOf(patch, index)] : []));
    if (!next.length || !current()) return false;
    held = next;
    const bytes = bytesOf(next);
    if (!admitPredictedDocumentByteGrowth({
      beforeDocument: document!, predictedAfterRetainedBytes: estimateDocumentRetainedBytes(withStrokes()), historyBytes: history.estimatedMemoryBytes, additionalCommandHistoryBytes: bytes,
    }).admitted) { held = []; return false; }
    try { await installAsync(next, signal); } catch { held = []; return false; }
    if (held !== next || !current()) { dispose(next); return false; }
    const still = !anew || selects() || bytes > MOST_CUT || prefersReducedMotionNow() || globalThis.document?.hidden !== false;
    if (await (still ? draw() : arrive())) return true;
    clear();
    return false;
  }

  return {
    /** A close-up of the photo; with `strokes` the draft is on it. */
    look: (box?: HandRect, signal = new AbortController().signal, strokes = false) => picture(strokes && held.length ? withStrokes() : document, box, signal),
    /** Plays a plan and shows it as a draft in place of the one before. */
    async play(input: unknown, signal = new AbortController().signal, onStroke?: (index: number) => void): Promise<HandAnswerOnCanvas> {
      const asked = readHandPlan(input, document);
      if ('wrong' in asked) return asked;
      const things = asked.plan.strokes.some(({ part, thing, not }) => part || thing.length + not.length) ? await ports.find(asked.plan, document, port.renderer, signal) : [];
      const played: HandWork[] = asked.plan.strokes.map(({ tool, path }, i) => ({ patch: null, report: { tool, done: false, say: outsideStroke(i), path, numbers: {} } }));
      let fillModelMissing = false;
      const groups = planPlaces(asked.plan, document, things);
      const readAll: { readonly place: HandRect; readonly indices: readonly number[]; readonly photo: HandPhoto }[] = [];
      for (const { rect: place, indices } of groups) {
        const photo = await read(document, place, signal);
        if (!photo) return { wrong: 'The photo changed or cannot be read now. Look at it again.' };
        readAll.push({ place, indices, photo });
      }
      const results = await Promise.all(readAll.map(({ place, indices, photo }) => {
        const here = (cover: HandCover) => movedCover(cover, -place.x, -place.y);
        const own = indices.map((i) => { const thing = things[i]; return thing ? { on: thing.on.map(here), off: thing.off.map(here) } : null; });
        return ports.play(photo, shifted({ strokes: indices.map((i) => asked.plan.strokes[i]!) }, -place.x, -place.y), own, signal, (k) => onStroke?.(indices[k]!), () => { fillModelMissing = true; });
      }));
      if (signal.aborted || !current()) return { wrong: 'The photo changed meanwhile. Look at it again.' };
      for (let g = 0; g < readAll.length; g += 1) {
        const done = results[g];
        if (!done) return { wrong: 'The strokes could not be played. Send them again, or fewer at once.' };
        const { place, indices } = readAll[g]!;
        for (const [k, { patch, report }] of done.entries()) {
          const i = indices[k]!;
          played[i] = {
            patch: patch && { ...patch, rect: { ...patch.rect, x: patch.rect.x + place.x, y: patch.rect.y + place.y } },
            report: { ...report, say: report.say === outsideStroke(k) ? outsideStroke(i) : report.say, path: report.path.map((p) => moved(p, place.x, place.y)) },
          };
        }
      }
      plan = asked.plan;
      const { selection } = document;
      works = played.map(({ patch, report }) => {
        const kept = patch && selection && report.tool !== 'select' ? clipToSelection(patch, selection) : patch;
        return { patch: kept, report: patch && !kept ? { ...report, done: false, say: 'It lies outside the selection, so nothing changed.' } : report };
      });
      strengths = works.map(() => 1);
      return { reports: works.map((work) => work.report), shown: await show(true, signal), ...(fillModelMissing ? { fillModelMissing: true } : {}) };
    },
    /** Where each stroke of the draft changed the photo; null for one that did nothing. */
    places: (): readonly (HandRect | null)[] => works.map(({ patch }) => patch?.rect ?? null),
    capture: (): HandCanvasDraft | null => plan && { plan, works, strengths: [...strengths] },
    async restore(draft: HandCanvasDraft): Promise<boolean> {
      plan = draft.plan; works = draft.works; strengths = [...draft.strengths];
      return show();
    },
    /** How strong each stroke is, in the order of the plan: 0 leaves it out, 1 shows it in full. */
    async strengths(shares: readonly number[]): Promise<boolean> {
      strengths = works.map((_, i) => Math.min(1, Math.max(0, shares[i] ?? 1)));
      arriving = null;
      return draw();
    },
    /** The photo without its strokes, for a moment; the draft stays. */
    before: (on: boolean) => { arriving = null; return draw(!on); },
    /** Whether the current strokes and strengths are shown on the canvas, or are just going onto it. */
    isDisplayed: (): boolean => displayed || arriving !== null,
    /** Writes the strokes as one step in History, whether they are shown just now or not. */
    keep() {
      const entries = inUse();
      if (!entries.length || !(displayed || arriving) || !current()) return null;
      if (selects()) {
        const { width, height } = document, marks = new Float32Array(width * height);
        for (const { patch: { rect, data }, index } of entries) for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
          const at = (y + rect.y) * width + x + rect.x;
          marks[at] = Math.max(marks[at]!, data[(y * rect.w + x) * 4 + 3]! / 255 * strengths[index]!);
        }
        clear();
        return current() ? commandPublishedForWitness(useEditorStore.getState().commitDocumentChange(copy.name, document, setDocumentSelection(document, createSelectionFromNormalizedMask(width, height, marks)))) : null;
      }
      const after = withStrokes(), put = (): void => install(entries), drop = (): void => dispose(entries);
      // Entries are already installed on the GPU; keep them resident while clearing the preview lease and unused layers.
      const before = lease, keptIds = new Set(entries.map(({ layer }) => layer.id)), dropUnused = held.filter(({ layer }) => !keptIds.has(layer.id));
      showing = null; lease = null; displayed = false; held = []; arriving = null;
      if (before) port.preview({ kind: 'clear', ownerToken, leaseToken: before });
      dispose(dropUnused);
      try {
        const witness = current() ? useEditorStore.getState().commitCompletedDocumentResourceCommand(copy.name, document, after, put, drop, undefined, bytesOf(entries)) : null;
        const command = witness && commandPublishedForWitness(witness);
        if (command) return command;
      } catch { /* What History holds now decides below. */ }
      if (useEditorStore.getState().document === document) drop();
      return null;
    },
    release(): void { clear(); works = []; plan = null; },
  };
}
