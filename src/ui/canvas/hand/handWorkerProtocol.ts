import type { HandFault, HandPlan, HandStroke } from '@/lib/hand/contract';
import type { ExactAsk } from '@/lib/hand/exactRun';
import type { HandLook } from '@/lib/hand/look';
import type { MatchedLight, MatchLightOptions, RoughStroke } from '@/lib/hand/matchLight';
import type { NaturalTintOptions } from '@/lib/hand/naturalTint';
import type { HandPatch } from '@/lib/hand/patch';
import type { facePlaces } from '@/lib/hand/placesFace';
import type { HandAnswer, HandWork } from '@/lib/hand/play';
import type { HandCover } from '@/lib/hand/shape';
import type { HandPhoto, HandPoint } from '@/lib/hand/snapPath';
import type { HandThing } from '@/lib/hand/thing';
import type { HairStroke } from '@/lib/selection/hairBand';
import type { FoundFold } from '@/tools/paint/healAlong';

/** What the page asks of the hand's worker: one plan, then only what it asks for in between: fills, natural colors, hair, folds, exact tools and looks at a healed line. */
export type HandWorkerAsk =
  | { readonly kind: 'play'; readonly req: number; readonly photo: HandPhoto; readonly plan: HandPlan; readonly things: readonly (HandThing | null)[]; /** The large fill model is on this device. */ readonly isLarge?: boolean }
  | { readonly kind: 'filled'; readonly id: number; readonly pixels: Uint8ClampedArray | null }
  | { readonly kind: 'colored'; readonly id: number; readonly patch: HandPatch | null }
  | { readonly kind: 'matched'; readonly id: number; readonly light: MatchedLight | null }
  | { readonly kind: 'haired'; readonly id: number; readonly mask: Float32Array | null }
  | { readonly kind: 'folded'; readonly id: number; readonly fold: FoundFold | null }
  | { readonly kind: 'exacted'; readonly id: number; readonly done: HandAnswer | null }
  | { readonly kind: 'pushed'; readonly id: number; readonly done: HandAnswer | null }
  | { readonly kind: 'judged'; readonly id: number; readonly shows: number | null };

export type HandWorkerAnswer =
  | { readonly kind: 'stroke'; readonly req: number; readonly index: number }
  | { readonly kind: 'played'; readonly req: number; readonly works: readonly HandWork[] }
  | { readonly kind: 'fill'; readonly id: number; readonly req: number; readonly pixels: Uint8ClampedArray; readonly state: Uint8Array; readonly width: number; readonly height: number; readonly isThing?: boolean }
  | { readonly kind: 'natural'; readonly id: number; readonly req: number; readonly photo: HandPhoto; readonly cover: HandCover; readonly options: NaturalTintOptions }
  | { readonly kind: 'match'; readonly id: number; readonly req: number; readonly ask: HandLightAsk }
  | { readonly kind: 'hair'; readonly id: number; readonly req: number; readonly mask: Float32Array; readonly width: number; readonly height: number; readonly photo: HandPhoto; readonly strokes: readonly HairStroke[] }
  | { readonly kind: 'fold'; readonly id: number; readonly req: number; readonly pixels: Uint8Array; readonly width: number; readonly height: number; readonly way: readonly HandPoint[]; readonly radius: number }
  | { readonly kind: 'exact'; readonly id: number; readonly req: number; readonly ask: ExactAsk }
  | { readonly kind: 'push'; readonly id: number; readonly req: number; readonly photo: HandPhoto; readonly stroke: HandStroke; readonly scale: number }
  | { readonly kind: 'judge'; readonly id: number; readonly req: number; readonly photo: HandPhoto; readonly patch: HandPatch }
  | { readonly kind: 'failed'; readonly req: number };

/** What `handLight.worker` is asked; it answers once, with the light it found or null. */
export interface HandLightAsk { readonly photo: HandPhoto; readonly strokes: readonly RoughStroke[]; readonly options: MatchLightOptions }

/** What `handFold.worker` is asked; it answers once, with the fold it found or null. */
export interface HandFoldAsk { readonly photo: { readonly width: number; readonly height: number; readonly data: Uint8Array }; readonly way: readonly HandPoint[]; readonly radius: number }

/** What `handFind.worker` is asked: the picture of the whole photo, what to look for in it, and the faces that the app's face finder told, in its pixels. It answers once. */
export interface HandFindAsk { readonly photo: HandPhoto; readonly what: HandFault; readonly faces: Parameters<typeof facePlaces>[1] }

/** What `handLook.worker` is asked, and what it answers; neither field when it failed. */
export type HandLookAsk = { readonly id: number; readonly photo: HandPhoto } & ({ readonly kind: 'look' } | { readonly kind: 'traces'; readonly patch: HandPatch });
export interface HandLookAnswer { readonly id: number; readonly look?: HandLook; readonly shows?: number }

/** What `handPush.worker` is asked, and what it answers; null when it failed. */
export interface HandPushAsk { readonly photo: HandPhoto; readonly stroke: HandStroke; readonly scale: number }
export interface HandPushAnswer { readonly done: HandAnswer | null }
