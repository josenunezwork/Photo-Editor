declare module '*laneCheck/photoScenes.mjs' {
  export const REFUSED: RegExp;
  export const LIN: Float32Array;
  export const CHANGES: readonly ('mirror' | 'crop1' | 'q85' | 'x115' | 'turn2')[];
  export const SCENE_NAMES: readonly string[];
  export const BACKDROPS: Readonly<Record<'white' | 'cream' | 'grey', readonly [number, number, number]>>;

  export interface SceneTruth {
    readonly cover: Float32Array;
    readonly fg: Float32Array;
    readonly light: Float32Array;
  }

  export interface DrawnScene {
    readonly w: number;
    readonly h: number;
    readonly d: Uint8Array;
    readonly truth: SceneTruth;
  }

  export function toSrgb(v: number): number;
  export function saveJpeg(file: string, im: { readonly w: number; readonly h: number; readonly d: Uint8Array }): void;
  export function shrink(im: { readonly w: number; readonly h: number; readonly d: Uint8Array }, longest: number): { w: number; h: number; d: Uint8Array };
  export function drawScene(name: string, backdrop: string, scale: number, changed?: string): DrawnScene;
}
