/**
 * The strokes, handles and plates every mark over the photo is made of (docs/DESIGN_SYSTEM.md, "Canvas cursors and
 * marks"). Everything takes screen-space points; nothing here reads the viewport or the store.
 */
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { readoutParts } from '@/ui/canvas/photoReadoutText';
import { HANDLE_FILL, inkAlpha, inkCasing, type CanvasInk } from '@/ui/canvas/overlay/canvasInk';

const CASING_ALPHA = 0.6;

/** The light theme's ink is dark, so it needs the second pixel to hold its edge between pixel rows. */
export function markWidth({ light }: CanvasInk): number {
  return light ? 2 : 1;
}

interface CasedStyle {
  readonly alpha?: number;
  /** The casing is dashed with the ink: under open gaps it would read as a solid line on a photo of its own tone. */
  readonly dash?: readonly number[];
  readonly width?: number;
}

/** Strokes the current path twice: a casing, then the ink on it. Leaves the dash solid and the width at 1. */
export function strokeCased(context: CanvasRenderingContext2D, ink: CanvasInk, { alpha = 1, dash, width = markWidth(ink) }: CasedStyle = {}): void {
  context.setLineDash(dash ? [...dash] : []);
  context.lineWidth = width + 2;
  context.strokeStyle = inkCasing(ink, CASING_ALPHA * alpha);
  context.stroke();
  context.lineWidth = width;
  context.strokeStyle = inkAlpha(ink.ink, alpha);
  context.stroke();
  if (dash) context.setLineDash([]);
  context.lineWidth = 1;
}

export type HandleState = 'rest' | 'hover' | 'active';
/** `corner` resizes, `side` stretches, `anchor` is a point of a path, `round` turns or bends. */
export type HandleShape = 'corner' | 'side' | 'anchor' | 'round';

const HANDLE_SIZE: Readonly<Record<HandleShape, number>> = { corner: 8, side: 6, anchor: 6, round: 8 };
const HANDLE_GROWTH = 4;
/** How much ink lies over a handle's white under the pointer: seen at a glance, and well short of a held one. */
const HANDLE_HOVER_TINT = 0.4;

export function handleSize(shape: HandleShape, state: HandleState): number {
  return HANDLE_SIZE[shape] + (state === 'rest' ? 0 : HANDLE_GROWTH);
}

/** The pixel centre nearest a screen point, where a 1 px line covers one row instead of half of two. */
export function crisp(value: number): number {
  return Math.round(value) + 0.5;
}

/** Where an upright `markWidth` line covers whole pixels: a 1 px one on a pixel's centre, a 2 px one between two. */
export function crispLine(value: number, ink: CanvasInk): number {
  return Math.round(value) + (markWidth(ink) % 2) / 2;
}

/**
 * One handle: white in an ink outline, tinted with ink under the pointer, or ink in a white outline once held or
 * selected. `angle` turns it with a rotated box; an upright one snaps to whole pixels.
 */
export function drawHandle(
  context: CanvasRenderingContext2D,
  shape: HandleShape,
  at: LocalPoint,
  ink: CanvasInk,
  state: HandleState = 'rest',
  angle = 0,
): void {
  const size = handleSize(shape, state);
  const turn = angle + (shape === 'side' ? Math.PI / 4 : 0);
  const active = state === 'active';
  // The tint goes on opaque white, so a hovered handle is the same colour on any photo.
  const fill = (paint: () => void) => {
    context.fillStyle = active ? ink.ink : HANDLE_FILL;
    paint();
    if (state !== 'hover') return;
    context.fillStyle = inkAlpha(ink.ink, HANDLE_HOVER_TINT);
    paint();
  };
  context.setLineDash([]);
  if (shape === 'round') {
    context.beginPath();
    context.arc(at.x, at.y, size / 2, 0, Math.PI * 2);
    context.lineWidth = 3;
    context.strokeStyle = inkCasing(ink, CASING_ALPHA);
    context.stroke();
    fill(() => { context.fill(); });
    context.lineWidth = 1;
    context.strokeStyle = active ? HANDLE_FILL : ink.ink;
    context.stroke();
    return;
  }
  let left = crisp(at.x) - size / 2;
  let top = crisp(at.y) - size / 2;
  if (turn !== 0) {
    context.save();
    context.translate(at.x, at.y);
    context.rotate(turn);
    left = top = -size / 2;
  }
  context.lineWidth = 3;
  context.strokeStyle = inkCasing(ink, CASING_ALPHA);
  context.strokeRect(left, top, size, size);
  fill(() => { context.fillRect(left, top, size, size); });
  context.lineWidth = 1;
  context.strokeStyle = active ? HANDLE_FILL : ink.ink;
  context.strokeRect(left, top, size, size);
  if (turn !== 0) context.restore();
}

