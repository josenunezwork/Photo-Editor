/** `keep` and `kept`: pictures, things that were cut out, and values that stay for the next program. A mistake after a `keep` does not take it back. */
import { CAREFUL } from '@/lib/automation/programBox/seenWords';
import { KEPT, outName, type KeptFacts, type KeptSaid } from '@/lib/automation/programBox/keptNames';

import { quoted, type KitFolder } from './folder';
import { known, stepOf } from './photoTools';
import { checkedPicture, type Picture } from './pictures';
import { standingSignsOf } from './standing';
import { laidOn } from './whole';

const NAME = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,59}$/u, MOST_VALUE = 400_000;
const plainName = (name: unknown): string => {
  const plain = typeof name === 'string' ? name.trim().replace(/\.(?:png|jpe?g|webp|tiff?|json)$/iu, '') : '';
  if (!NAME.test(plain)) throw new Error('keep(name, what) and kept(name) take a short name of letters and numbers first, like "jar".');
  return plain;
};
const isPicture = (value: unknown): value is Picture => typeof value === 'object' && value !== null && 'data' in value && 'width' in value && 'height' in value;
/** A mask has one number for each pixel. It goes out as a gray picture, so that it can be looked at. */
const isMask = ({ data, height, width }: Picture): boolean => data.length === width * height;
const grayOf = ({ data, height, left, top, width }: Picture): Picture => { const out = new Uint8ClampedArray(width * height * 4); for (let at = 0; at < data.length; at += 1) { out[at * 4] = data[at]!; out[at * 4 + 1] = data[at]!; out[at * 4 + 2] = data[at]!; out[at * 4 + 3] = 255; } return { width, height, left, top, data: out }; };
const maskOf = ({ data, height, left, top, width }: Picture): Picture => { const out = new Uint8ClampedArray(width * height); for (let at = 0; at < out.length; at += 1) out[at] = data[at * 4]!; return { width, height, left, top, data: out }; };

export function keepFor(folder: KitFolder): { readonly keep: (name: string, value: unknown) => void; readonly kept: (name: string) => Promise<unknown> } {
  const now = new Map<string, unknown>();
  let count = 0;
  const say = (name: string, said: KeptSaid): void => { const text = JSON.stringify(said); if (text.length > MOST_VALUE) throw new Error(`“${name}” is too long to be kept as a value. Pictures and masks are kept as pictures.`); folder.results.push({ kind: 'file', name: outName(name, count, 'json'), bytes: new TextEncoder().encode(text) }); };
  return {
    keep: (named, value) => {
      const name = plainName(named);
      count += 1;
      if (value === null || value === undefined) { now.set(name, null); say(name, { is: 'gone' }); return; }
      if (!isPicture(value)) {
        const text = JSON.stringify(value, (_key, own: unknown) => { if (isPicture(own)) throw new Error(`Keep each picture under a name of its own: “${name}” holds several things.`); return ArrayBuffer.isView(own) && !(own instanceof DataView) ? Array.from(own as unknown as ArrayLike<number>) : own; }) as string | undefined;
        if (text === undefined) throw new Error(`“${name}” is nothing that can be kept: a picture, a number, a text, a list or an object of these.`);
        now.set(name, JSON.parse(text)); say(name, { is: 'value', value: JSON.parse(text) as unknown });
        return;
      }
      if (isMask(value)) {
        const { data, height, left = 0, top = 0, width } = value, gray = grayOf({ width, height, left, top, data });
        now.set(name, { width, height, left, top, data: data.slice() }); say(name, { is: 'picture', facts: { left, top, isMask: true } });
        folder.results.push({ kind: 'picture', name: outName(name, count, 'png'), width, height, quality: null, bytes: new Uint8Array(gray.data) });
        return;
      }
      const { data, height, width } = checkedPicture(value), { cutOff, foot, name: called } = value as Partial<KeptFacts>, step = stepOf(value), own = { ...value, data: data.slice() };
      now.set(name, step === null ? own : known(own, { step }));
      say(name, { is: 'picture', facts: { left: Math.round(value.left || 0), top: Math.round(value.top || 0), ...(typeof foot === 'number' ? { foot } : {}), ...(Array.isArray(cutOff) ? { cutOff } : {}), ...(typeof called === 'string' ? { name: called } : {}), ...(step === null ? {} : { step }) } });
      folder.results.push({ kind: 'picture', name: outName(name, count, 'png'), width, height, quality: null, ...laidOn(value), bytes: new Uint8Array(data) });
      for (const sign of standingSignsOf(value)) folder.print(`${CAREFUL}in ${name} ${sign}`);
    },
    kept: async (named) => {
      const name = plainName(named);
      if (now.has(name)) { const own = now.get(name); if (isPicture(own) && isMask(own)) return { ...own, data: own.data.slice() }; if (isPicture(own)) { const copy = { ...own, data: own.data.slice() }, step = stepOf(own); return step === null ? copy : known(copy, { step }); } if (own !== null) return own; }
      const all = folder.names.filter((one) => one.startsWith(KEPT) && one.endsWith('.json') && !one.startsWith(`${KEPT}~`)).map((one) => one.slice(KEPT.length, -5)), found = now.has(name) ? undefined : all.find((one) => one === name) ?? all.find((one) => one.toLowerCase() === name.toLowerCase());
      if (found === undefined) throw new Error(`Nothing is kept as “${name}”. Kept are: ${quoted(all)}.`);
      const facts = await folder.read(`${KEPT}${found}.json`);
      if (!(facts instanceof Uint8Array)) throw new Error(`“${name}” cannot be read.`);
      const said = JSON.parse(new TextDecoder().decode(facts)) as KeptSaid;
      if (said.is === 'value') return said.value;
      const file = `${KEPT}${found}.png`, picture = await folder.read(file);
      if (!picture || picture instanceof Uint8Array || said.is !== 'picture') throw new Error(`“${name}” cannot be read.`);
      const { isMask: isOne, step, ...where } = said.facts;
      if (isOne) return maskOf({ ...picture, left: where.left, top: where.top });
      return known({ ...picture, ...where }, step === undefined ? { file } : { step });
    },
  };
}
