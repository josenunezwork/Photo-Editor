/** What the page and the worker of the last check say to each other. */
import type { CutEyeAsk } from './cutEye';
import type { SureAsk, SureCut } from './sureCut';

export type ToSure = (Pick<SureAsk, 'one' | 'photo'> & { readonly hasEye: boolean }) | { readonly said: string | null };
export type FromSure = { readonly ask: CutEyeAsk } | { readonly done: SureCut } | { readonly failed: string };
