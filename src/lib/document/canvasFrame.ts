import { layerDocumentCorners } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import type { CanvasAnchor } from '@/model/EditorValueTypes';

/** The pure half of the Canvas Size dialog: the new frame, what it does to each side, and the color of the photo's edges. */

export interface FrameSize { readonly height: number; readonly width: number }
export interface FrameSides { readonly bottom: number; readonly left: number; readonly right: number; readonly top: number }

export const CANVAS_ANCHOR_FACTORS: Record<CanvasAnchor, { readonly x: number; readonly y: number }> = {
  'top-left': { x: 0, y: 0 },
  top: { x: 0.5, y: 0 },
  'top-right': { x: 1, y: 0 },
  left: { x: 0, y: 0.5 },
  center: { x: 0.5, y: 0.5 },
  right: { x: 1, y: 0.5 },
  'bottom-left': { x: 0, y: 1 },
  bottom: { x: 0.5, y: 1 },
  'bottom-right': { x: 1, y: 1 },
};

/** How many of the two sides across an axis are open: an anchored edge takes no margin. */
export function openSides(factor: number): 1 | 2 {
  return factor === 0.5 ? 2 : 1;
}

/** "Add 200 px to each side": both sides of a centered axis, only the far side of an anchored one. */
export function sizeWithMargins(source: FrameSize, margin: { readonly across: number; readonly down: number }, anchor: CanvasAnchor): FrameSize {
  const factor = CANVAS_ANCHOR_FACTORS[anchor];
  return {
    height: source.height + margin.down * openSides(factor.y),
    width: source.width + margin.across * openSides(factor.x),
  };
}

/** Grows the short side until the frame has this shape. Neither side ever gets smaller. */
export function extendToAspect(size: FrameSize, aspectWidth: number, aspectHeight: number): FrameSize {
  const width = Math.round(size.height * aspectWidth / aspectHeight);
  const height = Math.round(size.width * aspectHeight / aspectWidth);
  // Either side being the rounded match means the frame already has this shape.
  if (width === size.width || height === size.height) return size;
  return width > size.width ? { height: size.height, width } : { height, width: size.width };
}

/** Pixels added to (or, below zero, cut from) each side. Rounds the shift as `planDocumentGeometry` does. */
export function frameSideChanges(source: FrameSize, target: FrameSize, anchor: CanvasAnchor): FrameSides {
  const factor = CANVAS_ANCHOR_FACTORS[anchor];
  const across = target.width - source.width;
  const down = target.height - source.height;
  const left = Math.round(across * factor.x);
  const top = Math.round(down * factor.y);
  return { bottom: down - top, left, right: across - left, top };
}

function sidesText(sides: ReadonlyArray<readonly [name: string, px: number]>): string {
  const byAmount = new Map<number, string[]>();
  for (const [name, px] of sides) byAmount.set(px, [...(byAmount.get(px) ?? []), name]);
  return [...byAmount].map(([px, names]) => px.toLocaleString('en-US') + ' px ' + (
    names.length === 4 ? 'on every side'
      : names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]!
        : names[0]!
  )).join(', ');
}

/** "Adds 200 px on every side", "Cuts 100 px bottom". Empty when no side moves. */
export function frameSideLines(changes: FrameSides): Array<{ readonly cuts: boolean; readonly text: string }> {
  const sides = [['left', changes.left], ['right', changes.right], ['top', changes.top], ['bottom', changes.bottom]] as const;
  const added = sides.filter(([, px]) => px > 0);
  const cut = sides.filter(([, px]) => px < 0).map(([name, px]) => [name, -px] as const);
  return [
    ...(added.length > 0 ? [{ cuts: false, text: 'Adds ' + sidesText(added) }] : []),
    ...(cut.length > 0 ? [{ cuts: true, text: 'Cuts ' + sidesText(cut) }] : []),
  ];
}

export type FrameSide = keyof FrameSides;
export const FRAME_SIDES: readonly FrameSide[] = ['top', 'right', 'bottom', 'left'];
/** A thin band is enough, and it skips a soft shadow or a product that sits further in. */
const EDGE_BAND_PX = 4;

/** The strip of the photo that lies along one side. */
export function edgeBand(size: FrameSize, side: FrameSide): { h: number; w: number; x: number; y: number } {
  const across = Math.min(EDGE_BAND_PX, size.width);
  const down = Math.min(EDGE_BAND_PX, size.height);
  switch (side) {
    case 'top': return { h: down, w: size.width, x: 0, y: 0 };
    case 'bottom': return { h: down, w: size.width, x: 0, y: size.height - down };
    case 'left': return { h: size.height, w: across, x: 0, y: 0 };
    case 'right': return { h: size.height, w: across, x: size.width - across, y: 0 };
  }
}

