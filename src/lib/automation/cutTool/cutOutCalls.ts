/** What the page and `cutOut.worker.ts` say to each other. The finders, the eyes and everything paid stay on the page: the worker only asks for them. */
import type { ToPage as Back, ToWorker as To } from './aside';
import type { Cut, CutAsk } from './cutOut';

export const ASKED_BACK = ['find', 'findSmall', 'byName', 'inBox', 'eye', 'exact'] as const;
export type AskedBack = (typeof ASKED_BACK)[number];
export interface CutStart { readonly ask: Pick<CutAsk, 'photo' | 'thing' | 'box' | 'exactFor' | 'isClose'>; /** Which of them there are. */ readonly has: readonly AskedBack[] }
export type ToWorker = To<CutStart>;
export type ToPage = Back<Cut>;
