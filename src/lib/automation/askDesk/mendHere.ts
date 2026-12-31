/**
 * A small fault that was seen from close by is first mended by code, from what lies beside it (kit/mendedThere.ts): a new program for a spot
 * of thirty pixels took the person a minute. It is tried on a copy and looked at again from close by, only there. When the fault is gone the
 * copy takes the place of what was handed in, and the program that made it stays with the others. Else nothing has happened, and whoever
 * made the picture mends it.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import type { Doubt, Finished } from '@/lib/automation/askLook/look';
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import type { Desk } from './desk';
import type { Tried } from './tries';

const HERE = 'mended-here';

export interface MendAsk {
  readonly desk: Pick<Desk, 'pictures' | 'programs' | 'run'>;
  /** What speaks against it is small places alone. */
  readonly tried: Tried;
  readonly finished: readonly Finished[];
  /** Under which name on the desk it lies, and of which photo it was made; null when that is not known. */
  readonly from: (name: string) => { readonly kept: string; readonly photo: string } | null;
  readonly resultsOf: (pictures: readonly { readonly kept: string; readonly as: string }[]) => readonly ProgramBoxResult[];
  /** What is still there from close by (trueFaults.ts). */
  readonly look: (one: Finished, doubts: readonly Doubt[]) => Promise<readonly Doubt[]>;
  readonly say?: ((words: string) => void) | undefined;
}
/** The same with nothing against it any more; null when code did not get it clean. */
export async function mendHere({ desk, finished, from, look, resultsOf, say, tried }: MendAsk): Promise<Tried | null> {
  const against = tried.looks.filter(({ doubts }) => doubts?.length);
  // One picture: a set has its own way back, and each more is a look more.
  const [only] = against, one = finished.find(({ name }) => name === only?.name), of = only && from(only.name), doubts = only?.doubts ?? [];
  if (against.length !== 1 || !one?.before || !of || desk.pictures.has(HERE) || one.before.width !== one.now.width || one.before.height !== one.now.height) return null;
  const undo = (): null => { desk.pictures.delete(HERE); desk.programs.pop(); return null; };
  await desk.run(`const made = mendedThere(await readPicture(${JSON.stringify(of.photo)}), await readPicture(${JSON.stringify(of.kept)}), ${JSON.stringify(doubts.map(({ place }) => place!.box))});\nif (made) savePicture(made, ${JSON.stringify(HERE)});`, 3);
  const now: Pixels | undefined = desk.pictures.get(HERE)?.pixels;
  if (!now) return undo();
  const left = await look({ ...one, now }, doubts);
  say?.(`  mended here by code: ${left.length ? `still there, so it is as before: ${left.map(({ why }) => why).join(' | ')}` : 'clean from close by'}`);
  if (left.length) return undo();
  const results = resultsOf([{ kept: HERE, as: one.name }]);
  return { ...tried, outcome: { ...tried.outcome, results: tried.outcome.results.map((was) => (was.name === one.name ? results[0]! : was)) }, looks: tried.looks.map((was) => (was === only ? { ...was, doubts: [] } : was)) };
}
