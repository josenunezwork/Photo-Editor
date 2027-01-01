/**
 * `review`: a person looks through a run in one page. The command serves that page itself while it runs, to this Mac alone (askReviewServer.ts). A yes is
 * written into the record as accepted by a person, a no as left with their words. What code had said before stays beside it, and no picture is changed.
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { boxOf } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { printOf } from '@/lib/automation/askRoad/passes';
import { coverAt } from '@/lib/automation/askSet/coverAt';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { countNoun } from '@/lib/shell/copyFormat';

import { inside, shellQuote } from '../../../scripts/catalogue/storage';
import { loadHandImage } from '../../../scripts/hand/io';
import { doubtsOf } from './askDoubts';
import { photosIn } from './askFiles';
import { countsOf, countsText, saidOfSet, type Counts, type Hands, type PhotoRow } from './askHands';
import { HIDDEN, openRecord, readRun, type AskRecord } from './askRecord';
import { tellOfSet } from './askRows';
import { serveReview, type Item, type PictureFile, type Review } from './askReviewServer';
import { unreadable } from './askRun';
import { Sentence, type Asked } from './askWords';

const PICTURE = /\.(?:png|jpe?g|webp|tiff?)$/iu, KINDS: Readonly<Record<string, string>> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
/** `onWhy` hears why it cannot be read. */
const load = (path: string, onWhy?: (error: unknown) => void): Pixels | null => { try { const { data, height, width } = loadHandImage(path).photo; return { width, height, data: data as Uint8ClampedArray<ArrayBuffer> }; } catch (error) { onWhy?.(error); return null; } };
/** Kept by the cutter in the hidden folder of the run, under the print of the photo (askHarness/setCuts.ts). */
async function coverIn(out: string, photo: Pixels): Promise<Uint8Array | null> {
  const path = join(out, HIDDEN, 'cuts', `${await printOf(photo)}.mask`);
  if (!existsSync(path)) return null;
  const kept = readFileSync(path), width = kept.length > 8 ? kept.readUInt32LE(0) : 0, height = kept.length > 8 ? kept.readUInt32LE(4) : 0;
  return width > 0 && kept.length === 8 + width * height ? coverAt({ width, height, alpha: kept.subarray(8) }, photo) : null;
}
const shareOf = (box: Box | null, { height, width }: Size): Box | null => box && { left: box.left / width, top: box.top / height, right: box.right / width, bottom: box.bottom / height };
const alphaOf = ({ data }: Pixels): Uint8Array => Uint8Array.from({ length: data.length / 4 }, (_, p) => data[p * 4 + 3]!);
/** Where the thing lies in what was made: what is not clear and no soft shadow, or what is not of the one color that all four corners have. */
function thingIn(made: Pixels): Box | null {
  const { data, height, width } = made, alpha = alphaOf(made);
  if (alpha.some((one) => one < 200)) return boxOf(alpha, width, 200);
  const at = (x: number, y: number): number => (y * width + x) * 4, corners = [at(2, 2), at(width - 3, 2), at(2, height - 3), at(width - 3, height - 3)], apart = (p: number, q: number): number => Math.max(...[0, 1, 2].map((c) => Math.abs(data[p + c]! - data[q + c]!)));
  if (width < 6 || height < 6 || corners.some((corner) => apart(corner, corners[0]!) > 12)) return null;
  // A shadow is the ground a little darker, and no thing.
  return boxOf(Uint8Array.from(alpha, (_, p) => (apart(p * 4, corners[0]!) > 60 ? 255 : 0)), width);
}

/** Where the outline of a thing is seen from its middle, all round. */
function rimOf(cover: Uint8Array, { height, width }: Size): { readonly x: number; readonly y: number }[] {
  const box = boxOf(cover, width);
  if (!box) return [];
  const cx = (box.left + box.right) / 2, cy = (box.top + box.bottom) / 2, far = Math.hypot(box.right - box.left, box.bottom - box.top) / 2;
  return Array.from({ length: 12 }, (_, n) => n * Math.PI / 6 - Math.PI / 2).flatMap((angle) => {
    for (let t = far; t > 0; t -= 1) { const x = Math.round(cx + Math.cos(angle) * t), y = Math.round(cy + Math.sin(angle) * t); if (x >= 0 && y >= 0 && x < width && y < height && cover[y * width + x]! >= 128) return [{ x: x / width, y: y / height }]; }
    return [];
  });
}

