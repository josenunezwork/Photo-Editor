/** Brightness is held in sixteenths of a level. */
export const LEVEL = 16;

/** One patch of touching pixels that all differ the same way from their smooth surround. Sizes are in working pixels. */
export interface Mark {
  /** Pixel positions in the working image. */
  readonly pixels: Int32Array;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x: number;
  readonly y: number;
  readonly dark: boolean;
  /** Mean difference from the surround, in levels. */
  contrast: number;
  readonly peak: number;
  /** The difference, in levels, at which its place starts to count as a mark. */
  readonly floor: number;
  readonly angle: number;
  readonly halfLength: number;
  readonly halfWidth: number;
  /** Mean thickness, in working pixels. */
  readonly thickness: number;
  readonly long: boolean;
  /** 1 for a perfect filled ellipse, less for anything ragged. */
  readonly roundness: number;
  /** Small enough to be dust. The others only show that a small one has company. */
  fits: boolean;
}

export const ramp = (value: number, from: number, to: number) => Math.max(0, Math.min(1, (value - from) / (to - from)));

export const alike = (a: number, b: number, within: number) => a <= b * within && b <= a * within;
