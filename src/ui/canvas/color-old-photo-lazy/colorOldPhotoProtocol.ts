import type { HandNatural } from '@/lib/hand/contract';
import type { NaturalTintOptions } from '@/lib/hand/naturalTint';
import type { HandPatch } from '@/lib/hand/patch';
import type { HandCover } from '@/lib/hand/shape';
import type { HandPhoto, HandPoint } from '@/lib/hand/snapPath';
import type { PersonClassMaps } from '@/lib/colorOldPhoto/segmentClickedThing';
import type { SwatchPreviewTile } from '@/lib/colorOldPhoto/previewTiles';

export type RestMood = 'fit' | 'warm' | 'cool';

export interface ColorThingSpec {
  readonly id: string;
  readonly cover: HandCover;
  readonly material: HandNatural | null;
  readonly hex: string;
  readonly strength: number;
  readonly visible: boolean;
}

export type ColorOldPhotoWorkerRequest =
  /** One color for a photo that comes along, as Ask's strokes need it: no window is open for it. */
  | { readonly id: number; readonly kind: 'tint'; readonly photo: HandPhoto; readonly cover: HandCover; readonly options: NaturalTintOptions }
  | {
      readonly id: number;
      readonly kind: 'init';
      readonly width: number;
      readonly height: number;
      readonly pixels: ArrayBuffer;
      readonly person: PersonClassMaps | null;
      readonly sky: { readonly width: number; readonly height: number; readonly alpha8: Uint8Array } | null;
    }
  | {
      readonly id: number;
      readonly kind: 'prepare-finder';
    }
  | {
      readonly id: number;
      readonly kind: 'update-priors';
      readonly person: PersonClassMaps | null;
      readonly sky: { readonly width: number; readonly height: number; readonly alpha8: Uint8Array } | null;
    }
  | {
      readonly id: number;
      readonly kind: 'segment';
      readonly point: HandPoint;
      readonly found: { readonly part: HandCover | null; readonly whole: HandCover | null } | null;
      readonly wantsMore: boolean;
      readonly baseCover: HandCover | null;
      readonly combine: 'replace' | 'add' | 'subtract';
      readonly existingCovers: readonly { readonly id: string; readonly cover: HandCover }[];
      /** What the thing is said to be, when this click only takes more or less of it. */
      readonly material: HandNatural | null;
    }
  | {
      readonly id: number;
      readonly kind: 'previews';
      readonly cover: HandCover;
      readonly material: HandNatural;
    }
  | {
      readonly id: number;
      readonly kind: 'render-thing';
      readonly cover: HandCover;
      /** The things whose layers lie on this one. */
      readonly above: readonly HandCover[];
      readonly material: HandNatural | null;
      readonly hex: string;
    }
  | {
      readonly id: number;
      readonly kind: 'render-rest';
      readonly things: readonly { readonly cover: HandCover; readonly hex: string; readonly strength: number }[];
      readonly mood: RestMood;
    }
  | {
      readonly id: number;
      readonly kind: 'render-full';
      readonly fullWidth: number;
      readonly fullHeight: number;
      readonly fullPixels: ArrayBuffer;
      readonly things: readonly ColorThingSpec[];
      readonly restEnabled: boolean;
      readonly restMood: RestMood;
      readonly restStrength: number;
    };

export type ColorOldPhotoWorkerResponse =
  | { readonly id: number; readonly kind: 'inited'; readonly hasPaperTone: boolean; readonly hasColor: boolean; readonly hasSureFading?: boolean }
  | { readonly id: number; readonly kind: 'prepared-finder'; readonly pixels: ArrayBuffer | null }
  | {
      readonly id: number;
      readonly kind: 'segmented';
      readonly matchedExistingId: string | null;
      readonly isSure: boolean;
      readonly cover: HandCover | null;
      /** True when a click inside the active cover expanded it rather than opening a distinct thing on top. */
      readonly expanded?: boolean;
      readonly guess: HandNatural;
      readonly suggestions: readonly HandNatural[];
      readonly swatchIndex: number;
      readonly previews: readonly SwatchPreviewTile[];
    }
  | { readonly id: number; readonly kind: 'previews'; readonly previews: readonly SwatchPreviewTile[] }
  | { readonly id: number; readonly kind: 'rendered-thing'; readonly patch: HandPatch | null }
  | { readonly id: number; readonly kind: 'rendered-rest'; readonly patch: HandPatch | null }
  | { readonly id: number; readonly kind: 'progress'; readonly share: number }
  | {
      readonly id: number;
      readonly kind: 'rendered-full';
      readonly thingPatches: readonly { readonly id: string; readonly patch: HandPatch | null }[];
      readonly restPatch: HandPatch | null;
    }
  | { readonly id: number; readonly kind: 'failed'; readonly reason: string };
