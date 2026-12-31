/** Which of the given pictures are photos that something is made of, and which only go onto them: a logo needs no finished picture of its own. */
import type { Pixels } from '@/lib/automation/askChain/types';
import { isPicture } from '@/lib/automation/programBox/manyNames';

/** From this share of clear pixels on a picture is a logo or a cut thing, and no photo. */
const CLEAR = 0.05;
export function isPhoto({ data }: Pixels): boolean { let clear = 0, all = 0; for (let at = 3; at < data.length; at += 4 * 97) { all += 1; clear += Number(data[at]! < 20); } return clear < all * CLEAR; }
const stem = (name: string): string => name.split('/').at(-1)!.replace(/\.[^.]*$/u, '');
/** All but those with a clear ground that `program` names: it used them. One that no program names may have been forgotten, and counts. Where all are clear, they are the things for sale. */
export function photosOf(files: readonly string[], read: (name: string) => Pixels | null, program: string): string[] {
  const pictures = files.filter(isPicture), photos = pictures.filter((name) => { const one = read(name); return one === null || isPhoto(one) || !program.includes(stem(name)); });
  return photos.some((name) => { const one = read(name); return one !== null && isPhoto(one); }) ? photos : pictures;
}
