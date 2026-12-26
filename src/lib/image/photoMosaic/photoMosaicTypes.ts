/**
 * Shared types for File ▸ New Photo Mosaic.
 * Pure data contracts kept independent of DOM and React so workers, exports, and tests share one definition.
 */

export type MosaicTileShape = 'square' | '3:2' | 'hexagon';

export type MosaicGapColor = 'dark' | 'light' | 'neutral';

export type MosaicExportTarget = 'png-print' | 'pdf-a2' | 'pdf-a1';

/** A normalized 2D point in [0, 1] relative to the mosaic canvas. */
export interface MosaicPoint {
  readonly x: number;
  readonly y: number;
}

/** One cell in the mosaic grid, stored in normalized [0, 1] canvas coordinates. */
export interface MosaicTileCell {
  readonly index: number;
  readonly col: number;
  readonly row: number;
  /** Bounding rectangle in normalized canvas coordinates [0, 1]. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** Center in normalized canvas coordinates [0, 1]. */
  readonly cx: number;
  readonly cy: number;
  /** Center in tile-pitch units, used for exact Euclidean distance checks across all shapes. */
  readonly pitchX: number;
  readonly pitchY: number;
  /** Outer hex vertices in normalized coordinates (present only for `hexagon`). */
  readonly hexVertices?: readonly MosaicPoint[];
}

/** Precomputed 3×3 OKLab spatial descriptor and saliency focus for one candidate source photo. */
export interface MosaicPhotoDescriptor {
  readonly photoId: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** Normalized saliency crop center (0..1 across and down) for the current tile aspect. */
  readonly cropX: number;
  readonly cropY: number;
  /** 27 floats: 9 sub-cells (3×3 row-major) × [L, a, b] in OKLab. */
  readonly oklab3x3: Float32Array;
}

/** Target tile descriptor sampled from the large picture. */
export interface MosaicTargetTile {
  readonly cell: MosaicTileCell;
  /** 27 floats: 9 sub-cells (3×3 row-major) × [L, a, b] in OKLab. */
  readonly oklab3x3: Float32Array;
  /** 27 bytes (0..255): 9 sub-cells (3×3 row-major) × [R, G, B] in sRGB for smooth photographic tinting. */
  readonly srgb3x3: Uint8Array;
  /** Internal tone/color variance of the tile; higher-detail tiles (eyes, edges) are matched first. */
  readonly detailWeight: number;
}

/** One tile's chosen photo assignment inside a computed mosaic plan. */
export interface MosaicTileAssignment {
  readonly tileIndex: number;
  readonly photoIndex: number;
  readonly distance: number;
  readonly manual: boolean;
}

/** Full mosaic layout and assignment plan. */
export interface MosaicPlan {
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly shape: MosaicTileShape;
  readonly columns: number;
  readonly rows: number;
  readonly gapRatio: number;
  readonly cells: readonly MosaicTileCell[];
  readonly targetTiles: readonly MosaicTargetTile[];
  readonly assignments: readonly MosaicTileAssignment[];
  readonly usedUniqueCount: number;
  readonly totalPhotos: number;
  readonly minSamePhotoDistance: number;
}

/** User-adjustable controls of the Photo Mosaic builder. */
export interface MosaicSettings {
  readonly shape: MosaicTileShape;
  /** Number of tiles across the target picture's width. */
  readonly columns: number;
  /** Tile gap as a fraction of tile width (0 = none, up to 0.10 = fine). */
  readonly gapRatio: number;
  readonly gapColor: MosaicGapColor;
  /** 0 = pure untouched photos ("True photos"), 1 = full target tone match ("True picture"). */
  readonly tintStrength: number;
}

/** Default settings: square tiles, rich detail, subtle fine gap, well on the side of true photos. */
export const DEFAULT_MOSAIC_SETTINGS: MosaicSettings = {
  shape: 'square',
  columns: 46,
  gapRatio: 0.02,
  gapColor: 'dark',
  tintStrength: 0.25,
};

/** Minimum number of source photos required for a believable, non-repetitive mosaic. */
export const MIN_MOSAIC_PHOTOS = 30;

/** Required tile spacing between occurrences of the same photo ("not within five tiles"). */
export const MOSAIC_MIN_REPEAT_DISTANCE = 5;

/** Maximum output long edge supported by streaming tile-by-tile print export. */
export const MOSAIC_MAX_PRINT_EDGE = 20_000;

/** Concrete RGB background for tile gaps. */
export function mosaicGapRgb(color: MosaicGapColor): readonly [number, number, number] {
  if (color === 'light') return [246, 246, 248];
  if (color === 'neutral') return [128, 128, 132];
  return [18, 18, 20];
}
