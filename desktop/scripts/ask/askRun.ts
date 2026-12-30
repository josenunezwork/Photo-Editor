/** One wish over a few photos, from the command line: the road of the app (askRoad/road.ts) with the parts the measuring scripts lend it. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import { clearAway } from '@/lib/automation/askRoad/clearAway';
import { cutOut } from '@/lib/automation/askRoad/cutOut';
import { imagine } from '@/lib/automation/askRoad/imagine';
import { newMemory } from '@/lib/automation/askRoad/passes';
import { takeRoad, type RoadEnd } from '@/lib/automation/askRoad/road';
import { cutOut as cutFree } from '@/lib/automation/cutTool/cutOut';
import { lookAtFiles, lookAtOutcome, type LookTools } from '@/lib/automation/program/programLook';
import { pageAndTask } from '@/lib/automation/program/programTask';
import { gearOf } from '@/lib/automation/program/writerGears';
import { ProgramBoxError, type ProgramBoxGiven } from '@/lib/automation/programBox/programBox';
import { runProgramInBox } from '@/lib/automation/programBox/programBoxRun';

import { loadHandImage } from '../../../scripts/hand/io';
import { openBox } from '../askHarness/boxPort';
import { localTools } from '../askHarness/chainPorts';
import { fillHere } from '../askHarness/fillHere';
import { factsOf } from '../askHarness/wishFolder';
import type { Asker } from './askAskers';
import type { Given } from './askFiles';
import { Sentence } from './askWords';

const KIT = join(import.meta.dirname, '../../../src/lib/automation/programBox/kit');
const NO_PAINTER = 'No image model is there for this wish: `imagine` refuses, and a hard edge cannot be had. Do it with the other commands, or let `answer` say what is missing.';

/** Read before anything is sent: one that cannot be read ends the run while it is still free. */
export function readPhotos({ folder, names }: Given): ReadonlyMap<string, Pixels> {
  return new Map(names.map((name) => {
    try { const { data, height, width } = loadHandImage(join(folder, name)).photo; return [name, { width, height, data: data as Uint8ClampedArray<ArrayBuffer> }] as const; } catch (error) { throw new Sentence(`${name} cannot be read. ${error instanceof Error ? error.message : ''}`.trim()); }
  }));
}

export interface Ran { readonly end: RoadEnd; /** The wish needed a picture that only an image model can draw. */ readonly wantedPicture: boolean; /** Something had to be cut out, and the model for it is not here. */ readonly lacksCutter: boolean }
export async function runWish({ asker, given: { folder, names }, onStage, photos, signal, wish }: { readonly asker: Asker; readonly given: Given; readonly onStage: (stage: string) => void; readonly photos: ReadonlyMap<string, Pixels>; readonly signal: AbortSignal; readonly wish: string }): Promise<Ran> {
  const box = await openBox().catch(() => { throw new Sentence('The box that programs run in did not open. Run npm install in the folder “desktop”, then try again.'); }), tools = localTools();
  let isFree: Promise<unknown> = Promise.resolve(), lacksCutter = false;
  /** One box, and one program in it at a time. */
  const inTurn = <T,>(work: () => Promise<T>): Promise<T> => { const mine = isFree.then(work); isFree = mine.catch(() => undefined); return mine; };
  const readFile = (name: string): Promise<ProgramBoxGiven | null> => { const own = photos.get(name); return Promise.resolve(own ? { width: own.width, height: own.height, data: new Uint8Array(own.data.buffer, own.data.byteOffset, own.data.byteLength) } : null); };
  // Whoever is asked makes the JPEG; until then a token stands for the pixels.
  const behind = new WeakMap<Uint8Array, Pixels>(), jpeg = (picture: Pixels): Promise<Uint8Array<ArrayBuffer>> => { const token = new Uint8Array(1); behind.set(token, picture); return Promise.resolve(token); };
  const looking: LookTools = { port: box.port, readFile, signal, jpeg: ({ bytes, height, width }) => jpeg({ width, height, data: new Uint8ClampedArray(bytes) }) }, memory = newMemory();
  const cutout: typeof tools.cutout = async (photo, stop) => { try { return await tools.cutout(photo, stop); } catch (error) { lacksCutter = true; if (stop.aborted) throw error; throw new NoAnswer('The cut-out model is not on this Mac.'); } };
  try {
    const about = await inTurn(() => lookAtFiles(looking, names, true));
    const end = await takeRoad({
      wish, files: names, lists: '', page: [...['PAGE.md', 'PHOTO.md'].map((name) => readFileSync(join(KIT, name), 'utf8').trim()), NO_PAINTER].join('\n\n'),
      photo: (name) => Promise.resolve(photos.get(name) ?? null), memory, cutOut, clear: clearAway, imagine, signal, look: gearOf('claude').look, jpeg, standsOut: cutout,
      pictures: about.pictures, task: { words: wish, about: about.words, pictures: about.pictures.length },
      agree: () => Promise.resolve(false), onStage,
      ports: { cutout, cut: cutFree, sam: null, fill: fillHere, asks: asker.asks, ask: asker.ask },
      glance: (outcome) => inTurn(() => lookAtOutcome(looking, names, outcome)),
      write: async (prompt, pictures, _who, stop) => { const { page, task } = pageAndTask(prompt); return (await asker.ask({ for: 'steer', model: 'large', page, words: task, pictures: pictures.map(({ jpeg: token }) => behind.get(token)!) }, stop)).text; },
      run: (program, still) => inTurn(() => {
        const once = (): ReturnType<typeof runProgramInBox> => runProgramInBox(box.port, { folder: { files: names, open: null }, program, tools: still, readFile, readFacts: (name) => factsOf(folder, name) }, signal);
        // A full Mac ends the box or does not open it, and that says nothing of the program.
        return once().catch((error: unknown) => { if (!(error instanceof ProgramBoxError) || !['crashed', 'unavailable'].includes(error.code) || signal.aborted) throw error; return once(); });
      }),
    });
    return { end, lacksCutter, wantedPicture: [...memory.steps.values()].some(({ tool }) => tool === 'imagine') };
  } finally { tools.close(); box.close(); }
}
