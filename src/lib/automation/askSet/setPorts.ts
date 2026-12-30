/** What `runSet` needs of a photo, done with a few hands of whoever runs it: the Mac app and the runner on the command line do the same with the same photo. */
import { cut, sized } from '@/lib/automation/askChain/picture';
import { ProgramBoxError, type ProgramBoxGiven } from '@/lib/automation/programBox/programBox';
import { runProgramInBox, type ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';
import { isRecord } from '@/lib/guards';

import { CUT, isEnlargedTooMuch, LAID, LINES_BEFORE, PLACED, SOFT, TOLD, wrapped, type ToldProduct } from './kit';
import { measureSetPhoto } from './measure';
import { knowPhoto, roomAround, widerBox, type KnownPhoto } from './photoFacts';
import type { Box, Own, PhotoFacts, Pixels, RunOne, SetPorts } from './types';
import { SOFT_WORDS, whyNot } from './words';

export type SetStep = 'reading' | 'cutting' | 'asking' | 'making' | 'saving';
export interface SetHands {
  readonly box: ProgramBoxPort;
  /** Tells the bytes of this photo apart from those of any other. */
  readonly print: (name: string) => Promise<string>;
  readonly load: (name: string) => Promise<Pixels>;
  /** The cut-out model's soft mask, as large as the picture. `key`: the same for the same picture. */
  readonly cover: (picture: Pixels, key: string, signal: AbortSignal) => Promise<Uint8Array>;
  /** Of a few words, short enough for the name of a file. */
  readonly hash: (words: string) => string;
  /** Keeps a result, and small the product alone as it went into it. Gives the name it is kept under. */
  readonly keep: (name: string, hash: string, picture: Pixels, alone: Pixels | null) => Promise<string>;
  readonly kept: (kept: string, isAlone: boolean) => Promise<Pixels>;
  readonly ask: SetPorts['ask'];
  readonly record: SetPorts['record'];
  readonly unread?: (name: string, error: unknown) => void;
  /** Where the time goes. */
  readonly timed: <T>(step: SetStep, work: () => Promise<T>) => Promise<T>;
}

const ALONE = 640;
/** How often a box that cuts into the product may grow. */
const WIDER = 2;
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

/** The model's own small mask as large as the picture. */
export function coverAt({ alpha, height, width }: { readonly width: number; readonly height: number; readonly alpha: Uint8Array }, size: { readonly width: number; readonly height: number }): Uint8Array {
  const gray = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p += 1) { gray.fill(alpha[p]!, p * 4, p * 4 + 3); gray[p * 4 + 3] = 255; }
  const large = sized({ width, height, data: gray }, { width: size.width, height: size.height }), cover = new Uint8Array(size.width * size.height);
  for (let p = 0; p < cover.length; p += 1) cover[p] = large.data[p * 4]!;
  return cover;
}

export function setPorts(hands: SetHands): SetPorts {
  const { timed } = hands;
  /** Only the last photo is kept: a set of hundreds does not fit into the memory. */
  let last: { key: string; photo: Pixels; known: KnownPhoto } | null = null;
  const know = async (name: string, how: Pick<Own, 'box' | 'near' | 'even' | 'solid'>, signal: AbortSignal): Promise<{ photo: Pixels; known: KnownPhoto }> => {
    const { box: looked, near } = how, print = await hands.print(name), at = (box: Box | undefined): string => `${print}${box ? `-${[box.left, box.top, box.right, box.bottom].join('-')}${near ? '-near' : ''}` : ''}`, id = `${at(looked)}${how.even ? ' even' : ''}${how.solid ? ' solid' : ''}`;
    if (last?.key === id) return last;
    const photo = await timed('reading', () => hands.load(name));
    return timed('cutting', async () => {
      let raw: Uint8Array, box: Box | undefined = looked;
      if (!looked) raw = await hands.cover(photo, print, signal);
      else for (let left = near ? 0 : WIDER, now: Box = looked; ; left -= 1) {
        // Looked for in that part alone, with some ground around it for the model.
        const part = roomAround(now, photo, near), wide = part.right - part.left, found = await hands.cover(cut(photo, part), at(now), signal), wider: Box | null = left > 0 ? widerBox(now, photo, part, found) : null;
        if (wider) { now = wider; continue; }
        box = now;
        raw = new Uint8Array(photo.width * photo.height);
        for (let y = 0; y < part.bottom - part.top; y += 1) raw.set(found.subarray(y * wide, (y + 1) * wide), (part.top + y) * photo.width + part.left);
        break;
      }
      last = { key: id, photo, known: knowPhoto(name, print, photo, raw, { ...how, ...(box ? { box } : {}) }) };
      return last;
    });
  };
  return {
    know: async (name, how, signal): Promise<PhotoFacts> => {
      try { return (await know(name, how, signal)).known.facts; } catch (error) {
        signal.throwIfAborted();
        hands.unread?.(name, error);
        return { name, print: '', width: 0, height: 0, facts: null, product: null, not: 'unread', sides: [] };
      }
    },
    small: async (from, edge) => smaller('name' in from ? await hands.load(from.name) : await hands.kept('kept' in from ? from.kept : from.aloneIn, 'aloneIn' in from), edge),
    ask: (ask, signal) => timed('asking', () => hands.ask(ask, signal)),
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
        const kept = await timed('saving', () => hands.keep(name, hands.hash(JSON.stringify([known.facts.print, program, own, lies])), picture, alone && smaller(alone, ALONE)));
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
