/** One wish over a few photos, from the command line: the road of the app (askRoad/road.ts), which writes it as a line and numbers what stands in a single photo. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import { LinesLeft } from '@/lib/automation/askDesk/linesLeft';
import { strongestFirst, type Strongest } from '@/lib/automation/askDesk/whoLeads';
import type { Lent } from '@/lib/automation/askRoad/foundFirst';
import { leavesPlaceOpen } from '@/lib/automation/askRoad/leftOpen';
import { newMemory } from '@/lib/automation/askRoad/passes';
import { takeRoad, type RoadEnd, type RoadJob } from '@/lib/automation/askRoad/road';
import { photoGuide } from '@/lib/automation/program/photoGuide';
import { IN_LINES, pageAndTask } from '@/lib/automation/program/programTask';
import { WriterError } from '@/lib/automation/program/writeProgram';
import { gearOf } from '@/lib/automation/program/writerGears';
import { KeptShelf } from '@/lib/automation/programBox/keptShelf';
import type { Front } from '@/lib/automation/programBox/programBox';

import { loadHandImage } from '../../../scripts/hand/io';
import { endedBy } from '../pydesk/oneGo';
import type { Asker } from './askAskers';
import { whyShut, type Given } from './askFiles';
import { besides, macPorts, type AskBox, type BoxJob, type KeptIn, type MacTools } from './askHands';
import { Sentence } from './askWords';

const KIT = join(import.meta.dirname, '../../../src/lib/automation/programBox/kit');
/** The commands with the photo tools, as every writer of this command line reads them. No image model is ever there. */
export const kitPage = (): string => photoGuide(readFileSync(join(KIT, 'PAGE.md'), 'utf8'), readFileSync(join(KIT, 'PHOTO.md'), 'utf8'), false);

/** What a decoder says of a file that has no whole picture in it: a code, or `invalid PNG data`. */
const DAMAGED = /^(?:[a-z\d]+(?:-[a-z\d]+)+|invalid .+ data)$/iu;
/** Of a file that cannot be opened, in whole sentences. */
export function unreadable(name: string, error: unknown): string {
  const said = error instanceof Error ? error.message.trim() : '', why = whyShut(error) ?? (DAMAGED.test(said) ? 'It is damaged or not whole' : said);
  return `${name} cannot be read.${why ? ` ${why[0]!.toUpperCase()}${why.slice(1).replace(/\.$/u, '')}.` : ''}`;
}
/** Throws a sentence that names the first one that cannot be read. */
export function readPhotos({ folder, names }: Given): ReadonlyMap<string, Pixels> {
  return new Map(names.map((name) => {
    try { const { data, height, width } = loadHandImage(join(folder, name)).photo; return [name, { width, height, data: data as Uint8ClampedArray<ArrayBuffer> }] as const; } catch (error) { throw new Sentence(unreadable(name, error)); }
  }));
}

/** What can be read of them, and of each of the others why not. Throws where nothing can. */
export function readWhatCan(given: Given): { readonly photos: ReadonlyMap<string, Pixels>; readonly unread: ReadonlyMap<string, string> } {
  const photos = new Map<string, Pixels>(), unread = new Map<string, string>();
  for (const name of given.names) try { photos.set(name, readPhotos({ ...given, names: [name] }).get(name)!); } catch (error) { if (!(error instanceof Sentence)) throw error; unread.set(name, error.message); }
  if (!photos.size) throw new Sentence(given.names.length === 1 ? [...unread.values()][0]! : `None of the photos in ${given.folder} can be read. ${[...unread.values()][0] ?? ''}`.trim());
  return { photos, unread };
}

