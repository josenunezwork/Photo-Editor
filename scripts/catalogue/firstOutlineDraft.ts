import type { MethodRunRow } from './methodRun';

/** What the release's report and its readers know of `firstOutline.ts`, without its models. */
export const FIRST_OUTLINE_FOLDER = 'first-outline';
export const FIRST_OUTLINE_NOTE = 'The outline is a first guess at what is sold here. It can be the wrong thing, miss a part or keep a shadow. Nothing has checked it, so compare it with the original.';
/** The only reason to hold a photo that was finished with it: read alone, that run releases nothing either. */
export const FIRST_OUTLINE_HOLD = `first-outline: ${FIRST_OUTLINE_NOTE}`;

export interface FirstOutlines {
  readonly summary: { readonly asked: number; readonly shown: number; readonly failed?: number; readonly unavailable?: string };
  /** Method's row for each photo with a picture to show, and the folder, relative to the release, that holds it. */
  readonly shown: ReadonlyMap<string, { readonly row: MethodRunRow; readonly folder: string }>;
  /** Photos with a person in them, seen before a picture was tried: they are held as that, not for their ground. */
  readonly people?: ReadonlySet<string>;
}
export const firstOutlineLine = ({ asked, shown, unavailable }: FirstOutlines['summary']): string =>
  `first outline: ${asked} held photo(s) tried, ${shown} with a picture to look at` + (unavailable ? `; it could not finish (${unavailable})` : '');
