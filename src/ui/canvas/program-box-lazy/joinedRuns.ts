/** A program that was stopped and went on with the other files has run twice, and the second time it knew nothing of the first. */
import { freeName, nameKey } from '@/lib/automation/programBox/fileNames';
import { sourcesOf } from '@/lib/automation/programBox/manyNames';
import { nameClash, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';

/** Both halves are what one run over all the files would have made: no name twice, and nothing in the second that was meant to be about all of them, as a list or a sheet is. */
export function areOneRun(first: readonly ProgramBoxResult[], second: readonly ProgramBoxResult[], given: readonly string[]): boolean {
  const from = sourcesOf(second, given, { anyKind: true });
  return nameClash(given, [...first, ...second]) === null && second.every(one => one.kind === 'layer' || one.kind === 'move' || from(one.name) !== null);
}

/** Both halves beside each other: what bears a name of the first half gets one of its own. */
export function besideEachOther(first: readonly ProgramBoxResult[], second: readonly ProgramBoxResult[], given: readonly string[]): { readonly results: readonly ProgramBoxResult[]; /** False: the second half does not go on where the first ended, and the person is told. */ readonly isOneRun: boolean } {
  const moved = new Set([...first, ...second].flatMap(one => (one.kind === 'move' ? [one.from] : []))), taken = new Set([...given.filter(name => !moved.has(name)), ...first.flatMap(one => (one.kind === 'layer' ? [] : [one.name]))].map(nameKey));
  const own = second.map((one) => {
    if (one.kind === 'layer') return one;
    const name = freeName(one.name, some => taken.has(nameKey(some)));
    taken.add(nameKey(name));
    return name === one.name ? one : { ...one, name };
  });
  return { results: [...first, ...own], isOneRun: first.length === 0 || areOneRun(first, second, given) };
}
