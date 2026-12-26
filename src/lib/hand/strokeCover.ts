import { feelFor, LEAST_SURE } from './feel';
import { rounded, type HandTask } from './play';
import { coverAlong, coverInside, thinEnds, type HandCover } from './shape';
import type { HandPoint } from './snapPath';

/** Where a stroke works, after feeling for its edge or line, with the words and numbers that go into its report. */
export function strokeCover({ photo, stroke, scale }: HandTask): { readonly line: readonly (HandPoint & { readonly press: number })[]; readonly cover: HandCover | null; readonly note: string; readonly numbers: Record<string, number> } {
  const felt = feelFor(photo, stroke, scale), line = stroke.area ? felt.line : thinEnds(felt.line, stroke.taper), held = stroke.hold !== 'none';
  const cover = stroke.area ? coverInside(line, stroke.soft, photo) : coverAlong(line, stroke.size, stroke.soft, photo);
  return {
    line, cover: cover?.data.some((v) => v > 0) ? cover : null,
    note: held && felt.sure < LEAST_SURE ? ` No clear ${stroke.hold} lies there, so the path was used as given.` : '',
    numbers: held ? { moved: rounded(felt.moved / scale, 1), sure: rounded(felt.sure) } : {},
  };
}

export const OUTSIDE = 'The path lies outside the photo.';
