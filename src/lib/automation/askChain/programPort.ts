/** From a job in steps to the program box and back: the same box, limits and checks as for a program over a folder. */
import { ProgramBoxError, type ProgramBoxGiven } from '@/lib/automation/generalImage/capability/programBox';
import { runProgramInBox, type ProgramBoxPort } from '@/lib/automation/generalImage/capability/programBoxRun';
import { isRecord } from '@/lib/guards';

import { standingSays, standsAt } from './contact';
import { stepsTo } from './maskReport';
import { cut, cutCover } from './picture';
import { PRELUDE } from './programKit';
import type { ChainPorts, Pixels, ProgramLayer, ProgramThing, Size } from './types';
import { cutOff } from './wholeness';

/** In a block of its own, a program may give its things the names it likes. */
const LINES = PRELUDE.split('\n').length - 1, SOLID = 250, REACH = 3;

/** A thing without its ground: where its edge is mixed with the old ground, it takes the color of the thing next to it. */
export function lifted({ box, cover, from }: ProgramThing): Pixels {
  const all = from(), part = cut(all, box), mask = cutCover(cover, all.width, box), { height, width } = part, data = part.data.slice();
  for (let p = 0; p < mask.length; p += 1) {
    const a = mask[p]!;
    // A mask is a little generous: what is hardly the thing is the ground.
    data[p * 4 + 3] = Math.round(part.data[p * 4 + 3]! * Math.min(1, Math.max(0, (a - 50) / 180)));
    if (!a || a >= SOLID) continue;
    const x = p % width, y = (p - x) / width, sum = [0, 0, 0];
    let all = 0;
    for (let j = Math.max(0, y - REACH); j <= Math.min(height - 1, y + REACH); j += 1) for (let i = Math.max(0, x - REACH); i <= Math.min(width - 1, x + REACH); i += 1) { const q = j * width + i; if (mask[q]! < SOLID) continue; const by = 1 / (1 + (i - x) ** 2 + (j - y) ** 2); all += by; for (let c = 0; c < 3; c += 1) sum[c]! += part.data[q * 4 + c]! * by; }
    if (all) for (let c = 0; c < 3; c += 1) data[p * 4 + c] = sum[c]! / all;
  }
  return { width, height, data };
}

/** How far a mask may be off the edge of its thing, and how far around one looks for the colors that meet there. */
const BAND = 4, AROUND = 8, LEAST_APART = 40;
/** The thing in its own color, and how much of each pixel is the thing: at its edge, that is told by the two colors that meet there and not by the mask. */
export function unmixed({ box, cover, from }: ProgramThing): Pixels {
  const all = from(), part = cut(all, box), mask = cutCover(cover, all.width, box), { height, width } = part, data = part.data.slice();
  const inside = stepsTo((p) => mask[p]! < 128, width, height, BAND + 1), outside = stepsTo((p) => mask[p]! >= 128, width, height, BAND + 1);
  for (let p = 0; p < mask.length; p += 1) {
    const isIn = mask[p]! >= 128, far = isIn ? inside[p]! : outside[p]!;
    data[p * 4 + 3] = isIn ? 255 : 0;
    if (far > BAND) continue;
    const x = p % width, y = (p - x) / width, own = [0, 0, 0, 0], ground = [0, 0, 0, 0];
    for (let j = Math.max(0, y - AROUND); j <= Math.min(height - 1, y + AROUND); j += 1) for (let i = Math.max(0, x - AROUND); i <= Math.min(width - 1, x + AROUND); i += 1) {
      const q = j * width + i, into = mask[q]! >= 128 ? (inside[q]! > BAND - 1 ? own : null) : outside[q]! > BAND - 1 ? ground : null;
      if (!into) continue;
      const by = 1 / (1 + (i - x) ** 2 + (j - y) ** 2);
      for (let c = 0; c < 3; c += 1) into[c]! += part.data[q * 4 + c]! * by;
      into[3]! += by;
    }
    if (!own[3] || !ground[3]) continue;
    const thing = own.map((sum) => sum / own[3]!), other = ground.map((sum) => sum / ground[3]!), apart = [0, 1, 2].map((c) => thing[c]! - other[c]!), size = apart.reduce((sum, one) => sum + one * one, 0);
    if (size < LEAST_APART ** 2) continue;
    const share = Math.min(1, Math.max(0, apart.reduce((sum, one, c) => sum + one * (part.data[p * 4 + c]! - other[c]!), 0) / size));
    data[p * 4 + 3] = Math.round(share * 255);
    if (share < 0.98) for (let c = 0; c < 3; c += 1) data[p * 4 + c] = thing[c]!;
  }
  return { width, height, data };
}

