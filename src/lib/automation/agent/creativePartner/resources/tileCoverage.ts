import { isExactDataRecord } from '@/lib/automation/guards';

/** W0's 512-pixel float stages exceeded 50 ms. Native work starts at 256. */
export const CREATIVE_PARTNER_PROOF_TILE_EDGE_V1 = 256;
export const CREATIVE_PARTNER_MAX_PROOF_PIXELS_V1 = 24_000_000;
export type CreativePartnerNativeStorageV1 = 'rgba16f-float32' | 'rgba8';
export interface CreativePartnerTileRectV1 {
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** The tile rectangle is top-left; native carrier rows start at this lower-left y. */
  readonly glY: number;
}
export interface CreativePartnerTileCoverageV1 {
  readonly tileCount: number;
  next(): CreativePartnerTileRectV1 | null;
  accept(value: unknown): boolean;
  complete(): boolean;
  invalidate(): void;
  examinedPixels(): number;
}
export function creativePartnerProofExtentIsValidV1(width: number, height: number, maximumPixels = CREATIVE_PARTNER_MAX_PROOF_PIXELS_V1): boolean {
  return Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0
    && width <= 65_536 && height <= 65_536 && width * height <= maximumPixels;
}
export function creativePartnerTileMatchesV1(value: unknown, expected: CreativePartnerTileRectV1): boolean {
  try {
    return isExactDataRecord(value) && Object.keys(value).length === 6
      && Object.keys(expected).every(key => value[key] === expected[key as keyof CreativePartnerTileRectV1]);
  } catch { return false; }
}
/** Strict row-major coverage. A rejected, repeated or omitted tile cannot be repaired in place. */
export function createCreativePartnerTileCoverageV1(width: number, height: number, maximumPixels = CREATIVE_PARTNER_MAX_PROOF_PIXELS_V1): CreativePartnerTileCoverageV1 | null {
  if (!creativePartnerProofExtentIsValidV1(width, height, maximumPixels)) return null;
  const edge = CREATIVE_PARTNER_PROOF_TILE_EDGE_V1;
  const columns = Math.ceil(width / edge), rows = Math.ceil(height / edge);
  const tileCount = columns * rows;
  let index = 0, pixels = 0, failed = false;
  const next = (): CreativePartnerTileRectV1 | null => {
    if (failed || index >= tileCount) return null;
    const x = index % columns * edge, y = Math.floor(index / columns) * edge;
    const tileWidth = Math.min(edge, width - x), tileHeight = Math.min(edge, height - y);
    return Object.freeze({ index, x, y, width: tileWidth, height: tileHeight, glY: height - y - tileHeight });
  };
  return Object.freeze({ tileCount, next,
    accept(value: unknown) {
      const expected = next();
      if (!expected || !creativePartnerTileMatchesV1(value, expected)) { failed = true; return false; }
      index += 1; pixels += expected.width * expected.height; return true;
    },
    complete: () => !failed && index === tileCount && pixels === width * height,
    invalidate: () => { failed = true; }, examinedPixels: () => pixels,
  });
}
