import type { HandPlan } from '@/lib/hand/contract';
import type { HandLook } from '@/lib/hand/look';
import type { NaturalTintOptions } from '@/lib/hand/naturalTint';
import type { HandPatch } from '@/lib/hand/patch';
import type { HandWork } from '@/lib/hand/play';
import type { HandCover } from '@/lib/hand/shape';
import type { HandPhoto } from '@/lib/hand/snapPath';
import type { HandThing } from '@/lib/hand/thing';

/** What the page asks of the hand's worker: one look or one plan, then only the fills and natural colors it was asked for in between. */
export type HandWorkerAsk =
  | { readonly kind: 'look'; readonly photo: HandPhoto }
  | { readonly kind: 'play'; readonly photo: HandPhoto; readonly plan: HandPlan; readonly things: readonly (HandThing | null)[] }
  | { readonly kind: 'filled'; readonly id: number; readonly pixels: Uint8ClampedArray | null }
  | { readonly kind: 'colored'; readonly id: number; readonly patch: HandPatch | null };

export type HandWorkerAnswer =
  | { readonly kind: 'looked'; readonly look: HandLook }
  | { readonly kind: 'stroke'; readonly index: number }
  | { readonly kind: 'played'; readonly works: readonly HandWork[] }
  | { readonly kind: 'fill'; readonly id: number; readonly pixels: Uint8ClampedArray; readonly state: Uint8Array; readonly width: number; readonly height: number }
  | { readonly kind: 'natural'; readonly id: number; readonly photo: HandPhoto; readonly cover: HandCover; readonly options: NaturalTintOptions }
  | { readonly kind: 'failed' };
