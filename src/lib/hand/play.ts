import type { HandPlan, HandStroke, HandTool } from './contract';
import { playFocus } from './playFocus';
import { playHeal } from './playHeal';
import { playLight } from './playLight';
import { playPen } from './playPen';
import { layPatch, type HandPatch } from './patch';
import { rectAround, type HandRect } from './shape';
import type { HandPhoto, HandPoint } from './snapPath';
import { OUTSIDE } from './strokeCover';

/**
 * Plays a plan on a photo, stroke after stroke: each one sees what the strokes before it left. Nothing here touches the
 * document. What comes back are patches of pixels to lay over the photo, one per stroke, so that each can be shown,
 * weakened, left out or kept on its own, and a few measured words about each for whoever planned it.
 */
export interface HandReport {
  readonly tool: HandTool;
  readonly done: boolean;
  /** What happened, for the program that planned the stroke. */
  readonly say: string;
  /** Where the stroke really ran, after feeling for the edge or line. */
  readonly path: readonly HandPoint[];
  /** Lengths are in pixels of the picture the program saw, light in stops. */
  readonly numbers: Readonly<Record<string, number>>;
}

export interface HandWork { readonly patch: HandPatch | null; readonly report: HandReport }

/** What the hand borrows from the healing brush and the fill; both may work elsewhere, in a worker. */
export interface HandPorts {
  /** Fills the pixels marked 1 in `state` from the others; those marked 2 are neither filled nor copied from. */
  readonly fill: (pixels: Uint8ClampedArray, state: Uint8Array, width: number, height: number, signal: AbortSignal) => Promise<Uint8ClampedArray | null>;
}

export interface HandTask { readonly photo: HandPhoto; readonly stroke: HandStroke; readonly scale: number; readonly ports: HandPorts; readonly signal: AbortSignal }
/** What each family of tools hands back; `playHand` makes the report out of it. */
export interface HandAnswer { readonly say: string; readonly patch: HandPatch | null; readonly path: readonly HandPoint[]; readonly numbers?: Readonly<Record<string, number>> }

export interface HandPlaceGroup { readonly rect: HandRect; readonly indices: readonly number[] }

export const rounded = (value: number, digits = 2): number => Number(value.toFixed(digits));
export const outsideStroke = (index: number): string => `Stroke ${index + 1} lies outside the photo.`;

/** What a stroke that borrows from its surroundings needs around it. */
const AROUND_LEAST = 220;

/** How far from its path a stroke itself can reach. */
function strokeReach(stroke: HandStroke): number {
  if (stroke.tool === 'smudge') return stroke.size + (stroke.hold !== 'none' ? 32 * stroke.scale : 0);
  if (stroke.tool === 'heal' && !stroke.area) {
    return stroke.path.length === 1
      ? Math.max(stroke.size / 2 + 2, 14 * stroke.scale) + 10 * Math.max(1, stroke.scale)
      : Math.max(stroke.size / 2, 11 * stroke.scale) + 28 * stroke.scale + 4;
  }
  const body = stroke.area ? Math.max(1, stroke.soft) + 1 : stroke.size / 2 + Math.max(1, stroke.soft) / 2 + 1;
  return body + (stroke.hold !== 'none' ? 32 * stroke.scale : 0);
}

/** The part of the photo one stroke needs to read, or null when the stroke lies wholly outside the photo. */
export function strokeReadRect(stroke: HandStroke, photo: { readonly width: number; readonly height: number }): HandRect | null {
  const reach = strokeReach(stroke);
  if (!rectAround(stroke.path, reach, photo)) return null;
  const points: HandPoint[] = [...stroke.path];
  if (stroke.from) {
    const dx = stroke.from.x - stroke.path[0]!.x, dy = stroke.from.y - stroke.path[0]!.y;
    points.push(stroke.from, ...stroke.path.map((p) => ({ x: p.x + dx, y: p.y + dy })));
  }
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y), spanX = Math.max(...xs) - Math.min(...xs), spanY = Math.max(...ys) - Math.min(...ys);
  let margin: number;
  if (stroke.tool === 'heal') margin = Math.ceil(Math.max(AROUND_LEAST, (stroke.size + stroke.soft) * 1.5, stroke.area ? Math.min(Math.min(spanX, spanY) * 0.75, 1600) : 0, 72 * stroke.scale));
  else if ((stroke.tool === 'lighten' || stroke.tool === 'darken') && stroke.even) margin = Math.ceil(Math.max(AROUND_LEAST, stroke.size + stroke.soft * 3.5, Math.max(spanX, spanY) * 0.35));
  else if (stroke.tool === 'clone') margin = Math.ceil(Math.max(AROUND_LEAST, (stroke.size + stroke.soft) * 1.5));
  else {
    const extra = (stroke.hold !== 'none' ? 72 * stroke.scale : 0) + (stroke.area && stroke.hold === 'edge' ? 36 : 0) + (stroke.tool === 'blur' || stroke.tool === 'sharpen' ? 48 : 0);
    margin = Math.ceil(Math.max(reach + extra, stroke.size / 2 + stroke.soft + extra + 16));
  }
  return rectAround(points, margin, photo);
}

