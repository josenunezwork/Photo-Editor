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
  const stem = stripExportExtension(fileName) || 'Untitled';
  const extension = fileName.trim().slice(stripExportExtension(fileName).length);
  const files = filesFor(fileName);
  const tag = files.length === 1 && files[0]!.width > 0 ? exportSizeTag(files[0]!.width, files[0]!.height) : '';
  const otherSize = tag !== '' && taken.get(first[0]!.fileName.toLocaleLowerCase()) !== tag;
  const base = otherSize ? `${stem}-${tag}` : stem;
  if (otherSize && clashes(base + extension).length === 0) return base + extension;
  let count = 2;
  while (clashes(`${base}-${count.toString()}${extension}`).length > 0) count += 1;
  return `${base}-${count.toString()}${extension}`;
}
