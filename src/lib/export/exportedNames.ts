import { stripExportExtension } from './exportFormats';

/** The files asked for since the app opened, by lower-case name, each with its pixel size ('2000x2000'; '' when unknown). */
const exported = new Map<string, string>();

/** `width` 0: the size is not known yet. */
interface NamedFile { readonly fileName: string; readonly width: number; readonly height: number }

export const exportSizeTag = (width: number, height: number): string => [width, height].join('x');

export function rememberExportedName(fileName: string, sizeTag: string): void {
  exported.set(fileName.toLocaleLowerCase(), sizeTag);
}

/** A copy: a run's own files must not rename the run that is still on screen. */
export const exportedNames = (): ReadonlyMap<string, string> => new Map(exported);

export function forgetExportedNames(): void {
  exported.clear();
}

/**
 * The name to export under, so a second file never takes the name of one already exported. One file in another size gets
 * its size in the name (`vase-2000x2000.jpg`); the same size again, or several files at once, get a number (`vase-2.jpg`).
 * `filesFor` gives the files an export under that name would write.
 */
export function freeExportName(
  fileName: string, filesFor: (fileName: string) => readonly NamedFile[], taken: ReadonlyMap<string, string>,
): string {
  if (taken.size === 0) return fileName;
  const clashes = (name: string) => filesFor(name).filter((file) => taken.has(file.fileName.toLocaleLowerCase()));
  const first = clashes(fileName);
  if (first.length === 0) return fileName;
  let stem = stripExportExtension(fileName) || 'Untitled';
  const extension = fileName.trim().slice(stripExportExtension(fileName).length);
  const files = filesFor(fileName);
  const tag = files.length === 1 && files[0]!.width > 0 ? exportSizeTag(files[0]!.width, files[0]!.height) : '';
  const otherSize = tag !== '' && taken.get(first[0]!.fileName.toLocaleLowerCase()) !== tag;
  const named = (end: string) => `${stem}${otherSize ? `-${tag}` : ''}${end}${extension}`;
  // A file's name is cut at its end to what a folder takes, and size and number stand there: a long stem gives way until they stay.
  const written = (end: string) => filesFor(named(end)).map((file) => file.fileName).join('/');
  while (stem.length > 8 && written('-1000') === written('-1001')) stem = [...stem].slice(0, -4).join('');
  if (otherSize && clashes(named('')).length === 0) return named('');
  let count = 2;
  while (clashes(named(`-${count.toString()}`)).length > 0) count += 1;
  return named(`-${count.toString()}`);
}
