import type { FrameSize, FrameSide } from './canvasFrame';

/** The pure half of Trim: how far each row and column is from the border, and the frame a tolerance leaves. */

export type TrimBasis = 'bottom-right' | 'top-left' | 'transparent';
export const TRIM_BASES: readonly TrimBasis[] = ['transparent', 'top-left', 'bottom-right'];

export type Rgba = readonly [number, number, number, number];
export interface TrimRect { readonly height: number; readonly width: number; readonly x: number; readonly y: number }

/** The largest difference from the border (0 to 255) in each row and column. Any tolerance is answered from it without the pixels. */
export interface TrimProfile { readonly columns: Uint8Array; readonly rows: Uint8Array }
export interface TrimScan extends FrameSize {
  readonly corners: Readonly<Record<'bottom-right' | 'top-left', Rgba>>;
  readonly profiles: Readonly<Record<TrimBasis, TrimProfile>>;
}

/** Color counts by its alpha, so two see-through pixels match whatever color they hide. */
function difference(data: Uint8Array, at: number, border: Rgba): number {
  const alpha = data[at + 3]!;
  let most = Math.abs(alpha - border[3]);
  for (let channel = 0; channel < 3; channel += 1) {
    const apart = Math.abs(data[at + channel]! * alpha - border[channel]! * border[3]) / 255;
    if (apart > most) most = apart;
  }
  return Math.ceil(most);
}

/** Folds the full-width rows from `top` into the profiles. */
export function scanTrimRows(scan: TrimScan, data: Uint8Array, top: number): void {
  const { width } = scan;
  const height = data.length / 4 / width;
  const { 'bottom-right': last, 'top-left': first } = scan.corners;
  const clear = scan.profiles.transparent;
  const fromFirst = scan.profiles['top-left'];
  const fromLast = scan.profiles['bottom-right'];
  for (let y = 0; y < height; y += 1) {
    let rowAlpha = 0;
    let rowFirst = 0;
    let rowLast = 0;
    for (let x = 0, at = y * width * 4; x < width; x += 1, at += 4) {
      const alpha = data[at + 3]!;
      if (alpha > rowAlpha) rowAlpha = alpha;
      if (alpha > clear.columns[x]!) clear.columns[x] = alpha;
      const a = difference(data, at, first);
      if (a > rowFirst) rowFirst = a;
      if (a > fromFirst.columns[x]!) fromFirst.columns[x] = a;
      const b = difference(data, at, last);
      if (b > rowLast) rowLast = b;
      if (b > fromLast.columns[x]!) fromLast.columns[x] = b;
    }
    clear.rows[top + y] = rowAlpha;
    fromFirst.rows[top + y] = rowFirst;
    fromLast.rows[top + y] = rowLast;
  }
}

export function createTrimScan(size: FrameSize, topLeft: Rgba, bottomRight: Rgba): TrimScan {
  const profile = (): TrimProfile => ({ columns: new Uint8Array(size.width), rows: new Uint8Array(size.height) });
  return {
    corners: { 'bottom-right': bottomRight, 'top-left': topLeft },
    height: size.height,
    profiles: { 'bottom-right': profile(), 'top-left': profile(), transparent: profile() },
    width: size.width,
  };
}

/** Rows are read a strip at a time, so a large photo is never held whole and the page keeps responding. */
const STRIP_PIXELS = 2_000_000;

export type ReadTrimRegion = (rect: { h: number; w: number; x: number; y: number }) => Promise<Uint8Array | null>;

/** Null when any part of the photo could not be read, or the read was cancelled. */
export async function scanForTrim(size: FrameSize, read: ReadTrimRegion): Promise<TrimScan | null> {
  const corner = async (x: number, y: number): Promise<Rgba | null> => {
    const data = await read({ h: 1, w: 1, x, y });
    return data && data.length === 4 ? [data[0]!, data[1]!, data[2]!, data[3]!] : null;
  };
  const topLeft = await corner(0, 0);
  const bottomRight = topLeft && await corner(size.width - 1, size.height - 1);
  if (!topLeft || !bottomRight) return null;
  const scan = createTrimScan(size, topLeft, bottomRight);
  const strip = Math.max(1, Math.floor(STRIP_PIXELS / size.width));
  for (let top = 0; top < size.height; top += strip) {
    const rows = Math.min(strip, size.height - top);
    const data = await read({ h: rows, w: size.width, x: 0, y: top });
    if (!data || data.length !== rows * size.width * 4) return null;
    scanTrimRows(scan, data, top);
  }
  return scan;
}

export interface TrimSettings {
  readonly basis: TrimBasis;
  readonly margin: number;
  readonly sides: Readonly<Record<FrameSide, boolean>>;
  readonly tolerance: number;
}

/** `blank`: every pixel matches the border, so there is nothing to keep. `nothing`: no chosen side has a border to remove. */
export type TrimResult = { readonly kind: 'blank' | 'nothing' } | { readonly kind: 'trim'; readonly rect: TrimRect };

function firstPast(values: Uint8Array, tolerance: number): number {
  return values.findIndex((value) => value > tolerance);
}

function lastPast(values: Uint8Array, tolerance: number): number {
  for (let index = values.length - 1; index >= 0; index -= 1) if (values[index]! > tolerance) return index;
  return -1;
}

/** The frame left by these settings. The margin stops at the photo's own edge: Trim never adds canvas. */
export function trimResult(scan: TrimScan, settings: TrimSettings): TrimResult {
  const { columns, rows } = scan.profiles[settings.basis];
  const firstRow = firstPast(rows, settings.tolerance);
  if (firstRow < 0) return { kind: 'blank' };
  const { margin, sides } = settings;
  const left = sides.left ? Math.max(0, firstPast(columns, settings.tolerance) - margin) : 0;
  const top = sides.top ? Math.max(0, firstRow - margin) : 0;
  const right = sides.right ? Math.min(scan.width, lastPast(columns, settings.tolerance) + 1 + margin) : scan.width;
  const bottom = sides.bottom ? Math.min(scan.height, lastPast(rows, settings.tolerance) + 1 + margin) : scan.height;
  if (left === 0 && top === 0 && right === scan.width && bottom === scan.height) return { kind: 'nothing' };
  return { kind: 'trim', rect: { height: bottom - top, width: right - left, x: left, y: top } };
}

/** Opens on the border the photo has: see-through if there is any to remove, otherwise the top-left color. */
export function startingTrimBasis(scan: TrimScan): TrimBasis {
  const all = { bottom: true, left: true, right: true, top: true };
  return trimResult(scan, { basis: 'transparent', margin: 0, sides: all, tolerance: 0 }).kind === 'trim' ? 'transparent' : 'top-left';
}