/** A ring with four arms and an open middle: where Clone samples from, or what a turn goes round. */
export function drawTargetMark(context: CanvasRenderingContext2D, at: LocalPoint, ink: CanvasInk, radius: number): void {
  const x = crisp(at.x);
  const y = crisp(at.y);
  const reach = radius * 1.8;
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
    context.moveTo(x + dx * radius * 0.5, y + dy * radius * 0.5);
    context.lineTo(x + dx * reach, y + dy * reach);
  }
  // One pixel in both appearances: two would close the open middle.
  strokeCased(context, ink, { width: 1 });
}

// ── Readouts ──────────────────────────────────────────────────────────────

/**
 * The one plate for a measurement on the photo, the same in both appearances because it lies on the photo. Painted by
 * `drawReadout`; `PhotoPlate` is its twin for a readout that has to be an element.
 */
export const READOUT = {
  font: "500 11px -apple-system, BlinkMacSystemFont, 'SF Pro Text', Inter, system-ui, sans-serif",
  fill: 'rgba(28,28,31,0.92)',
  /** Light, inside the edge: it draws the plate's outline where the photo is as dark as the plate. */
  edge: 'rgba(255,255,255,0.16)',
  text: '#f2f2f5',
  quietText: 'rgba(236,236,240,0.62)',
  height: 22,
  padX: 8,
  radius: 6,
} as const;

/** Walks a readout's runs, each digit in a cell as wide as a zero, so the plate and its text hold still while the number runs. */
function eachReadoutRun(context: CanvasRenderingContext2D, text: string, visit: (run: string, x: number, quiet: boolean) => void): number {
  const cell = context.measureText('0').width;
  let x = 0;
  for (const part of readoutParts(text)) {
    for (const run of part.text.match(/\d|\D+/gu) ?? []) {
      const width = context.measureText(run).width;
      const digit = /^\d$/u.test(run);
      visit(run, digit ? x + (cell - width) / 2 : x, part.quiet);
      x += digit ? cell : width;
    }
  }
  return x;
}

interface ReadoutSize { readonly width: number; readonly height: number }

/** Paints `text` on its plate where `place` puts a box of that size. `lead` keeps room before the text for a drawn mark. */
export function drawReadout(
  context: CanvasRenderingContext2D,
  text: string,
  place: (size: ReadoutSize) => LocalPoint,
  lead = 0,
): { left: number; right: number; top: number; bottom: number } {
  const { edge, fill, font, height, padX, quietText, radius, text: ink } = READOUT;
  context.save();
  context.font = font;
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  const width = Math.ceil(eachReadoutRun(context, text, () => undefined)) + padX * 2 + lead;
  const at = place({ width, height });
  const x = Math.round(at.x);
  const y = Math.round(at.y);
  context.setLineDash([]);
  context.lineWidth = 1;
  context.fillStyle = fill;
  context.beginPath();
  context.roundRect(x, y, width, height, radius);
  context.fill();
  context.strokeStyle = edge;
  context.beginPath();
  context.roundRect(x + 0.5, y + 0.5, width - 1, height - 1, radius - 0.5);
  context.stroke();
  eachReadoutRun(context, text, (run, runX, quiet) => {
    context.fillStyle = quiet ? quietText : ink;
    context.fillText(run, x + padX + lead + runX, y + height / 2 + 0.5);
  });
  context.restore();
  return { left: x, right: x + width, top: y, bottom: y + height };
}
