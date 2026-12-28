/** What the window of Join into a Panorama and `panorama.worker.ts` say to each other. */

export interface PanoramaPhotoInput {
  readonly name: string;
  readonly file: File;
  /** The first bytes of the original, where `file` is a copy made from it: the copy has lost the length of the lens. */
  readonly exifHeader?: ArrayBuffer;
  /** Display dimensions probed from the image header without decoding full pixels. */
  readonly fullWidth?: number;
  readonly fullHeight?: number;
}

/** The largest picture this computer can open. */
export interface PanoramaLimits {
  readonly maxTextureSize: number;
  readonly maxOutputPixels: number;
}

export type ExcludedPhotoReason = 'low-detail' | 'too-little-overlap' | 'different-scene';

export interface ExcludedPanoramaPhoto {
  readonly shotIndex: number;
  readonly name: string;
  readonly reason: ExcludedPhotoReason;
  readonly suggestedSide: 'left' | 'right';
  readonly neighborName: string;
}

/** What the photos turned out to be. */
export interface PanoramaFound {
  readonly matchedCount: number;
  /** Photos that do not overlap the others, and photos that could not be opened: both are left out. */
  readonly excludedNames: readonly string[];
  readonly excludedPhotos?: readonly ExcludedPanoramaPhoto[];
  readonly unreadableNames: readonly string[];
  /** The one at the left end. */
  readonly firstName: string;
  readonly lastName?: string;
  /** True when camera-motion leveling is under-constrained and image straight-line refinement should run. */
  readonly needsHorizonRefine?: boolean;
  readonly horizonRefineMode?: 'none' | 'sure' | 'full';
  /** True when the matched photos form a vertical stack rather than a horizontal row. */
  readonly isVertical?: boolean;
}

export interface ManualShotPlacement {
  readonly shotIndex: number;
  readonly side: 'left' | 'right';
  readonly overlapFrac: number;
  readonly shiftYFrac: number;
  readonly commit: boolean;
}

/** The two choices a person has. */
export interface PanoramaView {
  readonly cropToRectangle: boolean;
  readonly horizonTiltDeg: number;
}

export interface PanoramaOutputSizeInfo {
  /** Native pixel dimensions the joined photos actually hold. */
  readonly nativeWidth: number;
  readonly nativeHeight: number;
  /** Final dimensions capped to the app's graphics & memory limits. */
  readonly finalWidth: number;
  readonly finalHeight: number;
  /** True when the panorama had to be reduced to fit the app's limit. */
  readonly wasReduced: boolean;
}

export interface PanoramaTile {
  readonly tileIndex: number;
  readonly tileCount: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export type PanoramaWorkerRequest = { readonly requestId: number } & (
  | { readonly kind: 'analyze'; readonly inputs: readonly PanoramaPhotoInput[]; readonly limits: PanoramaLimits }
  | { readonly kind: 'preview'; readonly view: PanoramaView; readonly sharp: boolean }
  | { readonly kind: 'place-manual'; readonly placement: ManualShotPlacement | null }
  | { readonly kind: 'build'; readonly view: PanoramaView }
  /** The answer to a tile. The next one is made only then, so that never more than one is on its way. */
  | { readonly kind: 'tile-done'; readonly proceed: boolean }
);

export type PanoramaWorkerReply = { readonly requestId: number } & (
  | { readonly kind: 'progress'; readonly fraction: number; readonly step: string }
  | { readonly kind: 'analyzed' } & PanoramaFound
  | { readonly kind: 'previewed'; readonly width: number; readonly height: number; readonly rgba: ArrayBuffer; readonly sizeInfo: PanoramaOutputSizeInfo }
  | { readonly kind: 'tile'; readonly rgba: ArrayBuffer } & PanoramaTile
  | { readonly kind: 'built' }
  | { readonly kind: 'error'; readonly message: string }
);
