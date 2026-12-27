import { feelFor, LEAST_SURE } from './feel';
import { rounded, type HandTask } from './play';
import { rimOf, type HandRim } from './rim';
import { coverOfPen } from './pens';
import { coverInside, rectAround, steadied, thinEnds, type HandCover } from './shape';
import { withHair } from './hair';
import type { HandPoint } from './snapPath';
import { coverOfThing } from './thing';

/** Where a stroke works, after feeling for its edge or line, with the words and numbers that go into its report. */
export async function strokeCover({ photo, stroke, scale, thing, ports, signal }: HandTask): Promise<{ readonly line: readonly (HandPoint & { readonly press: number })[]; readonly cover: HandCover | null; readonly mix: HandRim['mix']; readonly hasRim: HandRim['has'] | null; readonly note: string; readonly numbers: Record<string, number> }> {
  if (thing) {
    const { line, ...own } = await coverOfThing(photo, thing, stroke.soft, scale, stroke.hair, ports, signal), box = line.length ? rectAround(line, 0, photo) : null;
    return { line: line.map((p) => ({ ...p, press: 1 })), ...own, note: '', numbers: { thingWide: Math.round((box?.w ?? 0) / scale), thingHigh: Math.round((box?.h ?? 0) / scale) } };
  }
  const felt = feelFor(photo, stroke, scale);
  // A drawn line that shows every jump of the edge looks torn. Tint, light and healing need the edge itself.
  const calm = stroke.tool === 'paint' && stroke.hold === 'edge' && !stroke.corners && felt.sure >= LEAST_SURE ? steadied(felt.line, stroke.size) : felt.line;
  const line = stroke.area ? felt.line : thinEnds(calm, stroke.taper), held = stroke.hold !== 'none';
  const drawn = stroke.area ? coverInside(line, stroke.soft, photo) : coverOfPen(stroke.pen, line, stroke.size, stroke.soft, photo);
  // An outline that lies on the edge of a thing, with a crisp rim: every pixel there takes the thing's own share.
  const rim = drawn && stroke.area && !stroke.hair && stroke.hold === 'edge' && felt.sure >= LEAST_SURE && stroke.soft <= 3 * Math.max(1, scale) ? rimOf(photo, [line], drawn, scale) : null;
  const cover = rim?.cover ?? (drawn && stroke.area && stroke.hair ? await withHair(photo, drawn, [line], stroke.hair, ports.hair, signal) : drawn);
  let nonEmpty = false;
  if (cover) for (let i = 0; i < cover.data.length; i += 1) if (cover.data[i]! > 0) { nonEmpty = true; break; }
  return {
    line, cover: nonEmpty ? cover : null, mix: rim?.mix ?? (() => null), hasRim: rim?.has ?? null,
    note: held && felt.sure < LEAST_SURE ? ` No clear ${stroke.hold} lies there, so the path was used as given.` : '',
    numbers: held ? { moved: rounded(felt.moved / scale, 1), sure: rounded(felt.sure) } : {},
  };
}

export const OUTSIDE = 'The path lies outside the photo.';