const rectsOverlap = (a: HandRect, b: HandRect): boolean => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const uniteRects = (a: HandRect, b: HandRect): HandRect => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };

/** Groups in-bounds strokes into disjoint read rectangles; strokes wholly outside the photo are omitted. */
export function planPlaces(plan: HandPlan, photo: { readonly width: number; readonly height: number }): readonly HandPlaceGroup[] {
  const groups: { rect: HandRect; indices: number[] }[] = [];
  for (let i = 0; i < plan.strokes.length; i += 1) {
    const rect = strokeReadRect(plan.strokes[i]!, photo);
    if (!rect) continue;
    let merged = { rect, indices: [i] };
    let again = true;
    while (again) {
      again = false;
      for (let g = groups.length - 1; g >= 0; g -= 1) {
        if (!rectsOverlap(merged.rect, groups[g]!.rect)) continue;
        merged = { rect: uniteRects(merged.rect, groups[g]!.rect), indices: [...groups[g]!.indices, ...merged.indices] };
        groups.splice(g, 1);
        again = true;
      }
    }
    merged.indices.sort((a, b) => a - b);
    groups.push(merged);
  }
  return groups;
}

const FAMILIES: Readonly<Record<HandTool, (task: HandTask) => HandAnswer | Promise<HandAnswer>>> = {
  heal: playHeal, lighten: playLight, darken: playLight, blur: playFocus, sharpen: playFocus, smudge: playFocus, paint: playPen, tint: playPen, clone: playPen,
};

/** Plays every stroke of `plan`. `photo` stays as it is; `onStroke` hears of each stroke as it is done. */
export async function playHand(photo: HandPhoto, plan: HandPlan, ports: HandPorts, { signal = new AbortController().signal, onStroke }: {
  readonly signal?: AbortSignal;
  readonly onStroke?: (work: HandWork, index: number) => void;
} = {}): Promise<{ readonly works: readonly HandWork[]; readonly photo: HandPhoto }> {
  let now: HandPhoto = photo, copied = false;
  const pending: HandPatch[] = [], works: HandWork[] = [];
  const flush = (): HandPhoto => {
    if (pending.length) {
      if (!copied) { now = { width: photo.width, height: photo.height, data: photo.data.slice() }; copied = true; }
      for (const patch of pending) layPatch(now, patch);
      pending.length = 0;
    }
    return now;
  };
  for (const [index, stroke] of plan.strokes.entries()) {
    signal.throwIfAborted();
    const readRect = strokeReadRect(stroke, now);
    if (!readRect) {
      const work: HandWork = { patch: null, report: { tool: stroke.tool, done: false, say: outsideStroke(index), path: stroke.path, numbers: {} } };
      works.push(work);
      onStroke?.(work, index);
      continue;
    }
    if (pending.some((patch) => rectsOverlap(patch.rect, readRect))) flush();
    const { say, patch, path, numbers = {} } = await FAMILIES[stroke.tool]({ photo: now, stroke, scale: stroke.scale, ports, signal });
    const work = { patch, report: { tool: stroke.tool, done: patch !== null, say: say === OUTSIDE ? outsideStroke(index) : say, path, numbers } };
    if (patch) pending.push(patch);
    works.push(work);
    onStroke?.(work, index);
  }
  return { works, get photo() { return flush(); } };
}
