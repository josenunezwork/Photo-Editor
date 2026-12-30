/** What the page and `knowCut.worker.ts` say to each other. The finder has a port of its own; SAM stays on the page. */
import type { KeptCut } from './keptCuts';
import type { KnowAsk } from './knowCut';
import type { Pixels } from './types';

export type SamCall = 'byName' | 'inBox';
export type ToKnowWorker = { readonly start: { readonly ask: KnowAsk; readonly photo: Pixels; readonly finder: MessagePort; readonly hasSam: boolean } } | { readonly answers: number; readonly value: unknown } | { readonly answers: number; readonly why: string };
export type FromKnowWorker = { readonly call: number; readonly what: SamCall; readonly given: readonly unknown[] } | { readonly kept: KeptCut } | { readonly why: string };
