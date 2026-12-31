/** What the page and `cutOut.worker.ts` say to each other. The finders, the eyes and everything paid stay on the page: the worker only asks for them. */
import type { Cut, CutAsk } from './cutOut';

export const ASKED_BACK = ['find', 'findSmall', 'byName', 'inBox', 'eye', 'exact'] as const;
export type AskedBack = (typeof ASKED_BACK)[number];
export interface CutStart { readonly ask: Pick<CutAsk, 'photo' | 'thing' | 'box' | 'exactFor' | 'isClose'>; /** Which of them there are. */ readonly has: readonly AskedBack[] }
export type ToWorker = { readonly start: CutStart } | { readonly answers: number; readonly value: unknown } | { readonly answers: number; readonly isFailed: true };
/** `failed`: the call that ended it, when it was one of those above; its error never leaves the page. */
export type ToPage = { readonly call: number; readonly what: AskedBack; readonly given: readonly unknown[] } | { readonly done: Cut } | { readonly failed: number | null; readonly why: string };
