import type { HandPlan } from '@/lib/hand/contract';
import type { HandLook } from '@/lib/hand/look';
import type { HandPatch } from '@/lib/hand/patch';
import type { HandWork } from '@/lib/hand/play';
import type { HandPhoto, HandPoint } from '@/lib/hand/snapPath';
import type { HandThing } from '@/lib/hand/thing';
import type { HairStroke } from '@/lib/selection/hairBand';
import type { FoundFold } from '@/tools/paint/healAlong';

/** What the page asks of the hand's worker: one plan, then only what it asks for in between, fills, hair, folds and looks at a healed line. */
export type HandWorkerAsk =
  | { readonly kind: 'play'; readonly req: number; readonly photo: HandPhoto; readonly plan: HandPlan; readonly things: readonly (HandThing | null)[] }
  | { readonly kind: 'filled'; readonly id: number; readonly pixels: Uint8ClampedArray | null }
  | { readonly kind: 'haired'; readonly id: number; readonly mask: Float32Array | null }
  | { readonly kind: 'folded'; readonly id: number; readonly fold: FoundFold | null }
  | { readonly kind: 'judged'; readonly id: number; readonly shows: number | null };

export type HandWorkerAnswer =
  | { readonly kind: 'stroke'; readonly req: number; readonly index: number }
  | { readonly kind: 'played'; readonly req: number; readonly works: readonly HandWork[] }
  | { readonly kind: 'fill'; readonly id: number; readonly req: number; readonly pixels: Uint8ClampedArray; readonly state: Uint8Array; readonly width: number; readonly height: number; readonly isThing?: boolean }
  | { readonly kind: 'hair'; readonly id: number; readonly req: number; readonly mask: Float32Array; readonly width: number; readonly height: number; readonly photo: HandPhoto; readonly strokes: readonly HairStroke[] }
  | { readonly kind: 'fold'; readonly id: number; readonly req: number; readonly pixels: Uint8Array; readonly width: number; readonly height: number; readonly way: readonly HandPoint[]; readonly radius: number }
  | { readonly kind: 'judge'; readonly id: number; readonly req: number; readonly photo: HandPhoto; readonly patch: HandPatch; readonly scale: number }
  | { readonly kind: 'failed'; readonly req: number };

/** What `handLook.worker` is asked, and what it answers; neither field when it failed. */
export type HandLookAsk = { readonly id: number; readonly photo: HandPhoto } & ({ readonly kind: 'look' } | { readonly kind: 'traces'; readonly patch: HandPatch; readonly scale: number });
export interface HandLookAnswer { readonly id: number; readonly look?: HandLook; readonly shows?: number }