export type Rgb = readonly [number, number, number];

/** One side of the canvas as a person asked for it, before a shape extends it. */
export type CanvasSideAsk =
  | { readonly px: number }
  /** Of the photo's own side; 1 leaves it as it is. */
  | { readonly share: number }
  /** Pixels added on each open side. */
  | { readonly add: number }
  /** The same as a share of the photo's longer side. */
  | { readonly addShare: number }
  /** In proportion to the other side. */
  | { readonly follows: true };

/** What a person asked Canvas Size for, so that a recording can ask the same of a photo of another size. */
export interface CanvasSizeAsk {
  readonly height: CanvasSideAsk;
  readonly width: CanvasSideAsk;
  /** The shape it is then extended to. */
  readonly shape?: readonly [number, number];
  /** What fills the new space; absent where it stays clear. `edge`: the main color along each photo's own edges. */
  readonly fill?: 'edge' | Rgb;
}

/** The canvas this asks of one photo. On the photo it was asked for, it is the size the dialog showed. */
export function canvasSizeAsked(photo: FrameSize, { height, shape, width }: Pick<CanvasSizeAsk, 'height' | 'shape' | 'width'>, anchor: CanvasAnchor): FrameSize {
  const factor = CANVAS_ANCHOR_FACTORS[anchor];
  const side = (ask: CanvasSideAsk, own: number, open: number): number => {
    if ('px' in ask) return ask.px;
    if ('share' in ask) return Math.max(1, Math.round(own * ask.share));
    if ('add' in ask) return own + open * ask.add;
    return 'addShare' in ask ? own + open * Math.round(ask.addShare * Math.max(photo.width, photo.height)) : own;
  };
  let across = side(width, photo.width, openSides(factor.x));
  let down = side(height, photo.height, openSides(factor.y));
  if ('follows' in height) down = Math.max(1, Math.round((across * photo.height) / photo.width));
  else if ('follows' in width) across = Math.max(1, Math.round((down * photo.width) / photo.height));
  // From the larger of the two, so a shape never cuts the photo even after a smaller size was typed.
  return shape ? extendToAspect({ height: Math.max(down, photo.height), width: Math.max(across, photo.width) }, ...shape) : { height: down, width: across };
}

export interface CanvasSizeRequest extends FrameSize { readonly anchor: CanvasAnchor; readonly asked?: CanvasSizeAsk }
export interface CanvasFillRequest extends CanvasSizeRequest { readonly color: Rgb }

/**
 * The middle value of each channel over the solid pixels of the bands, so a product touching the edge or a few specks
 * do not tint it the way an average would. Null when the edges are mostly see-through.
 */
export function edgeColor(bands: readonly Uint8Array[]): Rgb | null {
  const counts = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)] as const;
  let solid = 0;
  let total = 0;
  for (const data of bands) {
    total += data.length / 4;
    for (let index = 0; index + 3 < data.length; index += 4) {
      if (data[index + 3]! < 250) continue;
      solid += 1;
      for (let channel = 0; channel < 3; channel += 1) counts[channel]![data[index + channel]!]! += 1;
    }
  }
  if (solid === 0 || solid * 2 < total) return null;
  const middle = (channel: Uint32Array): number => {
    let seen = 0;
    for (let value = 0; value < 256; value += 1) {
      seen += channel[value]!;
      if (seen * 2 >= solid) return value;
    }
    return 255;
  };
  return [middle(counts[0]), middle(counts[1]), middle(counts[2])];
}

/** True when a visible layer has pixels past a side that grows: the new space shows them, over any fill. */
export function layersReachInto(document: Pick<Document, 'height' | 'layers' | 'width'>, changes: FrameSides): boolean {
  return document.layers.some((layer) => {
    if (layer.type !== 'raster' || !layer.visible) return false;
    const corners = layerDocumentCorners(layer);
    const xs = corners.map((point) => point.x);
    const ys = corners.map((point) => point.y);
    return (changes.left > 0 && Math.min(...xs) <= -1) || (changes.right > 0 && Math.max(...xs) >= document.width + 1)
      || (changes.top > 0 && Math.min(...ys) <= -1) || (changes.bottom > 0 && Math.max(...ys) >= document.height + 1);
  });
}
