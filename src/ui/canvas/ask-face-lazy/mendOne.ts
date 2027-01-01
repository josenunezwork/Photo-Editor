/** “Fix It” for one photo of many: what goes again, and how the new picture takes the place of the old one while all others stay what they are. */
import { helpersIn, isPicture } from '@/lib/automation/programBox/manyNames';
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';

type Made = Exclude<ProgramBoxResult, { readonly kind: 'layer' | 'move' }>;
/** `from`: the chosen file of each result. */
export interface MadeOfMany { readonly results: readonly ProgramBoxResult[]; readonly from: readonly (string | null)[] }

const madeOf = ({ from, results }: MadeOfMany, name: string): Made[] => results.filter((one, at): one is Made => from[at] === name && one.kind !== 'layer' && one.kind !== 'move');

/** This photo, and beside it only what its program reads for every photo: a list, or a logo it calls by name. Another product photo never goes along. Null where a photo cannot be made again alone. */
export function filesForOne(files: readonly File[], program: string, set: MadeOfMany, name: string): readonly File[] | null {
  if (files.length < 2 || !isPicture(name) || madeOf(set, name).length === 0 || set.results.some((one, at) => one.kind === 'move' && set.from[at] === name)) return null;
  const names = files.map(one => one.name), own = new Set(set.from), helpers = helpersIn(program, names);
  return files.filter(one => one.name === name || (helpers.has(one.name) && !(isPicture(one.name) && own.has(one.name))));
}
export const namesMadeOf = (set: MadeOfMany, name: string): readonly string[] => madeOf(set, name).map(one => one.name);

const kindOf = (name: string): string => name.split('.').at(-1)!.toLowerCase();
/**
 * The set with the new ones in the places of the old ones of this photo, under their names and with the app's own record of what they were read
 * from, so that no other result changes its photo. Null when what came back is not the same files: then the old set stands.
 */
export function inItsPlace(set: MadeOfMany, name: string, made: readonly ProgramBoxResult[]): readonly ProgramBoxResult[] | null {
  const old = madeOf(set, name), named = old.map(one => made.find(other => other.name === one.name)), next = named.every(one => one !== undefined) ? named : made.length === old.length ? made : null;
  if (!next || !old.every((one, at) => next[at]!.kind === one.kind && kindOf(next[at]!.name) === kindOf(one.name))) return null;
  const places = new Map<ProgramBoxResult, ProgramBoxResult>(old.map((one, at) => [one, { ...next[at]!, name: one.name, read: one.read } as ProgramBoxResult]));
  return set.results.map(one => places.get(one) ?? one);
}
