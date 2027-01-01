/**
 * `look`: what somebody who writes a line from outside needs before the first one. Each photo as our own writer is shown it, for places are read off
 * that picture, and how large it is goes by the front that the lines are written in; what this Mac finds in a photo that is given alone, with the numbers a line calls it by; and what code measures. Nothing is sent.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import { SEARCH_BROKE } from '@/lib/automation/askDesk/searched';
import { foundFirst } from '@/lib/automation/askRoad/foundFirst';
import { coverAt } from '@/lib/automation/askSet/coverAt';
import { asSeen } from '@/lib/automation/askSet/factsTable';
import { measurePhoto } from '@/lib/automation/lineRecipe/runLineRecipe';
import { factsOfGist } from '@/lib/automation/programBox/kit/photoSet';
import type { Front } from '@/lib/automation/programBox/programBox';
import { gistOf } from '@/lib/automation/projectGist/facts';
import { ownOf } from '@/lib/automation/projectGist/line';
import { freeName } from '@/lib/automation/programBox/fileNames';
import { countNoun } from '@/lib/shell/copyFormat';

import { saveHandImage } from '../../../scripts/hand/io';
import { MOST_PHOTOS, openOut, photosIn, tellPassed, type Given } from './askFiles';
import type { Counts, Hands } from './askHands';
import { findKeepable } from './askKeepable';
import { HIDDEN, printsOf } from './askRecord';
import { readPhotos, readWhatCan } from './askRun';
import { Sentence, type Asked } from './askWords';

interface LookFile { readonly is: 'creative-gates-look'; readonly version: 1; readonly name: string; readonly print: string; readonly front: number; readonly seen: { readonly file: string; readonly width: number; readonly height: number }; readonly found: { readonly file: string; readonly told: string } | null; readonly own: object; readonly measured: object }
const stem = (name: string): string => name.replace(/\.[^.]*$/u, '');

const TABLE = 'photos.csv', COLUMNS = ['name', 'width', 'height', 'fills', 'foot', 'ground', 'kind', 'light'] as const;
type Measured = Readonly<Record<(typeof COLUMNS)[number], string | number>>;
const inShort = (share: number | null): string | number => (share === null ? '' : Math.round(share * 1000) / 1000);
const cell = (value: string | number): string => (typeof value === 'string' && /[",\n]/u.test(value) ? `"${value.replaceAll('"', '""')}"` : String(value));
/** What code measures of each photo of a larger folder, a row each: a writer is shown a few pictures at once, and a table of any number. */
async function tellTable({ folder, names }: Given, out: string, front: Front, { macTools, signal, told }: Hands): Promise<ReadonlySet<string>> {
  const tools = macTools(join(out, HIDDEN, 'cuts')), rows: Measured[] = [], unread = new Set<string>();
  try {
    for (const name of names) {
      signal.throwIfAborted();
      let pixels: Pixels;
      try { pixels = readPhotos({ folder, names: [name], left: [] }).get(name)!; } catch (error) { if (!(error instanceof Sentence)) throw error; told.say(error.message); unread.add(name); continue; }
      const { cover, gist: own } = await measurePhoto({ name, pixels }, { ports: tools, signal }), shown = asSeen(pixels), gist = shown === pixels ? own : gistOf(name, shown, cover && ((size) => coverAt(cover, size))), { fills, foot, ground, kind } = factsOfGist(gist, gist.ground?.color ?? [255, 255, 255], front);
      rows.push({ name, width: gist.width, height: gist.height, fills: inShort(fills), foot: inShort(foot), ground: gist.ground ? ground ?? '' : '', kind, light: Math.round(gist.light) });
    }
  } finally { tools.close(); }
  if (!rows.length) throw new Sentence(`None of the photos in ${folder} can be read.`);
  const text = `${[COLUMNS.join(','), ...rows.map((row) => COLUMNS.map((column) => cell(row[column])).join(','))].join('\n')}\n`, isThere = existsSync(join(out, TABLE)) && readFileSync(join(out, TABLE), 'utf8') === text, file = isThere ? TABLE : freeName(TABLE, (taken) => existsSync(join(out, taken)));
  if (!isThere) writeFileSync(join(out, file), text, { flag: 'wx' });
  for (const row of rows) told.row({ is: 'measured', ...row });
  told.say(`${countNoun(rows.length, 'photo')}, measured in ${join(out, file)}:\n${text}“fills” is the share of the picture that the thing takes, “foot” how far down it stands, “light” goes from 0 to 255. The first ${MOST_PHOTOS.toString()} are shown as a writer sees them:`);
  return unread;
}

