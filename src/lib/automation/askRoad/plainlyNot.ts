/** What is plainly not as the wish says, by code and for nothing: for every door through which a result goes out. Each is a doubt, told to the writer first and to the person where it stays. */
import type { Looked } from '@/lib/automation/askLook/look';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import { fewerThanAsked } from './fewerThanAsked';
import { notInShape } from './shapeAsked';
import { wishWritten } from './wishWritten';

export interface AskedAndMade { readonly wish: string; readonly files: readonly string[]; readonly sizeOf: Parameters<typeof fewerThanAsked>[2]; /** What wrote the words on the pictures. */ readonly program: string; readonly outcome: ProgramBoxOutcome }
/** The photos of which nothing came, by name: for a door that names a photo in its own way. */
export const NOT_MADE = 'There is no finished picture of this photo.';
export function plainlyNot({ files, outcome, program, sizeOf, wish }: AskedAndMade): Looked[] {
  const first = outcome.results.find(({ kind }) => kind === 'picture')?.name;
  if (first === undefined || outcome.answer?.did !== 'done') return [];
  const doubt = (name: string, why: string, more: { readonly hint?: string; readonly isMissed?: true } = {}): Looked => ({ name, doubts: [{ place: null, why, ...more }], close: { places: [], isPair: false, ground: null } });
  const shape = notInShape(wish, outcome.results), words = wishWritten(wish, program);
  return [...(shape ? [doubt(first, shape)] : []), ...(words ? [doubt(first, words.why, { hint: words.hint })] : []), ...fewerThanAsked(wish, files, sizeOf, outcome).map((name) => doubt(name, NOT_MADE, { isMissed: true }))];
}
/** For the writer, one line for each. */
export const plainlySaid = (looks: readonly Looked[]): string => looks.flatMap(({ doubts, name }) => (doubts ?? []).map(({ hint, why }) => `- ${name}: ${why}${hint ? ` ${hint}` : ''}`)).join('\n');
