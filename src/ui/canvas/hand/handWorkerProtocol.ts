import type { HandPlan } from '@/lib/hand/contract';
import type { ExactAsk } from '@/lib/hand/exactRun';
import type { HandLook } from '@/lib/hand/look';
import type { NaturalTintOptions } from '@/lib/hand/naturalTint';
import type { HandPatch } from '@/lib/hand/patch';
import type { HandAnswer, HandWork } from '@/lib/hand/play';
import type { HandCover } from '@/lib/hand/shape';
import type { HandPhoto, HandPoint } from '@/lib/hand/snapPath';
import type { HandThing } from '@/lib/hand/thing';
import type { HairStroke } from '@/lib/selection/hairBand';
import type { FoundFold } from '@/tools/paint/healAlong';

/** What the page asks of the hand's worker: one look or one plan, then only the fills, natural colors, hair or fold passes and exact tools it asks for in between. */
export type HandWorkerAsk =
  | { readonly kind: 'look'; readonly req: number; readonly photo: HandPhoto }
  | { readonly kind: 'play'; readonly req: number; readonly photo: HandPhoto; readonly plan: HandPlan; readonly things: readonly (HandThing | null)[] }
  | { readonly kind: 'filled'; readonly id: number; readonly pixels: Uint8ClampedArray | null }
  | { readonly kind: 'colored'; readonly id: number; readonly patch: HandPatch | null }
  | { readonly kind: 'haired'; readonly id: number; readonly mask: Float32Array | null }
  | { readonly kind: 'folded'; readonly id: number; readonly fold: FoundFold | null }
  | { readonly kind: 'exacted'; readonly id: number; readonly done: HandAnswer | null };

export type HandWorkerAnswer =
  | { readonly kind: 'looked'; readonly req: number; readonly look: HandLook }
  | { readonly kind: 'stroke'; readonly req: number; readonly index: number }
  | { readonly kind: 'played'; readonly req: number; readonly works: readonly HandWork[] }
  | { readonly kind: 'fill'; readonly id: number; readonly req: number; readonly pixels: Uint8ClampedArray; readonly state: Uint8Array; readonly width: number; readonly height: number; readonly isThing?: boolean }
  | { readonly kind: 'natural'; readonly id: number; readonly req: number; readonly photo: HandPhoto; readonly cover: HandCover; readonly options: NaturalTintOptions }
  | { readonly kind: 'hair';readonly id: number; readonly req: number; readonly mask: Float32Array; readonly width: number; readonly height: number; readonly photo: HandPhoto; readonly strokes: readonly HairStroke[] }
  | { readonly kind: 'fold'; readonly id: number; readonly req: number; readonly pixels: Uint8Array; readonly width: number; readonly height: number; readonly way: readonly HandPoint[]; readonly radius: number }
  | { readonly kind: 'exact'; readonly id: number; readonly req: number; readonly ask: ExactAsk }
  | { readonly kind: 'failed'; readonly req: number };
