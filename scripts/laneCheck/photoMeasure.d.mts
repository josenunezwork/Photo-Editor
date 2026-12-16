export type Point = readonly [number, number];
export interface PhotoPicture { readonly out: Uint8Array; readonly mask: Uint8Array }
export interface PhotoTruth { readonly cover: Float32Array; readonly fg: Float32Array; readonly light: Float32Array }
export interface PhotoMeasures {
  readonly lost: { readonly pct: number; readonly px: number; readonly at: Point | null };
  readonly unclear: { readonly pct: number; readonly px: number; readonly at: Point | null };
  readonly left: readonly number[];
  readonly edge: readonly number[];
  readonly patch: { readonly rise: number; readonly at: Point | null };
  readonly streak: readonly number[];
  readonly streakAt: Point | null;
}
export interface PhotoSide { readonly state: 'done' | 'held' | 'failed'; readonly why?: string; readonly refusedAtKeep?: string; readonly centre?: number; readonly keepGap?: number }
export const MARGINS: Readonly<Record<'lostPct' | 'lostPx' | 'leftPct' | 'edge' | 'patch' | 'streakPct' | 'centre' | 'keepPct', number>>;
export function hash(...parts: (string | Uint8Array)[]): string;
export function resultKey(checkerKey: string, codeKey: string, photoKey: string, caseId: string): string;
export function unknownInputs(inputs: Partial<Record<'outline' | 'settings' | 'uniforms', readonly string[]>>): string | null;
export function keepGap(preview: Uint8Array, kept: Uint8Array, w: number, h: number, product: number): number;
export function measure(input: {
  readonly src: Uint8Array; readonly w: number; readonly h: number; readonly truth?: PhotoTruth;
  readonly background: readonly number[]; readonly base: PhotoPicture; readonly branch: PhotoPicture;
}): PhotoMeasures;
export function judge(base: PhotoSide, branch: PhotoSide, m: PhotoMeasures | null, margins?: typeof MARGINS): {
  readonly verdict: 'WORSE' | 'HELD' | 'LOOK' | 'BETTER' | 'SAME'; readonly score: number; readonly why: string; readonly at: Point | null;
};
