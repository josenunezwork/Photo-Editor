import type { MethodRunRow } from './methodRun';

export const FIRST_OUTLINE_FOLDER = 'first-outline';
export const FIRST_OUTLINE_NOTE = 'The outline is a first guess at what is sold here. It can be the wrong thing, miss a part or keep a shadow. Nothing has checked it, so compare it with the original.';
export const FIRST_OUTLINE_HOLD = `first-outline: ${FIRST_OUTLINE_NOTE}`;

export interface FirstOutlines {
  readonly summary: { readonly asked: number; readonly shown: number; readonly failed?: number; readonly unavailable?: string };
  readonly shown: ReadonlyMap<string, { readonly row: MethodRunRow; readonly folder: string }>;
  readonly people?: ReadonlySet<string>;
}
export const firstOutlineLine = ({ asked, shown, unavailable }: FirstOutlines['summary']): string =>
  `first outline: ${asked} held photo(s) tried, ${shown} with a picture to look at` + (unavailable ? `; it could not finish (${unavailable})` : '');
