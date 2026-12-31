/**
 * What stays of a desk for the next wish about the same photo: the line that stands with its thing, what was found, and the masks. In memory
 * alone, and only for the photo as that wish left it: with any other the next wish begins at an empty desk, as if nothing had been there.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { KeptShelf, type KeptPicture } from '@/lib/automation/programBox/keptShelf';

import type { DeskLeft } from './desk';
import { sheetOf, stillStands, toldThings, withColors } from './found';

/** One wish that is done: in the owner's words, and the program that made it. */
export interface Done { readonly words: string; readonly program: string }
export interface Stay { /** The photo that desk began with. */ readonly before: Pixels; /** The picture that went out. */ readonly stands: Pixels; readonly left: DeskLeft; readonly done: readonly Done[]; readonly bytes: number }

/** The photo without the last wish. */
export const BEFORE = 'before';
/** So many masks beside the found ones, the newest; each is a whole picture in memory. */
const MOST_MASKS = 3, MOST_DONE = 4, MOST_WORDS = 400, MOST_PROGRAM = 600;
/** Reading a photo that lies in layers may round once. */
const ROUNDED = 1;
const isFoundName = (name: string): boolean => /^found\d+$/u.test(name);
const sameSize = (one: Pixels, other: Pixels): boolean => one.width === other.width && one.height === other.height;

/** Whether this is the picture that went out, and nothing was done to it since. */
export function isAsLeft({ stands }: Pick<Stay, 'stands'>, now: Pixels): boolean {
  if (!sameSize(stands, now)) return false;
  const a = stands.data, b = now.data;
  for (let at = 0; at < a.length; at += 4) {
    if (!a[at + 3] && !b[at + 3]) continue;
    for (let c = at; c < at + 4; c += 1) if (Math.abs(a[c]! - b[c]!) > ROUNDED) return false;
  }
  return true;
}

const bytesOf = (stay: Omit<Stay, 'bytes'>): number => [stay.before, stay.stands, ...[...stay.left.pictures].filter(([name]) => name !== 'result').map(([, one]) => one.pixels)].reduce((sum, { data }) => sum + data.byteLength, stay.left.lines.bytes + (stay.left.found?.raw.reduce((sum, { cover }) => sum + cover.byteLength, 0) ?? 0));

/** Taken off a desk that has done its wish. What was only tried on the way does not stay: it lacks what this wish has made. */
export function stayOf({ before, done, left, stands }: Omit<Stay, 'bytes'>): Stay {
  const result = left.pictures.get('result'), masks = [...left.pictures].filter(([name, { facts, held }]) => facts.isMask && !(isFoundName(name) && held)).slice(-MOST_MASKS), line = result?.facts.line;
  const pictures = new Map<string, KeptPicture>([...masks, ...(result ? [['result', { ...result, pixels: stands }] as const] : [])]);
  const stay = { before, stands, done: done.slice(-MOST_DONE), left: { pictures, values: new Map(left.values), lines: left.lines.only(line === undefined ? [] : [line]), found: left.found } };
  return { ...stay, bytes: bytesOf(stay) };
}

/**
 * The desk as the next wish finds it. `now`: the photo as it is read now, the same picture as the one that went out. Numbers and masks stay
 * where the photo still has their edges; when one thing has gone, moved or grown, all are found anew by whoever asks for them.
 */
export function deskFor({ before, left }: Pick<Stay, 'before' | 'left'>, now: Pixels, name: string): DeskLeft {
  const isSize = sameSize(before, now), raw = left.found?.raw ?? [], isFound = isSize && raw.length > 0 && raw.every(({ cover }) => stillStands(cover, before, now)), result = left.pictures.get('result'), line = result?.facts.line, lines = left.lines.onNewPhoto(now), pictures = new Map<string, KeptPicture>();
  for (const [own, one] of left.pictures) if (own !== 'result' && isSize && sameSize(one.pixels, now) && stillStands(maskIn(one.pixels), before, now)) { const { was: _, ...facts } = one.facts; pictures.set(own, { pixels: one.pixels, facts, isSeen: true }); }
  const things = isFound ? withColors(raw, now) : [], shelf = new KeptShelf(lines, { pictures, values: left.values });
  for (const [n, { cover }] of things.entries()) if (!shelf.pictures.has(`found${(n + 1).toString()}`)) shelf.layMask(`found${(n + 1).toString()}`, cover, now, name);
  shelf.lay(BEFORE, before, { facts: { left: 0, top: 0 }, isSeen: true });
  shelf.lay('result', now, { facts: { left: 0, top: 0, ...(line !== undefined && left.lines.has(line) ? { line: lines.nameFor(line) } : {}) }, isSeen: true });
  return { pictures: shelf.pictures, values: shelf.values, lines, found: isFound ? { shown: { pixels: sheetOf(now, things), shows: `What is found in ${name} already, each with its number, all else veiled` }, words: toldThings(things), raw: things, things: things.map(({ box }, n) => ({ name: `found[${(n + 1).toString()}]`, box })) } : null };
}
const maskIn = ({ data, height, width }: Pixels): Uint8Array => { const out = new Uint8Array(width * height); for (let p = 0; p < out.length; p += 1) out[p] = data[p * 4]!; return out; };

const short = (words: string, most: number): string => { const line = words.replace(/\s+/gu, ' ').trim(); return line.length > most ? `${line.slice(0, most)} …` : line; };
/** For whoever goes on, before the owner's new words: what was asked, how it was made, and what stands. */
export function stoodWords({ done, left }: Pick<Stay, 'done' | 'left'>, desk: DeskLeft | null = null): string {
  const last = done.at(-1);
  if (!last) return '';
  const { program, words } = last, others = done.slice(0, -1), { found, pictures } = desk ?? left, hasLine = pictures.get('result')?.facts.line !== undefined, own = program.trim(), number = found?.things.length ?? 0, masks = [...pictures].flatMap(([name, { facts }]) => (facts.isMask && !isFoundName(name) ? [name] : []));
  return [
    `${others.length ? `Before this the owner asked for, one after the other: ${others.map((one) => `“${short(one.words, MOST_WORDS)}”`).join(', ')}, and then` : 'Before this the owner asked for'}: “${short(words, MOST_WORDS)}” That is done, and the photo you see has it.${own && own.length <= MOST_PROGRAM ? ` It was made with: \`${own.replace(/\s*\n\s*/gu, ' ')}\`${!number && own.includes('found[') ? ', and its numbers were those of the photo before that' : ''}` : ''}`,
    hasLine ? `Its line stands as \`kept('result')\` and still knows its thing and outline: write ONLY the new step, \`return kept('result').light(-0.2);\` for the same thing${number ? `, \`return kept('result').find(${number.toString()}).…\` for another number` : ''}.` : "`kept('result')` is the photo as it stands.",
    `${number ? 'The numbers are the ones of then. ' : ''}${masks.length ? `Masks that are kept: ${masks.join(', ')}. ` : ''}\`kept('${BEFORE}')\` is the photo without that wish, only for doing that wish in another way.`,
  ].join('\n');
}
