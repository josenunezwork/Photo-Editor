/** What `runSet` needs of a photo, done with a few hands of whoever runs it: the Mac app and the runner on the command line do the same with the same photo. */
import { sized } from '@/lib/automation/askChain/picture';
import { ProgramBoxError, type ProgramBoxGiven } from '@/lib/automation/programBox/programBox';
import { runProgramInBox, type ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';
import { isEmptied } from '@/lib/automation/askRoad/emptied';
import { plainlyNot } from '@/lib/automation/askRoad/plainlyNot';
import type { CutEye } from '@/lib/automation/cutTool/cutEye';
import { EYE_PAGES } from '@/lib/automation/cutTool/eyePages';
import { isRecord } from '@/lib/guards';

import { BY_GROUND } from './byGround';
import { CUT, isEnlargedTooMuch, LAID, LINES_BEFORE, MOST_LARGER, PLACED, SOFT, TOLD, wrapped, type ToldProduct } from './kit';
import { MADE_BY } from './madeBy';
import { measureSetPhoto } from './measure';
import type { KnowAsk } from './knowCut';
import { packCut, unpackCut, type KeptCut } from './keptCuts';
import { lookAtCuts, viewOf, type CutView } from './lookAtCut';
import { bringsItsCut, knowPhoto, type KnownPhoto } from './photoFacts';
import { oneOf, places, type SideBySide } from './sideBySide';
import { PhotoGone, Unanswered, type PhotoFacts, type Pixels, type RunOne, type SetAsk, type SetPorts } from './types';
import { SOFT_WORDS, VERY_SOFT_WORDS, whyNot } from './words';

export type SetStep = 'reading' | 'cutting' | 'asking' | 'making' | 'saving';
/** The cutter broke off, twice: that says nothing about the photo. */
class CutBroke extends Error { constructor(options?: ErrorOptions) { super('Cutting it out broke off.', options); this.name = 'CutBroke'; } }
export interface SetHands {
  /** Each takes one program at a time. */
  readonly boxes: readonly ProgramBoxPort[];
  /** Tells the bytes of this photo apart from those of any other. */
  readonly print: (name: string) => Promise<string>;
  readonly load: (name: string) => Promise<Pixels>;
  /** Of a few words, short enough for the name of a file. */
  readonly hash: (words: string) => string;
  /** Keeps a result, and small the product alone as it went into it. Gives the name it is kept under. */
  readonly keep: (name: string, hash: string, picture: Pixels, alone: Pixels | null) => Promise<string>;
  readonly kept: (kept: string, isAlone: boolean) => Promise<Pixels>;
  /** Throws `Unanswered` where the same question may get its answer the next time. */
  readonly ask: SetPorts['ask'];
  readonly record: SetPorts['record'];
  /** Hears why a cut failed, before it is tried once more. */
  readonly cutFailed?: (name: string, error: unknown) => void;
  /** Cuts a photo out and measures it (`knowCut`), several at once: in workers, or in processes of their own. */
  readonly know: (ask: KnowAsk, photo: () => Promise<Pixels>, signal: AbortSignal) => Promise<KeptCut>;
  readonly atOnce?: SideBySide;
  /** Cuts that outlive this window: a set that was broken off does not cut out its photos again. The keys change with `MADE_BY`. */
  readonly keptCuts?: { readonly get: (key: string) => Promise<KeptCut | null>; readonly put: (key: string, one: KeptCut) => Promise<void> };
  /** Cuts made before in this window: after a stop none is made twice. */
  readonly cuts?: Map<string, KeptCut>;
  /** What the person asked for: with it code holds each result against it. */
  readonly wish?: string;
  /** Where the time goes. */
  readonly timed: <T>(step: SetStep, work: () => Promise<T>) => Promise<T>;
}

/** So many questions in a row without an answer: then it is not the question. */
const MOST_SILENT = 5;
const ALONE = 640, /** Small copies held at once: about a hundred megabytes. */ MOST_COPIES = 100, AGAIN = 'This is a second look: go over every part of it.', stillThere = (fault: string): string => ` An earlier cut had this fault: “${fault}” Answer "no" where it is still there, whatever the thing is called.`;
/** How often the same run is tried again when the box, not the program, gave up: on a busy Mac it stops after some silence. */
const BOX_AGAIN = 2;
const isOfMac = (error: unknown): boolean => error instanceof ProgramBoxError && ['crashed', 'reply', 'busy', 'unavailable'].includes(error.code);
const given = ({ data, height, width }: Pixels): ProgramBoxGiven => ({ width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });
const smaller = (one: Pixels, edge: number): Pixels => { const by = Math.min(1, edge / Math.max(one.width, one.height)); return sized(one, { width: Math.max(1, Math.round(one.width * by)), height: Math.max(1, Math.round(one.height * by)) }); };

/** The product as it lies in the finished picture; null when the pixels there are not its own: something lies over it, or it was moved. */
function laidOver(picture: Pixels, laid: { readonly width: number; readonly height: number; readonly bytes: Uint8Array }, left: number, top: number): Uint8Array | null {
  const cover = new Uint8Array(picture.width * picture.height);
  let count = 0, off = 0;
  for (let y = 0; y < laid.height; y += 1) for (let x = 0; x < laid.width; x += 1) {
    const u = x + left, v = y + top, a = laid.bytes[(y * laid.width + x) * 4 + 3]!;
    if (u < 0 || v < 0 || u >= picture.width || v >= picture.height) { if (a >= 128) return null; continue; }
    cover[v * picture.width + u] = a;
    if (a === 255) { count += 1; for (let c = 0; c < 3; c += 1) if (Math.abs(picture.data[(v * picture.width + u) * 4 + c]! - laid.bytes[(y * laid.width + x) * 4 + c]!) > 6) { off += 1; break; } }
  }
  return count > 0 && off < count * 0.05 ? cover : null;
}

/** Under which a cut is kept. */
const cutId = (print: string, { box, even, near, solid }: KnowAsk['how']): string => `${print}${box ? `-${[box.left, box.top, box.right, box.bottom].join('-')}${near ? '-near' : ''}` : ''}${even ? ' even' : ''}${solid ? ' solid' : ''}`;

export function setPorts(hands: SetHands): SetPorts {
  const { timed } = hands, cuts = hands.cuts ?? new Map<string, KeptCut>(), pending = new Map<string, Promise<KeptCut>>();
  const inBox = oneOf(hands.boxes);
  /** Cuts mended after a look, for this run alone: one that is begun again looks at the same cuts as before, and so asks the same. */
  const mended = new Map<string, KeptCut>();
  /** Whole photos opened for a look at once. */
  const opening = places(2);
  const reading = async <T>(name: string, work: () => Promise<T>): Promise<T> => { try { return await work(); } catch (cause) { throw new PhotoGone(name, { cause }); } };
  const load = (name: string): Promise<Pixels> => reading(name, () => timed('reading', () => hands.load(name)));
  const cutting = async (ask: KnowAsk, photo: () => Promise<Pixels>, signal: AbortSignal): Promise<KeptCut> => {
    for (let isAgain = false; ; isAgain = true) try { return await timed('cutting', () => hands.know(ask, photo, signal)); } catch (cause) {
      signal.throwIfAborted();
      if (cause instanceof PhotoGone) throw cause;
      hands.cutFailed?.(ask.name, cause);
      signal.throwIfAborted();
      if (isAgain) throw new CutBroke({ cause });
    }
  };
  let silent = 0, /** Something ended the set: no question gets a second try. */ isOver = false;
  const ask = (one: SetAsk, signal: AbortSignal): Promise<string> => timed('asking', async () => {
    for (let isAgain = false; ; isAgain = true) try { const said = await hands.ask(one, signal); silent = 0; return said; } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof Unanswered)) { isOver = true; throw error; }
      if (!isAgain && !isOver) continue;
      silent += 1;
      throw silent > MOST_SILENT ? new Error(error.message, { cause: error }) : error;
    }
  });
  /** Whole photos opened for a small picture at once: beside those of a look, so that neither waits for the other. */
  const shrinking = places(2), copies = new Map<string, Promise<Pixels>>();
  const smallCopy = (name: string): Promise<Pixels> => {
    const copy = copies.get(name) ?? shrinking(async () => smaller(await load(name), ALONE));
    copies.delete(name);
    copies.set(name, copy);
    copy.catch(() => { if (copies.get(name) === copy) copies.delete(name); });
    for (const oldest of copies.keys()) { if (copies.size <= MOST_COPIES) break; copies.delete(oldest); }
    return copy;
  };
  const kept = async (name: string, how: KnowAsk['how'], signal: AbortSignal): Promise<KeptCut> => {
    const print = await reading(name, () => hands.print(name)), id = cutId(print, how), before = mended.get(id) ?? cuts.get(id);
    // Two photos of the same bytes are one cut under two names.
    if (before) return { ...before, facts: { ...before.facts, name } };
    const under = pending.get(id);
    // The other one is gone, and this one may be there.
    if (under) return under.then((one) => ({ ...one, facts: { ...one.facts, name } }), (error: unknown) => { if (error instanceof PhotoGone && error.photo !== name) return kept(name, how, signal); throw error; });
    const ask = { name, print, how }, photo = (): Promise<Pixels> => load(name), key = `${MADE_BY.toString()} ${id}`, making = (async (): Promise<KeptCut> => {
      const made = await hands.keptCuts?.get(key) ?? await cutting(ask, photo, signal);
      cuts.set(id, made);
      await hands.keptCuts?.put(key, made);
      return { ...made, facts: { ...made.facts, name } };
    })().finally(() => { pending.delete(id); });
    pending.set(id, making);
    return making;
  };
  const know = async (name: string, how: KnowAsk['how'], signal: AbortSignal): Promise<{ photo: Pixels; known: KnownPhoto }> => { const one = await kept(name, how, signal), photo = await load(name); return { photo, known: unpackCut(photo, one) }; };
  return {
    know: async (name, how, signal): Promise<PhotoFacts> => {
      try { return (await kept(name, how, signal)).facts; } catch (error) {
        signal.throwIfAborted();
        return { name, print: '', width: 0, height: 0, facts: null, product: null, not: error instanceof CutBroke ? 'busy' : 'unread', sides: [] };
      }
    },
    // Every size comes from the same copy, so that whoever goes on asks with the very same pictures.
    small: async (from, edge) => smaller('name' in from ? await smallCopy(from.name) : await hands.kept('kept' in from ? from.kept : from.aloneIn, 'aloneIn' in from), edge),
    ask,
    async look(all, signal, isAgain = false) {
      // The very same question would be answered from what is kept.
      const eye: CutEye = ({ page, pictures, words }, stop) => ask({ for: 'cut', page: EYE_PAGES[page], words: isAgain ? `${words}\n${AGAIN}${all[0]?.fault ? stillThere(all[0].fault) : ''}` : words, pictures }, stop);
      const seen = await Promise.all(all.map((one) => opening(async () => {
        const { known: { cover, facts: { facts }, product }, photo } = await know(one.name, one.own ?? {}, signal);
        return { one, view: product && !bringsItsCut(photo) ? viewOf(photo, cover, facts?.isEven ? facts.ground : null) : null };
      }))), some = seen.flatMap(({ one, view }): { one: (typeof all)[number]; view: CutView }[] => (view ? [{ one, view }] : []));
      const looks = await lookAtCuts(some.map(({ one, view }) => ({ view, thing: one.thing, inFull: async () => { const { known, photo } = await know(one.name, one.own ?? {}, signal); return { photo, cover: known.cover }; } })), eye, signal, isAgain), found = new Map(some.map(({ one }, n) => [one, looks[n]!]));
      return Promise.all(all.map(async (one) => {
        const { opened = null, wrong = null } = found.get(one) ?? {};
        if (!opened) return { wrong, isMended: false };
        // From here on the set works with the mended one.
        await opening(async () => {
          const { box, near } = one.own ?? {}, { known: { facts: { doubt, print }, product }, photo } = await know(one.name, one.own ?? {}, signal);
          if (!product) return;
          const now = await knowPhoto(one.name, print, photo, opened, { ...(box ? { box } : {}), ...(near ? { near } : {}) }, { made: { left: product.left, top: product.top, pixels: product }, doubt: doubt === BY_GROUND ? BY_GROUND : '' });
          mended.set(cutId(print, one.own ?? {}), packCut(photo, { ...now, facts: { ...now.facts, isMended: true } }));
        });
        return { wrong, isMended: true };
      }));
    },
    async run(program, name, { lies, own }, signal): Promise<RunOne> {
      const cut = await know(name, own ?? {}, signal).catch((error: unknown) => { if (error instanceof CutBroke) return null; throw error; });
      if (!cut) return { made: null, why: whyNot('busy'), isProgram: false, isMac: true };
      const { known, photo } = cut, { box: _box, near: _near, even: _even, solid: _solid, ...rest } = own ?? {}, told: ToldProduct = { left: known.product?.left ?? 0, top: known.product?.top ?? 0, light: known.light, none: known.product ? null : whyNot('nothing'), lies, own: own ? rest : null };
      const all = new Map<string, () => ProgramBoxGiven>([[`photo/${name}`, () => given(photo)], [CUT, () => given(known.product!)], [TOLD, () => ({ bytes: new TextEncoder().encode(JSON.stringify(told)) })]]);
      try {
        const once = (box: ProgramBoxPort): ReturnType<typeof runProgramInBox> => runProgramInBox(box, { folder: { files: [...all.keys()], open: null }, program: wrapped(program), readFile: (file) => Promise.resolve(all.get(file)?.() ?? null) }, signal);
        const { results } = await inBox((box) => timed('making', async () => { for (let left = BOX_AGAIN; ; left -= 1) try { return await once(box); } catch (error) { if (left === 0 || !isOfMac(error)) throw error; } }));
        const made = results.find((one) => one.kind === 'picture' && one.name !== LAID), laid = results.find((one) => one.kind === 'picture' && one.name === LAID), placed: unknown = JSON.parse(new TextDecoder().decode(results.find((one) => one.kind === 'file' && one.name === PLACED)?.bytes) || '{}');
        if (made?.kind !== 'picture') return { made: null, why: 'It saved no picture.', isProgram: true };
        const picture: Pixels = { width: made.width, height: made.height, data: new Uint8ClampedArray(made.bytes) };
        if (isEmptied('', picture, [photo])) return { made: null, why: 'It saved an empty picture.', isProgram: true };
        const alone = laid?.kind === 'picture' ? { width: laid.width, height: laid.height, data: new Uint8ClampedArray(laid.bytes) } : null;
        const cover = laid?.kind === 'picture' && isRecord(placed) ? laidOver(picture, laid, Number(placed.left), Number(placed.top)) : null, place = isRecord(placed) && typeof placed.width === 'number' && typeof placed.height === 'number' ? { width: placed.width, height: placed.height } : null;
        const kept = await timed('saving', () => hands.keep(name, hands.hash(JSON.stringify([known.facts.print, program, own, lies, ...(known.facts.isMended ? ['mended'] : [])])), picture, alone && smaller(alone, ALONE)));
        const soft = !isRecord(placed) || !(Number(placed.by) > SOFT) ? '' : Number(placed.by) > MOST_LARGER ? VERY_SOFT_WORDS : SOFT_WORDS;
        const plain = hands.wish ? plainlyNot({ wish: hands.wish, files: [name], sizeOf: () => null, program, outcome: { results: [made], answer: { did: 'done', say: '', value: null }, printed: '' } }).flatMap(({ doubts }) => (doubts ?? []).map(({ why }) => why)) : [];
        // The new ground says nothing of the light on the product: that is what the photo's own ground leaves over.
        const facts = cover && measureSetPhoto(picture, cover, place), tint = isRecord(placed) && placed.lit === true ? known.left : known.facts.facts?.tint ?? null;
        return { made: { name, kept, facts: facts && { ...facts, tint } }, say: soft === VERY_SOFT_WORDS ? soft : [soft, ...plain].filter(Boolean).join('; ') };
      } catch (error) {
        if (!(error instanceof ProgramBoxError) || error.code === 'cancelled') throw error;
        if (isOfMac(error)) return { made: null, why: 'this Mac was too busy for it', isProgram: false, isMac: true };
        const isPhotos = isEnlargedTooMuch(error.detail) || error.detail.includes(whyNot('nothing'));
        return { made: null, why: isPhotos && isEnlargedTooMuch(error.detail) ? `${whyNot('small')} (${error.detail.replace(/^.*SMALL: /u, '')})` : `${error.line ? `in line ${Math.max(1, error.line - LINES_BEFORE).toString()}: ` : ''}${error.detail || error.code}`, isProgram: !isPhotos };
      }
    },
    record: hands.record,
    ...(hands.atOnce ? { atOnce: hands.atOnce } : {}),
  };
}
