/** The finished pictures of a program, each beside the given photo it still is: what the one who looks at them is handed. */
import type { Pixels } from '@/lib/automation/askChain/types';
import type { Finished } from '@/lib/automation/askLook/look';
import { sheetOf, smaller } from '@/lib/automation/programBox/kit/sheet';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { dimensionText } from '@/lib/shell/copyFormat';

/** More than these are not looked at one by one; that is told, never passed over. */
export const MOST_LOOKED_AT = 6;
const ON_SHEET = 12, EDGE = 320;
/** Of a photo that was changed, so much is still as it was, within so many of 255. */
const LEAST_LEFT = 0.15, SAME = 10, EACH = 7;

function shareLeft(was: Pixels, now: Pixels): number {
  if (was.width !== now.width || was.height !== now.height) return 0;
  let same = 0, all = 0;
  for (let at = 0; at < was.data.length; at += EACH * 4) { all += 1; if (Math.abs(was.data[at]! - now.data[at]!) <= SAME && Math.abs(was.data[at + 1]! - now.data[at + 1]!) <= SAME && Math.abs(was.data[at + 2]! - now.data[at + 2]!) <= SAME && now.data[at + 3]! > 250) same += 1; }
  return same / all;
}

/** Somebody who names a size, or wants it small, gets it. */
const NAMES_A_SIZE = /\d{3}|\b(?:small|half|quarter|shrink|reduce|resize|thumb|icon|web|e?-?mail)/iu;
/** A program that worked on a small copy hands back a small photo, and nobody asked for that. */
export function tooSmall({ height, width }: Pixels, given: readonly Pixels[], wish: string): string | null {
  const from = NAMES_A_SIZE.test(wish) ? undefined : given.find((one) => width < one.width * 0.7 && Math.abs(width / height - one.width / one.height) < 0.02);
  return from ? `It is only ${dimensionText(width, height)}, and the photo it is made of is ${dimensionText(from.width, from.height)}: work in the photo's own size.` : null;
}

export async function finishedIn({ results }: ProgramBoxOutcome, files: readonly string[], photo: (name: string) => Promise<Pixels | null>, lists: string): Promise<Finished[]> {
  const given = (await Promise.all(files.map(photo))).filter((one) => one !== null), sheet = given.length ? sheetOf(given.slice(0, ON_SHEET).map((one) => smaller({ ...one, left: 0, top: 0 }, EDGE)), EDGE) : null;
  return results.flatMap((one) => (one.kind === 'picture' && !one.packed ? [one] : [])).slice(0, MOST_LOOKED_AT).map(({ bytes, height, laid, name, width }) => {
    const now: Pixels = { width, height, data: new Uint8ClampedArray(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength) }, [best] = given.map((was) => ({ was, share: shareLeft(was, now) })).sort((a, b) => b.share - a.share), before = best && best.share >= LEAST_LEFT ? best.was : null;
    return { name, now, before, given: before && given.length === 1 ? null : sheet, known: lists && `Their lists:\n${lists}`, ...(laid ? { laid } : {}) };
  });
}
