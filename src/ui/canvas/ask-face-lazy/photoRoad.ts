/**
 * The road for photos behind the bar: the same program and the same box, and in it the photo tools `cutOut` and `imagine`
 * (askRoad/road.ts). Here stands what the app lends it: the photos themselves, the engine, the price before a picture is paid,
 * and what somebody who looked close still doubts. programRoad.ts decides when it is taken.
 */
import { WALK_PAGE, type Looked } from '@/lib/automation/askLook/look';
import type { AskFaceDoubt, AskFaceEvent, AskPlan } from '@/lib/automation/askFace/askFace';
import { NoAnswer, type Box, type PaintAsk, type Pixels } from '@/lib/automation/askChain/types';
import { cutOut } from '@/lib/automation/askRoad/cutOut';
import { imagine } from '@/lib/automation/askRoad/imagine';
import { goingOn, newMemory, type Memory, type PassPlan, type Paying, type Step } from '@/lib/automation/askRoad/passes';
import { takeRoad } from '@/lib/automation/askRoad/road';
import { isPicture, sourcesOf } from '@/lib/automation/programBox/manyNames';
import { SEEN_EDGE } from '@/lib/automation/programBox/kit/photoTools';
import { ProgramBoxError, type ProgramBoxOutcome, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { oneLine } from '@/lib/automation/programBox/fileNames';
import type { ProgramBoxPort, ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';
import type { ProgramTask } from '@/lib/automation/program/programTask';
import type { AskWriter } from '@/lib/automation/program/writeProgram';
import type { WriterGear } from '@/lib/automation/program/writerGears';
import { countNoun } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import { readForProgram } from '@/ui/canvas/program-box-lazy/programBoxResults';
import { glanceAtFiles, glanceAtOpen, glanceAtOutcome, jpegOf, type Glance } from '@/ui/canvas/program-box-lazy/programGlance';
import type { ProgramLive } from '@/ui/canvas/program-box-lazy/programLive';

import { photoPorts, readOpenPhoto } from './photoPorts';

const LISTED = new Intl.ListFormat('en', { type: 'conjunction', style: 'long' });
const COPY = {
  looks: (who: string, hasLists: boolean) => `When a photo tool cuts something out or draws, ${who} looks at it close up before you see the result, through the engine on this Mac and with your own sign-in: it gets your words, small pictures of what you gave, close views of the things that are cut out and of the places that changed${hasLists ? ', and the beginning of your lists' : ''}.`,
  draws: 'If a picture has to be drawn, or an edge cannot be found on this Mac, you see the price first. Only after your yes Google gets the photo that changes, or the part of it, other photos it has to look at, and the words for the change. All of them stand beside the price.',
  plan: (count: number) => (count === 1 ? 'The image model draws one picture for this.' : `The image model draws ${countNoun(count, 'picture')} for this.`), planEdge: (count: number) => (count === 1 ? 'The image model has to find an edge that this Mac cannot find.' : `The image model has to find ${String(count)} edges that this Mac cannot find.`), planBoth: (count: number) => `The image model draws ${countNoun(count, 'picture')} for this, some only to find an edge that this Mac cannot find.`,
  gets: ({ at, isAgain, of, others, tool, words }: Paying) => `Google gets ${tool === 'cutOut' ? `the part of ${of} around ${words}` : `${at ? `a part of ${of}` : of}${others.length > 0 ? `, together with ${LISTED.format(others)}` : ''}`}, with these words: “${words}”${isAgain ? ' It was paid before, and its picture was lost on the way.' : ''}`,
  cuts: (words: string) => `Cutting out ${words}`, draws1: 'Drawing the change', checks: 'Looking at it close up', drew: 'An image model drew what is new in it.',
  nobody: 'Nobody could look at this one close up. Please look yourself.', rest: (count: number) => `Nobody has looked at the other ${countNoun(count, 'picture')} close up. Please look yourself.`, layer: 'Ask',
} as const;

const [photoTools = ''] = Object.values(import.meta.glob<string>('/src/lib/automation/programBox/kit/PHOTO.md', { eager: true, query: '?raw', import: 'default' }));
/** The commands with the photo tools, as they were measured (runRoad.ts). */
export const photoPage = (page: string, canPaint: boolean): string => `${page.trim()}\n\n${photoTools.trim()}${canPaint ? '' : '\n\nNo image model is there for this wish: `imagine` refuses, and a hard edge cannot be had. Do it with the other commands, or let `answer` say what is missing.'}`;

/** The most photos of one wish: each is a picture of its own beside the text, so that places can be read off it. */
export const MOST_PHOTOS = 8;
/** `flat`: the name of the open photo as a file; null over files. */
export interface PhotoWay { readonly canPaint: boolean; readonly look: Glance; readonly flat: string | null }
const flatName = (name: string): string => { const line = oneLine(name).replaceAll('/', '-'); return /\.(?:png|jpe?g|webp|tiff?)$/iu.test(line) ? line : `${line.replace(/\.\w+$/u, '') || 'photo'}.png`; };

/** Null: too many photos, or none; then the wish goes the plain way. */
export async function photoWay(files: readonly File[] | null, document: Document | null, canPaint: boolean, port: ProgramBoxPort, signal: AbortSignal): Promise<PhotoWay | null> {
  if (files) { const count = files.filter(({ name }) => isPicture(name)).length; return count > 0 && count <= MOST_PHOTOS ? { canPaint, flat: null, look: await glanceAtFiles(files, port, signal, true) } : null; }
  if (!document) return null;
  const flat = flatName(document.name), look = await glanceAtOpen(document, { name: flat, edge: SEEN_EDGE });
  return look.open ? { canPaint, flat, look } : null;
}
const isList = ({ name }: File): boolean => /\.(?:csv|txt)$/iu.test(name);
/** Who looks close: the engine on this Mac asks nobody else (chainService.ts), whoever writes the program. */
export const LOOKER = 'Claude';
/** What leaves beside the program's own turns, in words. */
export const photoSends = ({ canPaint }: PhotoWay, files: readonly File[] | null): string => [COPY.looks(LOOKER, files?.some(isList) ?? false), ...(canPaint ? [COPY.draws] : [])].join('\n');

/** Each photo is decoded once while there is room: a program runs several times. */
const HELD_BYTES = 512 * 1024 * 1024;
function held(read: (name: string) => Promise<Pixels | null>): (name: string) => Promise<Pixels | null> {
  const all = new Map<string, Pixels | null>();
  let room = HELD_BYTES;
  return async (name) => {
    const known = all.get(name);
    if (known !== undefined) return known;
    const photo = await read(name), bytes = photo?.data.byteLength ?? 0;
    if (bytes <= room) { room -= bytes; all.set(name, photo); }
    return photo;
  };
}

type Layer = Extract<ProgramBoxResult, { readonly kind: 'layer' }>;
type Picture = Extract<ProgramBoxResult, { readonly kind: 'picture' }>;
/** Only what is not as it was, on clear ground: the rest is the photo itself, still there below. Null when the picture is clearer somewhere than the photo, or the same: then it cannot lie on it like that. */
function onlyNew(bytes: Uint8Array, { data }: Pixels): Uint8Array | null {
  const out = bytes.slice(), now = new Uint32Array(out.buffer), was = new Uint32Array(data.buffer, data.byteOffset, now.length);
  let changed = 0;
  for (let p = 0; p < now.length; p += 1) { if (now[p] === was[p]) now[p] = 0; else if (out[p * 4 + 3] === 255) changed += 1; else return null; }
  return changed > 0 ? out : null;
}
/** The one finished picture of the open photo lies on it as a layer, and in another size the canvas takes that size. Several are new files. */
function overOpen(results: readonly ProgramBoxResult[], flat: string, own: Pixels): { readonly results: readonly ProgramBoxResult[]; readonly frame: PhotoEnd['frame']; readonly hidesPhoto: boolean; /** The picture that lies there in the photo's own size. */ readonly lies: string | null } {
  const hasLayers = results.some(({ kind }) => kind === 'layer'), pictures = results.filter((one): one is Picture => one.kind === 'picture'), [one] = pictures;
  if (hasLayers || pictures.length !== 1 || !one || one.packed) return { results, frame: null, hidesPhoto: false, lies: hasLayers ? flat : null };
  const isSame = one.width === own.width && one.height === own.height, over = isSame ? onlyNew(one.bytes, own) : null;
  const layer: Layer = { kind: 'layer', name: COPY.layer, left: 0, top: 0, width: one.width, height: one.height, opacity: 1, blendMode: 'normal', bytes: over ?? one.bytes };
  return { results: results.map((other) => (other === one ? layer : other)), frame: isSame ? null : { width: one.width, height: one.height }, hidesPhoto: !over, lies: isSame ? one.name : null };
}

/** New layers as the picture they make on the open photo. One that mixes in another way than plainly is left to the small look, which knows how. */
function together(outcome: ProgramBoxOutcome, flat: string, photo: Pixels): ProgramBoxOutcome {
  const layers = outcome.results.filter((one): one is Layer => one.kind === 'layer');
  if (layers.length === 0 || layers.some(({ blendMode, packed }) => blendMode !== 'normal' || packed)) return outcome;
  const { height, width } = photo, data = photo.data.slice(), laid: Box[] = [];
  for (const { bytes, height: high, left, opacity, top, width: wide } of layers) {
    laid.push({ left, top, right: left + wide, bottom: top + high });
    for (let y = Math.max(0, -top); y < high && y + top < height; y += 1) for (let x = Math.max(0, -left); x < wide && x + left < width; x += 1) {
      const from = (y * wide + x) * 4, to = ((y + top) * width + x + left) * 4, over = bytes[from + 3]! / 255 * opacity;
      if (over === 0) continue;
      const under = data[to + 3]! / 255 * (1 - over), all = over + under;
      for (let channel = 0; channel < 3; channel += 1) data[to + channel] = (bytes[from + channel]! * over + data[to + channel]! * under) / all;
      data[to + 3] = all * 255;
    }
  }
  return { ...outcome, results: [...outcome.results.filter(({ kind }) => kind !== 'layer'), { kind: 'picture', name: flat, width, height, quality: null, bytes: new Uint8Array(data.buffer), laid }] };
}

const bitmap = ({ data, height, width }: Pixels) => (): Promise<ImageBitmap> => createImageBitmap(new ImageData(new Uint8ClampedArray(data), width, height));
/** Each under the name of the photo it was made of. `lies`: the picture that lies on the open photo as it is, so a place in it is a place there. */
function doubtsOf(looks: readonly Looked[], given: readonly string[], pictures: number, lies: string | null): AskFaceDoubt[] {
  const from = sourcesOf(looks.map(({ name }) => name), given), all = looks.flatMap(({ doubts, name }): AskFaceDoubt[] => (doubts === null ? [{ name: from(name) ?? name, why: COPY.nobody }] : doubts.map(({ place, why }) => ({
    name: from(name) ?? name, why, ...(place ? { picture: bitmap(place.now), ...(place.before ? { before: bitmap(place.before) } : {}), ...(name === lies ? { box: { left: place.box.left, top: place.box.top, width: place.box.right - place.box.left, height: place.box.bottom - place.box.top } } : {}) } : {}),
  }))));
  return looks.length > 0 && pictures > looks.length ? [...all, { why: COPY.rest(pictures - looks.length) }] : all;
}

function planWords({ aboutUsd, mostUsd, pictures }: PassPlan): AskPlan {
  const edges = pictures.filter(({ tool }) => tool === 'cutOut').length;
  return { aboutUsd, mostUsd, words: edges === 0 ? COPY.plan(pictures.length) : edges === pictures.length ? COPY.planEdge(edges) : COPY.planBoth(pictures.length), gets: pictures.map(COPY.gets).join('\n') };
}

/** What is known from sentence to sentence of one wish: what was drawn and cut out, and what that cost. */
export interface PhotoDesk { memory: Memory | null; readonly photo: (name: string) => Promise<Pixels | null> }
/** `signal`: until the bar is closed. */
export const photoDesk = (files: readonly File[] | null, document: Document | null, signal: AbortSignal): PhotoDesk => ({
  memory: null,
  photo: held(async (name) => {
    if (!files) return document ? readOpenPhoto(document, signal) : null;
    const file = files.find((one) => one.name === name), given = file && isPicture(name) ? await readForProgram(file) : null;
    return given && 'data' in given ? { width: given.width, height: given.height, data: new Uint8ClampedArray(given.data) } : null;
  }),
});

export interface PhotoJob {
  readonly way: PhotoWay;
  readonly desk: PhotoDesk;
  /** What they said, all of it. */
  readonly wish: string;
  readonly task: ProgramTask;
  readonly page: string;
  readonly files: readonly File[] | null;
  readonly look: WriterGear['look'];
  readonly port: ProgramBoxPort;
  readonly ask: AskWriter;
  readonly run: (program: string, tools: ProgramBoxTools) => Promise<ProgramBoxOutcome>;
  /** What this run has read so far. */
  readonly read: () => readonly string[];
  /** Throws once the photo is not the one any more that the person sent. */
  readonly checkStillOpen: () => void;
  readonly live: ProgramLive;
  readonly send: (event: AskFaceEvent) => void;
  /** Waits for the press under the price. */
  readonly agree: (plan: AskPlan) => Promise<boolean>;
  readonly signal: AbortSignal;
}
export interface PhotoEnd { readonly program: string; readonly outcome: ProgramBoxOutcome; readonly doubts: readonly AskFaceDoubt[]; /** For the person, beside what the program says. */ readonly notes: readonly string[]; /** Another size for the canvas. */ readonly frame: { readonly width: number; readonly height: number } | null; /** The new layer holds all there is to be seen. */ readonly hidesPhoto: boolean }

export async function takePhotoRoad({ agree, ask, checkStillOpen, desk, files, live, look, page, port, read, run, send, signal, task, way: { canPaint, flat, look: { pictures }, look: { open } }, wish }: PhotoJob): Promise<PhotoEnd> {
  const names = flat === null ? files!.map(({ name }) => name) : [flat], own = flat === null ? null : await desk.photo(flat), ports = photoPorts(canPaint), memory = desk.memory ? goingOn(desk.memory) : newMemory();
  const lists = (await Promise.all((files ?? []).filter(isList).map(async (file) => `${file.name}:\n${(await file.slice(0, 2000).text()).trim()}`))).join('\n');
  if (flat !== null && !own) throw new ProgramBoxError('input');
  /** The results an image model had a hand in. */
  const drawn = new WeakSet<ProgramBoxOutcome>();
  desk.memory = memory;
  /** Before each question that goes out: nothing of a photo that has changed, and nothing of it is paid. */
  const leaves = (): void => { try { checkStillOpen(); } catch { throw Object.assign(new NoAnswer('The photo has changed.'), { usd: 0 }); } };
  const onStep = ({ at, state, tool, words }: Step): void => {
    if (state !== 'doing') return;
    send({ kind: 'saying', words: tool === 'cutOut' ? COPY.cuts(words) : COPY.draws1 });
    if (at && flat !== null) send({ kind: 'touching', places: [{ name: words, box: { left: at.left, top: at.top, width: at.right - at.left, height: at.bottom - at.top } }] });
  };
  const end = await takeRoad({
    wish, files: names, lists, page: photoPage(page, canPaint), photo: desk.photo, memory, cutOut, imagine, signal, look, pictures, task,
    jpeg: ({ data, height, width }) => jpegOf({ width, height, bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }),
    // Money that is gone is told, also when its picture comes after Stop.
    agree: (plan) => agree(planWords(plan)), onSpent: (usd) => { send({ kind: 'spent', usd }); },
    onStep, onStage: (step) => { if (!signal.aborted) live.step(step); },
    ports: {
      ...ports, ask: (one, stop) => { leaves(); if (one.page === WALK_PAGE) send({ kind: 'checking', words: COPY.checks }); return ports.ask(one, stop); },
      ...(ports.paint ? { paint: (one: PaintAsk, stop: AbortSignal) => { leaves(); return ports.paint!(one, stop); } } : {}),
    },
    read,
    glance: (outcome) => glanceAtOutcome(outcome, open, files ?? [], port, signal, own && flat !== null ? { name: flat, photo: own } : null),
    write: (prompt, shown, _who, stop) => ask(prompt, shown, stop),
    run: async (text, tools) => {
      let hasDrawn = false;
      const outcome = await run(text, { ...tools, answer: async (question, stop) => { const given = await tools.answer(question, stop); if (question.tool === 'imagine' && 'step' in given.header) hasDrawn = true; return given; } });
      if (hasDrawn) drawn.add(outcome);
      return outcome;
    },
    ...(own && flat !== null ? { together: (outcome: ProgramBoxOutcome) => together(outcome, flat, own) } : {}),
  });
  signal.throwIfAborted();
  const { answer, printed, results } = end.outcome, laid = flat !== null && own ? overOpen(results, flat, own) : { results, frame: null, hidesPhoto: false, lies: null };
  const seen = results.filter(({ kind }) => kind === 'picture').length + (flat !== null && results.some(({ kind }) => kind === 'layer') ? 1 : 0);
  return { program: end.program, outcome: { answer, printed, results: laid.results }, frame: laid.frame, hidesPhoto: laid.hidesPhoto, notes: drawn.has(end.outcome) ? [COPY.drew] : [], doubts: [...doubtsOf(end.looks, names, seen, laid.lies), ...end.doubts.map((why) => ({ why }))] };
}
