import type { HandPlan } from '@/lib/hand/contract';
import type { HandLook } from '@/lib/hand/look';
import type { HandFillOptions, HandWork } from '@/lib/hand/play';
import type { HandPhoto } from '@/lib/hand/snapPath';
import type { HandThing } from '@/lib/hand/thing';

/** What the page asks of the hand's worker: one look or one plan, then only the fills it was asked for in between. */
export type HandWorkerAsk =
  | { readonly kind: 'look'; readonly photo: HandPhoto }
  | { readonly kind: 'play'; readonly photo: HandPhoto; readonly plan: HandPlan; readonly things: readonly (HandThing | null)[] }
  | { readonly kind: 'filled'; readonly id: number; readonly pixels: Uint8ClampedArray | null };

export type HandWorkerAnswer =
  | { readonly kind: 'looked'; readonly look: HandLook }
  | { readonly kind: 'stroke'; readonly index: number }
  | { readonly kind: 'played'; readonly works: readonly HandWork[] }
  | { readonly kind: 'fill'; readonly id: number; readonly pixels: Uint8ClampedArray; readonly state: Uint8Array; readonly width: number; readonly height: number; readonly options?: HandFillOptions }
  | { readonly kind: 'failed' };
