/** What the app lends a wish that is worked out once for many photos (askSet/onceForAll.ts): the photo tools of a single photo, the box, the engine's own door, and what is kept of the set. */
import { cutOut } from '@/lib/automation/askRoad/cutOut';
import { clearAwayAside } from '@/lib/automation/askRoad/clearAwayAside';
import { imagine } from '@/lib/automation/askRoad/imagine';
import { lookAside } from '@/lib/automation/askRoad/overLookAside';
import { NoAnswer, type ModelAnswer, type ModelAsk, type Pixels } from '@/lib/automation/askChain/types';
import { deskPage } from '@/lib/automation/askDesk/page';
import { talkInWords } from '@/lib/automation/askDesk/talkInWords';
import { factsTable } from '@/lib/automation/askSet/factsTable';
import type { OnceHands } from '@/lib/automation/askSet/onceForAll';
import { oneOf } from '@/lib/automation/askSet/sideBySide';
import { PhotoGone, type SetPorts } from '@/lib/automation/askSet/types';
import { ASK_FRONT } from '@/lib/automation/program/askFront';
import { chainPage } from '@/lib/automation/program/chainPage';
import type { Front } from '@/lib/automation/programBox/programBox';
import { runProgramInBox, type ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';
import { lentTo } from '@/ui/canvas/ask-face-lazy/lentHere';
import { photoPorts } from '@/ui/canvas/ask-face-lazy/photoPorts';

import { onceAtOnceHere } from './atOnceHere';
import type { SetRunStore } from './setRunStore';

const text = (all: Record<string, string>): string => Object.values(all)[0] ?? '';
const DESK = text(import.meta.glob<string>('/src/lib/automation/askDesk/DESK.md', { eager: true, query: '?raw', import: 'default' })), DESK_4 = text(import.meta.glob<string>('/src/lib/automation/askDesk/DESK-4.md', { eager: true, query: '?raw', import: 'default' })), PHOTO = text(import.meta.glob<string>('/src/lib/automation/programBox/kit/PHOTO.md', { eager: true, query: '?raw', import: 'default' }));

interface OnceHere { readonly words: string; /** What its project lends goes into the box under front 4. */ readonly projectId?: string | null; readonly page: string; readonly asks: number; readonly boxes: readonly ProgramBoxPort[]; readonly signal: AbortSignal; readonly store: SetRunStore; readonly ask: (one: ModelAsk, signal: AbortSignal) => Promise<ModelAnswer>; readonly ports: Pick<SetPorts, 'record' | 'small'>; readonly files: { readonly print: OnceHands['print']; readonly load: OnceHands['load']; readonly keep: (name: string, hash: string, picture: Pixels, alone: null) => Promise<string>; readonly kept: (kept: string, isAlone: boolean) => Promise<Pixels> } }
export async function onceHands({ ask, asks, boxes, files, page, ports: { record, small }, projectId = null, signal, store, words }: OnceHere): Promise<OnceHands> {
  /** Each box takes one program at a time. */
  const atFront = ASK_FRONT === 4 ? { front: ASK_FRONT } : {}, inBox = oneOf(boxes), tools = await photoPorts(false, undefined, asks), kit = `${page.trim()}\n\n${PHOTO.trim()}`;
  const lent = ASK_FRONT === 4 ? await lentTo(projectId) : null, orNone = <T,>(work: Promise<T>, none: typeof NoAnswer | typeof PhotoGone): Promise<T | null> => work.catch((error: unknown) => { if (error instanceof none) return null; throw error; });
  return {
    ...(lent ? { recipes: lent } : {}),
    // Measured for this run alone, when the first program or group needs it.
    ...(ASK_FRONT === 4 ? { table: factsTable({ print: files.print, load: (name) => orNone(files.load(name), PhotoGone), find: (photo) => orNone(tools.cutout(photo, signal), NoAnswer), cutter: 'here', kept: { get: () => Promise.resolve(null), put: () => Promise.resolve() } }) } : {}),
    record, small, print: files.print, load: files.load, keep: (name, hash, picture) => files.keep(name, hash, picture, null), kept: (kept) => files.kept(kept, false),
    program: { get: async (key) => { const said = await store.answer(key).catch(() => null); return said === null ? null : JSON.parse(said) as Awaited<ReturnType<OnceHands['program']['get']>>; }, put: (key, one) => store.putAnswer(key, JSON.stringify(one)) },
    work: {
      cutOut, imagine, clear: clearAwayAside(), eyes: lookAside(), ports: { ...tools, ask, ...(ASK_FRONT === 4 ? { counted: ASK_FRONT } : {}) }, talk: talkInWords(ask, ASK_FRONT), model: 'large',
      page: deskPage(ASK_FRONT === 4 ? DESK_4 : DESK, kit, false, { words, about: '' }, ASK_FRONT), ...atFront,
      // No image model is there for a set, so nobody is asked for its price.
      agree: () => Promise.resolve(false),
    },
    lines: chainPage(kit, ASK_FRONT), ...atFront,
    run: (program, names, given, desk, front?: Front) => inBox((box) => runProgramInBox(box, {
      folder: { files: [...names, ...desk?.names ?? []], open: null }, program, front, tools: given,
      readFile: async (name) => { const own = desk?.read(name); if (own) return own; const { data, height, width } = await files.load(name); return { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }; },
      ...(desk ? { pack: (one) => { desk.onResult(one); return Promise.resolve(one); } } : {}),
    })),
    atOnce: onceAtOnceHere(),
  };
}