export interface Ran { readonly end: RoadEnd; /** It was stopped, or its time was over, before anybody had finished checking it. */ readonly isCutOff: boolean; /** The wish needed a picture that only an image model can draw. */ readonly wantedPicture: boolean }
export async function runWish({ ask, asks, beside, box, files, front, isAlone, onStage, recipes, strongest, tools, wish }: { /** One photo that was named by itself, and no recipe is to come of it: what belongs to others, or brings no wish along, stays where it is as they do. */ readonly isAlone: boolean; readonly ask: Asker['ask']; readonly asks: number; readonly box: AskBox; readonly files: BoxJob; /** The front that the line is written in: its guide, its unit of places, and a shelf where it can keep things. */ readonly front: Front; /** What only the box reads for this program, such as what code measured of its photos together. */ readonly beside?: (program: string) => Promise<KeptIn | null>; readonly onStage: (stage: string) => void; /** Under front 4: what its writer is told of recipes, and who reads out what its program declares. */ readonly recipes?: Lent; /** For a hard wish on a plan: its writer. Without it the usual one writes all. */ readonly strongest?: Strongest; readonly tools: MacTools; readonly wish: string }): Promise<Ran> {
  const { given: { names }, photos, signal } = files;
  // Whoever is asked makes the JPEG; until then a token stands for the pixels.
  const behind = new WeakMap<Uint8Array, Pixels>(), jpeg = (picture: Pixels): Promise<Uint8Array<ArrayBuffer>> => { const token = new Uint8Array(1); behind.set(token, picture); return Promise.resolve(token); };
  const leftOpen = isAlone ? leavesPlaceOpen(wish) : null, memory = newMemory(), about = await box.see(files, jpeg, front), inFront = front === 4 ? { front } : {};
  const write: RoadJob['write'] = async (prompt, pictures, who, stop) => {
    const { page, task } = pageAndTask(prompt), isLed = strongest !== undefined && who === 'large';
    try { return (await ask({ for: 'steer', model: isLed ? 'lead' : 'large', page, words: task, pictures: pictures.map(({ jpeg: token }) => behind.get(token)!) }, stop)).text; } catch (error) {
      if (!isLed || stop.aborted || !(error instanceof NoAnswer)) throw error;
      throw new WriterError('why' in error && error.why === 'plan-used-up' ? 'plan-used-up' : 'failed');
    }
  };
  let stands: RoadEnd | null = null, isCutOff = false, isMending = false;
  /** What a Stop breaks off is not done, also where the road goes on without it. */
  const whole = <T,>(work: Promise<T>): Promise<T> => work.catch((error: unknown) => { isCutOff ||= signal.aborted; throw error; });
  const cutOff = (one: RoadEnd): RoadEnd => ({ ...one, doubts: [...one.doubts, `${endedBy(signal)} before ${isMending || one.looks.length ? 'what was found in it was mended' : 'anybody had finished checking it'}.`] });
  const end = await takeRoad({
    wish, files: names, lists: '', page: kitPage(),
    photo: (name) => Promise.resolve(photos.get(name) ?? null), memory, cutOut: tools.cutOut, ...(tools.clear ? { clear: tools.clear } : {}), imagine: tools.imagine, signal, look: gearOf('claude').look, jpeg, standsOut: tools.cutout,
    pictures: about.pictures, task: { words: wish, about: about.words, pictures: about.pictures.length, inLines: IN_LINES, ...inFront, ...(leftOpen ? { leftOpen } : {}) },
    ...inFront, ...(front === 4 ? { shelf: new KeptShelf(new LinesLeft()), ...(recipes ? { recipes } : {}) } : {}),
    agree: () => Promise.resolve(false), onStage: (step) => { isMending ||= step === 'mending'; onStage(step); }, onStands: (now) => { stands = { ...now, memory }; isMending = false; },
    ports: { ...macPorts(tools, front), asks, ask: (...asked) => whole(ask(...asked)) },
    glance: (outcome) => whole(box.glance(files, jpeg, outcome)),
    write: strongest ? strongestFirst(write, strongest) : write,
    run: async (program, still, kept) => box.run(program, files, still, besides(await beside?.(program), kept), { front, ...(kept?.isShelf ? { desk: false } : {}), ...(leftOpen ? { leftOpen } : {}) }),
  }).then((one) => (isCutOff ? cutOff(one) : one), (error: unknown) => {
    // Who stops now keeps what stands.
    if (!signal.aborted || !stands) throw error;
    isCutOff = true;
    return cutOff(stands);
  });
  return { end, isCutOff, wantedPicture: [...memory.steps.values()].some(({ tool }) => tool === 'imagine') };
}