/** Of the things laid over a photo those that may hang before its wall. */
function standing([ground, ...rest]: readonly ProgramLayer[], { height, width }: Size): string[] {
  if (!ground || ground.pixels.width !== width || ground.pixels.height !== height || ground.left || ground.top) return [];
  return rest.flatMap((one) => { const at = /shadow|label|text|price|name|title/iu.test(one.name) || one.pixels.height >= height ? null : standsAt(ground.pixels, one); return at ? [standingSays(one.name, at, height)] : []; }).slice(0, 4);
}

export const programPort = (port: ProgramBoxPort): NonNullable<ChainPorts['program']> => async ({ pictures, program, texts, things }, signal) => {
  const bytes = (words: string): ProgramBoxGiven => ({ bytes: new TextEncoder().encode(words) }), raw = ({ data, height, width }: Pixels): ProgramBoxGiven => ({ width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });
  const files = new Map<string, () => ProgramBoxGiven>([
    ...[...pictures].map(([name, pixels]) => [`${name}.png`, () => raw(pixels())] as const), ...things.flatMap((one) => [[`${one.name}.cut.png`, () => raw(lifted(one))], [`${one.name}.own.png`, () => raw(unmixed(one))]] as const), ...[...texts].map(([name, words]) => [name, () => bytes(words)] as const),
    ['things.json', () => bytes(JSON.stringify(Object.fromEntries(things.map(({ box, cover, from, name }) => [name, { left: box.left, top: box.top, cut: cutOff(cover, from()) }]))))],
  ]);
  const read = new Set<string>(), given = (name: string): ProgramBoxGiven | null => { read.add(name.replace(/(?:\.cut|\.own)?\.png$/u, '')); return files.get(name)?.() ?? null; };
  try {
    const { printed, results } = await runProgramInBox(port, { folder: { files: [...files.keys()], open: null }, program: `${PRELUDE}{${program}\n}`, readFile: (name) => Promise.resolve(given(name)) }, signal);
    const list = results.find(({ kind, ...one }) => kind === 'file' && 'name' in one && one.name === 'layers.json'), said: unknown = list ? JSON.parse(new TextDecoder().decode(list.bytes)) : null;
    if (!isRecord(said) || !Array.isArray(said.layers)) return { made: null, isLook: printed !== '', read: [...read], say: printed ? `The program looked and made nothing yet. It printed:\n${printed.slice(0, 3000)}` : 'It made no picture: it did not come to done().' };
    const layers = (said.layers as { name: string; left: number; top: number }[]).map(({ left, name, top }, n): ProgramLayer => {
      const made = results.find((one) => one.kind === 'picture' && one.name === `layer-${n.toString()}.png`);
      if (made?.kind !== 'picture' || made.bytes.length !== made.width * made.height * 4) throw new ProgramBoxError('reply', 'layer');
      return { name: name.slice(0, 80), left, top, pixels: { width: made.width, height: made.height, data: new Uint8ClampedArray(made.bytes.buffer as ArrayBuffer, made.bytes.byteOffset, made.bytes.byteLength) } };
    });
    const size = { width: Number(said.width), height: Number(said.height) };
    return { made: { ...size, layers }, say: [printed.slice(0, 1500), ...standing(layers, size)].filter(Boolean).join('\n'), isLook: false, read: [...read] };
  } catch (error) {
    if (!(error instanceof ProgramBoxError) || error.code === 'cancelled') throw error;
    const why = { time: 'It took too long and was stopped.', memory: 'It took too much memory and was stopped.', input: 'A picture is too large for it.' }[error.code as string] ?? (error.detail.replace(/^Error: /u, '') || 'It broke.');
    const hint = /before initialization/u.test(why) ? '. Give your own things other names than the functions have.' : '';
    return { made: null, isLook: false, read: [...read], say: `It stopped${error.line && error.line > LINES ? ` in line ${(error.line - LINES).toString()}` : ''}: ${why}${hint}${error.printed ? ` It had printed:\n${error.printed.slice(0, 1500)}` : ''}` };
  }
};
