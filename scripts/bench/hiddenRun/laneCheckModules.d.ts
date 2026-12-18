// Ambient module types for scripts/laneCheck/*.mjs helpers imported by bench harnesses.
declare module '*laneCheck/photoScenes.mjs' {
  export const REFUSED: RegExp;
  export const LIN: Float32Array;
  export const CHANGES: readonly string[];
  export const SCENE_NAMES: readonly string[];
  export const BACKDROPS: Readonly<Record<'white' | 'cream' | 'grey', readonly [number, number, number]>>;
  export interface DrawnScene {
    readonly w: number;
    readonly h: number;
    readonly d: Uint8Array;
    readonly truth: {
      readonly cover: Float32Array;
      readonly fg: Float32Array;
      readonly light: Float32Array;
    };
  }
  export function toSrgb(v: number): number;
  export function drawScene(name: string, backdrop: 'white' | 'cream' | 'grey', scale: number, changed?: string): DrawnScene;
  export function saveJpeg(file: string, im: { readonly w: number; readonly h: number; readonly d: Uint8Array }): void;
}

declare module '*laneCheck/photos.mjs' {
  export const PHOTO_NAMES: readonly string[];
  export function photo(name: string): Buffer;
}