/** The photos that have a picture to look at: first those to look at, then the good ones, then what a person has answered already. */
export function reviewOf(record: AskRecord): Review {
  const turn = ({ state, was }: PhotoRow): number => (was ? 2 : state === 'check' ? 0 : 1), rows = record.rows().filter(({ files }) => files.some((file) => PICTURE.test(file))).sort((a, b) => turn(a) - turn(b)), items = new Map<number, Promise<Item | null>>(), unread = new Map<string, string>();
  const picturesOf = ({ files }: PhotoRow): string[] => files.filter((file) => PICTURE.test(file)), realOut = realpathSync.native(record.out), realFrom = realpathSync.native(record.from);
  /** Only what the record names, and only while it lies in its folder: a link that leads out of it is not followed. */
  const within = (folder: string, name: string | undefined): string | null => { if (name === undefined) return null; try { const path = realpathSync.native(join(folder, name)); return inside(folder, path) && PICTURE.test(path) ? path : null; } catch { return null; } };
  const photoPath = (n: number): string | null => { const row = rows[n]; return row ? within(realFrom, row.of ?? row.name) : null; }, resultPath = (n: number, k: number): string | null => { const row = rows[n]; return row ? within(realOut, picturesOf(row)[k]) : null; };
  const fileAt = (path: string | null): PictureFile | null => {
    if (path === null) return null;
    const type = KINDS[path.slice(path.lastIndexOf('.') + 1).toLowerCase()];
    if (type) try { return { bytes: new Uint8Array(readFileSync(path)), type }; } catch { return null; }
    // No page shows a TIFF.
    const pixels = load(path);
    return pixels && { type: 'image/png', bytes: encodeRgba8PngFastBytes({ width: pixels.width, height: pixels.height, data: new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength) }) };
  };
  const looked = async (n: number): Promise<Item | null> => {
    const row = rows[n]!, opened = (path: string | null, name: string): Pixels | null => { const heard = (error: unknown): void => { unread.set(row.name, unreadable(name, error)); }; if (path === null) heard(new Error('It is not there any more.')); return path === null ? null : load(path, heard); };
    const results = picturesOf(row).map((name, k) => ({ name, made: opened(resultPath(n, k), `What was made of it, ${name},`) })), photo = opened(photoPath(n), `The photo ${row.of ?? row.name}`);
    if (!photo || !results[0]?.made) return null;
    const [first] = results, isSame = first?.made?.width === photo.width && first.made.height === photo.height, isCard = row.is === 'card';
    const kept = isCard ? null : await coverIn(realOut, photo), clear = !isCard && isSame ? alphaOf(first!.made!) : null, cover = clear?.some((one) => one < 200) ? clear : kept;
    return {
      isSame, rim: isCard || !cover ? [] : rimOf(cover, photo), photo: { name: row.of ?? row.name, width: photo.width, height: photo.height, thing: shareOf(cover && boxOf(cover, photo.width), photo) },
      results: results.map(({ made, name }) => ({ name, width: made?.width ?? 0, height: made?.height ?? 0, thing: made && !isCard ? shareOf(thingIn(made), made) : null })),
      doubts: doubtsOf(row.was?.why ?? row.why, row.marks ?? [], photo, isCard ? null : cover),
    };
  };
  /** One is written after the other, however fast the keys come. */
  let isWritten: Promise<unknown> = Promise.resolve();
  return {
    unread,
    title: record.asked.what,
    ofSet: () => saidOfSet(record.rows()),
    list: () => rows.map((row) => ({ name: row.name, state: row.state, why: row.why, isAnswered: row.was !== undefined, results: picturesOf(row).length })),
    item: (n) => { if (!rows[n]) return Promise.resolve(null); const had = items.get(n) ?? looked(n); items.set(n, had); return had; },
    photo: (n) => fileAt(photoPath(n)),
    result: (n, k) => fileAt(resultPath(n, k)),
    answer: (n, isYes, words) => { const mine = isWritten.then(async () => {
      const row = rows[n];
      if (!row) return false;
      const now: PhotoRow = { ...row, state: isYes ? 'accepted' : 'left', why: isYes ? '' : words || 'It is not right.', was: row.was ?? { state: row.state, why: row.why } };
      await record.add(now);
      rows[n] = now;
      return true;
    }); isWritten = mine.catch(() => undefined); return mine; },
  };
}

export async function askReview({ out: to }: Extract<Asked, { is: 'review' }>, { here, openPage, signal, told }: Hands): Promise<Counts> {
  const out = resolve(here, to), { from, run } = readRun(out), { photos, sum } = run;
  if (!existsSync(from)) throw new Sentence(`The photos of this run are not at ${from} any more, and without them nobody can compare. Put them back, then run this again.`);
  if (!photos.some(({ files }) => files.some((file) => PICTURE.test(file)))) throw new Sentence(`This run made no picture, so there is nothing to look through. Why: npm run ask -- failed --out ${shellQuote(to)}`);
  // The names of the photos that are not made yet are only in their folder.
  const names = sum.missing ? [...new Set([...photos.map(({ name }) => name), ...(run.asked.word === 'cards' ? [] : photosIn(from, Infinity).names)])] : photos.map(({ name }) => name), record = await openRecord(out, from, names, run.asked, run.looked);
  try {
    const review = reviewOf(record), all = review.list(), none = photos.length - all.length;
    tellOfSet(record.rows(), told);
    await serveReview(review, signal, (address) => {
      told.say(`${countNoun(all.length, 'picture')} to look through, in your browser: ${address}`);
      told.say(`The page comes from this Mac and goes nowhere else. It works until you press End in it, or Control-C here.${none ? ` ${countNoun(none, 'photo')} ${none === 1 ? 'was' : 'were'} left with no picture, and ${none === 1 ? 'is' : 'are'} not in it.` : ''}`);
      told.row({ is: 'page', address, pictures: all.length });
      openPage(address);
    });
    const { unread } = review, rows = record.rows(), counts = countsOf(rows.map((row) => (unread.has(row.name) && row.state === 'good' ? { ...row, state: 'check' } : row))), said = rows.filter(({ was }) => was), yes = said.filter(({ state }) => state === 'accepted').length, open = review.list().filter(({ isAnswered }) => !isAnswered).length;
    for (const [name, why] of unread) { told.say(`${name} could not be looked at. ${why}`); told.row({ is: 'unread', name, why }); }
    told.say(`A person said yes to ${yes.toString()} and no to ${(said.length - yes).toString()}; ${open ? `${open.toString()} ${open === 1 ? 'has' : 'have'} no answer yet` : 'all have an answer'}. ${countsText(counts)}.`);
    told.row({ is: 'sum', word: 'review', ...counts, yes, no: said.length - yes, open, out: shellQuote(to) });
    return counts;
  } finally { await record.close(); }
}
