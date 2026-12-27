import type { HandStroke, HandTool } from '@/lib/hand/contract';
import type { HandReport } from '@/lib/hand/play';
import type { HandTry } from './handWish';

const OWN_WORDS: Readonly<Record<HandTool, readonly [one: string, several: string]>> = {
  heal: ['Took a mark away', 'Took the marks away'], clone: ['Covered a place', 'Covered some places'],
  lighten: ['Lightened a place', 'Lightened some places'], darken: ['Darkened a place', 'Darkened some places'], level: ['Evened out', 'Evened out'],
  tint: ['Colored a place', 'Colored some places'], paint: ['Drew a stroke', 'Drew the strokes'],
  push: ['Moved an edge', 'Moved some edges'], blur: ['Softened a place', 'Softened some places'], sharpen: ['Sharpened a place', 'Sharpened some places'], smudge: ['Smoothed a place', 'Smoothed some places'], select: ['Selected a place', 'Selected some places'], exact: ['Mended a place', 'Mended some places'],
};
const ownWords = (stroke: HandStroke, count: number) => (stroke.even ? 'Evened out the light' : stroke.drawn === 'write' ? 'Wrote by hand' : stroke.drawn ? 'Drew a sign' : OWN_WORDS[stroke.tool][count > 1 ? 1 : 0]);

/** One line on the card, and the strokes that its slider and switch move. `whole`: it shows or it does not, because an edge moved at half strength would stand there twice. */
export interface HandRow { readonly say: string; readonly strokes: readonly number[]; readonly whole: boolean }

/** What a stroke's own layer is called: the words of its line, so that the person finds it among the layers. */
export const handStrokeName = ({ plan, lines }: Pick<HandTry, 'plan' | 'lines'>, index: number): string =>
  lines.find(({ strokes }) => strokes.includes(index))?.say ?? ownWords(plan.strokes[index]!, 1);

/** The card's lines: only what really changed the photo, and things that are said the same way share one line. */
export function handRows({ plan, lines }: Pick<HandTry, 'plan' | 'lines'>, reports: readonly HandReport[]): readonly HandRow[] {
  const rows = new Map<string, { readonly say: string | null; readonly strokes: number[] }>();
  for (const { say, strokes } of lines) {
    const done = strokes.filter((n) => reports[n]?.done);
    if (!done.length) continue;
    const key = say ?? ownWords(plan.strokes[done[0]!]!, 2), row = rows.get(key);
    if (row) row.strokes.push(...done); else rows.set(key, { say, strokes: [...done] });
  }
  return [...rows.values()].map(({ say, strokes }) => ({ say: say ?? ownWords(plan.strokes[strokes[0]!]!, strokes.length), strokes, whole: strokes.some((n) => plan.strokes[n]!.tool === 'push') }));
}