export async function askLook({ front, given: path, outDir }: Extract<Asked, { is: 'look' }>, hands: Hands): Promise<Counts> {
  const { here, signal, told } = hands, all = photosIn(resolve(here, path), Infinity), out = openOut(resolve(here, outDir), all), isFolder = all.names.length > MOST_PHOTOS, unread = new Set(isFolder ? await tellTable(all, out, front, hands) : []);
  tellPassed(all, told);
  let given: Given = { ...all, names: all.names.filter((name) => !unread.has(name)).slice(0, MOST_PHOTOS) };
  // Its files are called after the photo without its ending, or with it where two photos differ in nothing else.
  const base = (name: string): string => (given.names.filter((other) => stem(other) === stem(name)).length > 1 ? name : stem(name));
  const prints = printsOf(given.folder, given.names), fileOf = (name: string): string => join(out, `${base(name)}.look.json`);
  const before = (name: string): LookFile | null => { try { const one = JSON.parse(readFileSync(fileOf(name), 'utf8')) as LookFile; return one.is === 'creative-gates-look' && one.front === front && one.print === prints.get(name) && existsSync(join(out, one.seen.file)) ? one : null; } catch { return null; } };
  const free = (name: string): string => freeName(name, (taken) => existsSync(join(out, taken)));
  const tell = (one: LookFile, file: string): void => {
    told.row({ ...one, is: 'look', file });
    told.say(`${one.name}: as it is seen in ${join(out, one.seen.file)}, ${one.seen.width.toString()} by ${one.seen.height.toString()}. Places in a line of front ${front.toString()}${front === 3 ? '' : `, one with --front ${front.toString()},`} are pixels of that picture.`);
    if (one.found) told.say(`Found in it, numbered in ${join(out, one.found.file)}:\n${one.found.told}`);
    told.say(`Measured: ${file}`);
  };
  let photos: ReturnType<typeof readPhotos> = new Map();
  if (!given.names.every((name) => before(name))) {
    const read = readWhatCan(given);
    for (const [name, why] of read.unread) { told.say(why); unread.add(name); }
    photos = read.photos;
    given = { ...given, names: [...photos.keys()] };
  }
  const other = given.names.find((name) => existsSync(fileOf(name)) && !before(name));
  if (other) throw new Sentence(`${fileOf(other)} is there already, from a look at another photo of that name or for the other front of the lines, and it was not changed. Name another folder after --out-dir.`);
  if (given.names.every((name) => before(name))) told.say('All of these were looked at before, and nothing of it changed: nothing is made twice.');
  else {
    const job = { given, photos, signal }, tools = hands.macTools(join(out, HIDDEN, 'cuts')), behind = new WeakMap<Uint8Array, Pixels>();
    try {
      const box = await hands.openBox();
      try {
        const seen = await box.see(job, (picture) => { const token = new Uint8Array(1); behind.set(token, picture); return Promise.resolve(token); }, front);
        if (seen.pictures.length !== given.names.length) throw new Error('Not every photo was shown.');
        const { first, trouble } = await foundFirst({ files: given.names, front, photo: (name) => Promise.resolve(photos.get(name) ?? null), things: (photo, stop) => findKeepable(photo, tools.cutout, stop), signal });
        // Where only the model is missing, the last sentence says so, and of all that was measured.
        if (trouble === SEARCH_BROKE || trouble && !tools.lacksCutter()) told.say(trouble);
        for (const [n, name] of given.names.entries()) {
          if (before(name)) continue;
          // Cut before anything of the photo is written: a look that is stopped leaves no half of itself behind.
          const photo = photos.get(name)!, whole = await tools.cutout(photo, signal).catch((error: unknown) => { if (signal.aborted || !(error instanceof NoAnswer)) throw error; return null; });
          const shown = behind.get(seen.pictures[n]!.jpeg)!, seenFile = free(`${base(name)}.seen.jpg`);
          await saveHandImage(join(out, seenFile), shown.width, shown.height, shown.data, { quality: 90 });
          let found: LookFile['found'] = null;
          if (first && given.names.length === 1) { const file = free(`${base(name)}.found.jpg`); await saveHandImage(join(out, file), first.sheet.width, first.sheet.height, first.sheet.data, { quality: 90 }); found = { file, told: first.words }; }
          const gist = gistOf(name, photo, whole && ((small) => coverAt({ width: photo.width, height: photo.height, alpha: whole }, small))), { copy: _copy, name: _name, ...measured } = gist, { file: _file, ...own } = ownOf(gist, front);
          writeFileSync(fileOf(name), `${JSON.stringify({ is: 'creative-gates-look', version: 1, name, print: prints.get(name)!, front, seen: { file: seenFile, width: shown.width, height: shown.height }, found, own, measured } satisfies LookFile, null, 1)}\n`, { flag: 'wx' });
        }
        told.say(`What a writer is told of these files:\n${seen.words}`);
      } finally { box.close(); }
    } finally { tools.close(); }
    if (tools.lacksCutter()) told.say('The model that cuts things out is not on this Mac, so things are found by the edges and colors of the photo alone, and less was measured.');
  }
  for (const name of given.names) { const one = before(name); if (one) tell(one, fileOf(name)); }
  told.row({ is: 'sum', word: 'look', photos: all.names.length, ...(unread.size ? { unread: [...unread] } : {}), out });
  return { good: all.names.length - unread.size, check: 0, left: unread.size };
}
