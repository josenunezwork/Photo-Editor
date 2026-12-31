/**
 * `look`: what somebody who writes a line from outside needs before the first one. Each photo as our own writer is shown it, for places are read off
 * that picture, and how large it is goes by the front that the lines are written in; what this Mac finds in a photo that is given alone, with the numbers a line calls it by; and what code measures. Nothing is sent.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import { foundFirst } from '@/lib/automation/askRoad/foundFirst';
import { coverAt } from '@/lib/automation/askSet/coverAt';
import { gistOf } from '@/lib/automation/projectGist/facts';
import { ownOf } from '@/lib/automation/projectGist/line';
import { freeName } from '@/lib/automation/programBox/fileNames';

import { saveHandImage } from '../../../scripts/hand/io';
import { MOST_PHOTOS, openOut, photosIn } from './askFiles';
import type { Counts, Hands } from './askHands';
import { findKeepable } from './askKeepable';
import { HIDDEN, printOf } from './askRecord';
import { readPhotos } from './askRun';
import { Sentence, type Asked } from './askWords';

interface LookFile { readonly is: 'creative-gates-look'; readonly version: 1; readonly name: string; readonly print: string; readonly front: number; readonly seen: { readonly file: string; readonly width: number; readonly height: number }; readonly found: { readonly file: string; readonly told: string } | null; readonly own: object; readonly measured: object }
const TOO_MANY = 'A writer is shown so many at once. Put fewer into a folder, then look at the others after them.';
const stem = (name: string): string => name.replace(/\.[^.]*$/u, '');

export async function askLook({ front, given: path, outDir }: Extract<Asked, { is: 'look' }>, hands: Hands): Promise<Counts> {
  const { here, signal, told } = hands, given = photosIn(resolve(here, path), MOST_PHOTOS, TOO_MANY), out = openOut(resolve(here, outDir), given);
  // Its files are called after the photo without its ending, or with it where two photos differ in nothing else.
  const base = (name: string): string => (given.names.filter((other) => stem(other) === stem(name)).length > 1 ? name : stem(name));
  const prints = new Map(given.names.map((name) => [name, printOf(join(given.folder, name))])), fileOf = (name: string): string => join(out, `${base(name)}.look.json`);
  const before = (name: string): LookFile | null => { try { const one = JSON.parse(readFileSync(fileOf(name), 'utf8')) as LookFile; return one.is === 'creative-gates-look' && one.front === front && one.print === prints.get(name) && existsSync(join(out, one.seen.file)) ? one : null; } catch { return null; } };
  const free = (name: string): string => freeName(name, (taken) => existsSync(join(out, taken)));
  const tell = (one: LookFile, file: string): void => {
    told.row({ ...one, is: 'look', file });
    told.say(`${one.name}: as it is seen in ${join(out, one.seen.file)}, ${one.seen.width.toString()} by ${one.seen.height.toString()}. Places in a line of front ${front.toString()}${front === 3 ? '' : `, one with --front ${front.toString()},`} are pixels of that picture.`);
    if (one.found) told.say(`Found in it, numbered in ${join(out, one.found.file)}:\n${one.found.told}`);
    told.say(`Measured: ${file}`);
  };
  const other = given.names.find((name) => existsSync(fileOf(name)) && !before(name));
  if (other) throw new Sentence(`${fileOf(other)} is there already, from a look at another photo of that name or for the other front of the lines, and it was not changed. Name another folder after --out-dir.`);
  if (given.names.every((name) => before(name))) told.say('All of these were looked at before, and nothing of it changed: nothing is made twice.');
  else {
    const photos = readPhotos(given), job = { given, photos, signal }, tools = hands.macTools(join(out, HIDDEN, 'cuts')), behind = new WeakMap<Uint8Array, Pixels>();
    try {
      const box = await hands.openBox();
      try {
        const seen = await box.see(job, (picture) => { const token = new Uint8Array(1); behind.set(token, picture); return Promise.resolve(token); }, front);
        if (seen.pictures.length !== given.names.length) throw new Error('Not every photo was shown.');
        const first = await foundFirst({ files: given.names, front, photo: (name) => Promise.resolve(photos.get(name) ?? null), things: (photo, stop) => findKeepable(photo, tools.cutout, stop), signal });
        for (const [n, name] of given.names.entries()) {
          if (before(name)) continue;
          const photo = photos.get(name)!, shown = behind.get(seen.pictures[n]!.jpeg)!, seenFile = free(`${base(name)}.seen.jpg`);
          await saveHandImage(join(out, seenFile), shown.width, shown.height, shown.data, { quality: 90 });
          let found: LookFile['found'] = null;
          if (first && given.names.length === 1) { const file = free(`${base(name)}.found.jpg`); await saveHandImage(join(out, file), first.sheet.width, first.sheet.height, first.sheet.data, { quality: 90 }); found = { file, told: first.words }; }
          const whole = await tools.cutout(photo, signal).catch((error: unknown) => { if (signal.aborted || !(error instanceof NoAnswer)) throw error; return null; });
          const gist = gistOf(name, photo, whole && ((small) => coverAt({ width: photo.width, height: photo.height, alpha: whole }, small))), { copy: _copy, name: _name, ...measured } = gist, { file: _file, ...own } = ownOf(gist, front);
          writeFileSync(fileOf(name), `${JSON.stringify({ is: 'creative-gates-look', version: 1, name, print: prints.get(name)!, front, seen: { file: seenFile, width: shown.width, height: shown.height }, found, own, measured } satisfies LookFile, null, 1)}\n`, { flag: 'wx' });
        }
        told.say(`What a writer is told of these files:\n${seen.words}`);
      } finally { box.close(); }
    } finally { tools.close(); }
    if (tools.lacksCutter()) told.say('The model that cuts things out is not on this Mac, so things are found by the edges and colors of the photo alone, and less was measured.');
  }
  for (const name of given.names) { const one = before(name); if (one) tell(one, fileOf(name)); }
  told.row({ is: 'sum', word: 'look', photos: given.names.length, out });
  return { good: given.names.length, check: 0, left: 0 };
}
