/** What `runSet` needs of a photo, done with a few hands of whoever runs it: the Mac app and the runner on the command line do the same with the same photo. */
import { sized } from '@/lib/automation/askChain/picture';
import { ProgramBoxError, type ProgramBoxGiven } from '@/lib/automation/programBox/programBox';
import { runProgramInBox, type ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';
import { isRecord } from '@/lib/guards';

import { CUT, isEnlargedTooMuch, LAID, LINES_BEFORE, PLACED, SOFT, TOLD, wrapped, type ToldProduct } from './kit';
import { measureSetPhoto } from './measure';
import type { CutEye } from '@/lib/automation/cutTool/cutEye';
import { bringsItsCut, knowPhoto, type KnownPhoto } from './photoFacts';
import { lookAtCuts, viewOf, type CutView } from './lookAtCut';
import { packCut, unpackCut, type KeptCut } from './keptCuts';
import { cutProduct, type CutHands } from './productCut';
import type { Own, PhotoFacts, Pixels, RunOne, SetPorts } from './types';
import { BY_GROUND, SOFT_WORDS, whyNot } from './words';

export type SetStep = 'reading' | 'cutting' | 'asking' | 'making' | 'saving';
export interface SetHands extends CutHands {
  readonly box: ProgramBoxPort;
  /** Tells the bytes of this photo apart from those of any other. */
  readonly print: (name: string) => Promise<string>;
  readonly load: (name: string) => Promise<Pixels>;
  /** Of a few words, short enough for the name of a file. */
  readonly hash: (words: string) => string;
  /** Keeps a result, and small the product alone as it went into it. Gives the name it is kept under. */
  readonly keep: (name: string, hash: string, picture: Pixels, alone: Pixels | null) => Promise<string>;
  readonly kept: (kept: string, isAlone: boolean) => Promise<Pixels>;
  readonly ask: SetPorts['ask'];
  readonly record: SetPorts['record'];
  readonly unread?: (name: string, error: unknown) => void;
  /** Cuts made before in this window: after a stop none is made twice. */
  readonly cuts?: Map<string, KeptCut>;
  /** Where the time goes. */
  readonly timed: <T>(step: SetStep, work: () => Promise<T>) => Promise<T>;
}

const ALONE = 640, AGAIN = 'This is a second look: go over every part of it.', stillThere = (fault: string): string => ` An earlier cut had this fault: “${fault}” Answer "no" where it is still there, whatever the thing is called.`;
/** Small copies that wait for their look: a set is looked at a dozen or two behind the cutting. */
const VIEWS = 36;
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
const cutId = (print: string, { box, even, near, solid }: Own): string => `${print}${box ? `-${[box.left, box.top, box.right, box.bottom].join('-')}${near ? '-near' : ''}` : ''}${even ? ' even' : ''}${solid ? ' solid' : ''}`;

export function setPorts(hands: SetHands): SetPorts {
  const { timed } = hands;
  /** Only the last photo is kept: a set of hundreds does not fit into the memory. */
  const cuts = hands.cuts ?? new Map<string, KeptCut>();
  /** Two photos may be cut out at once, but there is one finder. */
  let turn: Promise<unknown> = Promise.resolve();
  const cover: SetHands['cover'] = (...all) => { const mine = turn.then(() => hands.cover(...all)); turn = mine.catch(() => undefined); return mine; };
  let last: { key: string; photo: Pixels; known: KnownPhoto } | null = null;
  const know = async (name: string, how: Pick<Own, 'box' | 'near' | 'even' | 'solid'>, signal: AbortSignal): Promise<{ photo: Pixels; known: KnownPhoto }> => {
    const { box: looked } = how, print = await hands.print(name), id = cutId(print, how);
    if (last?.key === id) return last;
    const photo = await timed('reading', () => hands.load(name));
    return timed('cutting', async () => {
      const before = cuts.get(id), cut = before ? unpackCut(photo, before) : await cutProduct(photo, print, looked, { ...hands, cover }, signal);
      if (!before) cuts.set(id, packCut(photo, cut));
      const known = await knowPhoto(name, print, photo, cut.cover, cut.isMended ? { ...(looked ? { box: looked } : {}), ...(how.near ? { near: true as const } : {}) } : how, cut);
      last = { key: id, photo, known: cut.isRefused && known.facts.not === null && !how.even ? { ...known, facts: { ...known.facts, not: 'unsure' } } : cut.isMended ? { ...known, facts: { ...known.facts, isMended: true } } : known };
      return last;
    });
  };
  const views = new Map<string, CutView | null>(), keepView = (id: string, { known: { cover: covered, facts: { facts }, product }, photo }: { photo: Pixels; known: KnownPhoto }): void => {
    views.set(id, product && !bringsItsCut(photo) ? viewOf(photo, covered, facts?.isEven ? facts.ground : null) : null);
    for (const [first] of views) if (views.size > VIEWS) views.delete(first); else break;
  };
  return {
    know: async (name, how, signal): Promise<PhotoFacts> => {
      try { const now = await know(name, how, signal); keepView(cutId(now.known.facts.print, how), now); return now.known.facts; } catch (error) {
        signal.throwIfAborted();
        hands.unread?.(name, error);
        return { name, print: '', width: 0, height: 0, facts: null, product: null, not: 'unread', sides: [] };
      }
    },
    small: async (from, edge) => smaller('name' in from ? await hands.load(from.name) : await hands.kept('kept' in from ? from.kept : from.aloneIn, 'aloneIn' in from), edge),
    ask: (ask, signal) => timed('asking', () => hands.ask(ask, signal)),
    async look(all, signal, isAgain = false) {
      // The very same question would be answered from what is kept.
      const eye: CutEye = ({ page, pictures, words }, stop) => timed('asking', () => hands.ask({ for: 'cut', page, words: isAgain ? `${words}\n${AGAIN}${all[0]?.fault ? stillThere(all[0].fault) : ''}` : words, pictures }, stop)), again = (one: (typeof all)[number]): ReturnType<typeof know> => know(one.name, one.own ?? {}, signal);
      const seen = await Promise.all(all.map(async (one) => {
        const id = cutId(await hands.print(one.name), one.own ?? {});
        if (!views.has(id)) keepView(id, await again(one));
        const view = views.get(id) ?? null;
        // It stays for a second look at the same cut.
        if (isAgain) views.delete(id);
        return { id, one, view };
      })), some = seen.flatMap(({ one, view }) => (view ? [{ one, view }] : []));
      const looks = await lookAtCuts(some.map(({ one, view }) => ({ view, thing: one.thing, inFull: async () => { const { known, photo } = await again(one); return { photo, cover: known.cover }; } })), eye, signal, isAgain), found = new Map(some.map(({ one }, n) => [one, looks[n]!]));
      const out: { wrong: string | null; isMended: boolean }[] = [];
      for (const { id, one } of seen) {
        const { opened = null, wrong = null } = found.get(one) ?? {};
        if (opened) {
          const { known: { facts, product }, photo } = await again(one);
          // From here on the set works with the mended one.
          if (product) cuts.set(id, packCut(photo, { cover: opened, made: { left: product.left, top: product.top, pixels: product }, doubt: facts.doubt === BY_GROUND ? BY_GROUND : '', isRefused: false, isMended: true }));
          if (last?.key === id) last = null;
          views.delete(id);
        }
        out.push({ wrong, isMended: opened !== null });
      }
      return out;
    },
    async run(program, name, { lies, own }, signal): Promise<RunOne> {
      const { known, photo } = await know(name, own ?? {}, signal), { box: _box, near: _near, even: _even, solid: _solid, ...rest } = own ?? {}, told: ToldProduct = { left: known.product?.left ?? 0, top: known.product?.top ?? 0, light: known.light, none: known.product ? null : whyNot('nothing'), lies, own: own ? rest : null };
      const all = new Map<string, () => ProgramBoxGiven>([[`photo/${name}`, () => given(photo)], [CUT, () => given(known.product!)], [TOLD, () => ({ bytes: new TextEncoder().encode(JSON.stringify(told)) })]]);
      try {
        const once = (): ReturnType<typeof runProgramInBox> => runProgramInBox(hands.box, { folder: { files: [...all.keys()], open: null }, program: wrapped(program), readFile: (file) => Promise.resolve(all.get(file)?.() ?? null) }, signal);
        const { results } = await timed('making', async () => { for (let left = BOX_AGAIN; ; left -= 1) try { return await once(); } catch (error) { if (left === 0 || !isOfMac(error)) throw error; } });
        const made = results.find((one) => one.kind === 'picture' && one.name !== LAID), laid = results.find((one) => one.kind === 'picture' && one.name === LAID), placed: unknown = JSON.parse(new TextDecoder().decode(results.find((one) => one.kind === 'file' && one.name === PLACED)?.bytes) || '{}');
        if (made?.kind !== 'picture') return { made: null, why: 'It saved no picture.', isProgram: true };
        const picture: Pixels = { width: made.width, height: made.height, data: new Uint8ClampedArray(made.bytes) }, alone = laid?.kind === 'picture' ? { width: laid.width, height: laid.height, data: new Uint8ClampedArray(laid.bytes) } : null;
        const cover = laid?.kind === 'picture' && isRecord(placed) ? laidOver(picture, laid, Number(placed.left), Number(placed.top)) : null, place = isRecord(placed) && typeof placed.width === 'number' && typeof placed.height === 'number' ? { width: placed.width, height: placed.height } : null;
        const kept = await timed('saving', () => hands.keep(name, hands.hash(JSON.stringify([known.facts.print, program, own, lies, ...(known.facts.isMended ? ['mended'] : [])])), picture, alone && smaller(alone, ALONE)));
        // The new ground says nothing of the light on the product: that is what the photo's own ground leaves over.
        const facts = cover && measureSetPhoto(picture, cover, place), tint = isRecord(placed) && placed.lit === true ? known.left : known.facts.facts?.tint ?? null;
        return { made: { name, kept, facts: facts && { ...facts, tint } }, say: isRecord(placed) && Number(placed.by) > SOFT ? SOFT_WORDS : '' };
      } catch (error) {
        if (!(error instanceof ProgramBoxError) || error.code === 'cancelled') throw error;
        if (isOfMac(error)) return { made: null, why: 'this Mac was too busy for it', isProgram: false, isMac: true };
        const isPhotos = isEnlargedTooMuch(error.detail) || error.detail.includes(whyNot('nothing'));
        return { made: null, why: isPhotos && isEnlargedTooMuch(error.detail) ? `${whyNot('small')} (${error.detail.replace(/^.*SMALL: /u, '')})` : `${error.line ? `in line ${Math.max(1, error.line - LINES_BEFORE).toString()}: ` : ''}${error.detail || error.code}`, isProgram: !isPhotos };
      }
    },
    record: hands.record,
  };
}
