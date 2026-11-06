import { isRecord } from '@/lib/guards';

export type Raster = { width: number; height: number; data: Uint8Array };
export type Box = { x: number; y: number; width: number; height: number };
export type TrimOptions = { padding: number; canvas?: { width: number; height: number } };
export type MarkOptions = {
  anchor: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  inset: number;
  opacity: number;
};

export const PIXEL_LIMITS = Object.freeze({ side: 8192, pixels: 16_000_000 });
export const VISIBILITY_RULE = Object.freeze({ channelDelta: 8, coverageFraction: 0.01 });

const holdMessages = {
  'empty-asset': 'The artwork has no nonzero alpha pixels.',
  'opaque-asset': 'The artwork is fully opaque and has no alpha trim signal.',
  'canvas-too-small': 'The requested canvas cannot contain the artwork and padding.',
  'resource-limit': 'The raster exceeds the pixel transform resource limits.',
  'nonopaque-photo': 'The photograph must be fully opaque before applying a logo.',
  'empty-mark': 'The logo has no nonzero alpha pixels.',
  'placement-out-of-bounds': 'The native logo rectangle does not fit at the requested inset.',
  'no-realized-change': 'The logo produces no changed output pixels.',
  'insufficient-visible-change': 'The logo does not meet the numeric output visibility floor.',
} as const;

export type AssetHoldCode = keyof typeof holdMessages;

/** Only known row quality exceptions are recoverable; callers must rethrow other errors. */
export class AssetHold extends Error {
  constructor(readonly code: AssetHoldCode) {
    super(`${code}: ${holdMessages[code]}`);
    this.name = 'AssetHold';
  }
}

export function integer(value: number, label: string, minimum = 0): void {
  if (!Number.isSafeInteger(value) || value < minimum) throw new TypeError(`Invalid ${label}.`);
}

export function dimensions(width: number, height: number): void {
  integer(width, 'raster width', 1);
  integer(height, 'raster height', 1);
  if (width > PIXEL_LIMITS.side || height > PIXEL_LIMITS.side || width * height > PIXEL_LIMITS.pixels) {
    throw new AssetHold('resource-limit');
  }
}

export function raster(source: Raster): void {
  if (!isRecord(source)) throw new TypeError('Invalid raster.');
  integer(source.width, 'raster width', 1);
  integer(source.height, 'raster height', 1);
  if (!(source.data instanceof Uint8Array) || !Number.isSafeInteger(source.width * source.height * 4)
    || source.data.length !== source.width * source.height * 4
    || !(source.data.buffer instanceof ArrayBuffer)) {
    throw new TypeError('Raster requires an exact, unshared straight RGBA byte buffer.');
  }
  dimensions(source.width, source.height);
}

export function trimOptions(options: TrimOptions): void {
  if (!isRecord(options)) throw new TypeError('Invalid trim options.');
  integer(options.padding, 'padding');
  if (options.canvas !== undefined) {
    if (!isRecord(options.canvas)) throw new TypeError('Invalid canvas.');
    dimensions(options.canvas.width, options.canvas.height);
  }
  if (options.padding > PIXEL_LIMITS.side) throw new AssetHold('resource-limit');
}

export function markOptions(options: MarkOptions): void {
  if (!isRecord(options)) throw new TypeError('Invalid mark options.');
  integer(options.inset, 'inset');
  if (!['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(options.anchor)) {
    throw new TypeError('Invalid logo anchor.');
  }
  if (!Number.isFinite(options.opacity) || options.opacity < 1 || options.opacity > 100) {
    throw new TypeError('Logo opacity must be a finite percentage from 1 to 100.');
  }
}
