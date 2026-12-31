/**
 * The look at a photo in which only light and color changed. Nothing was cut, laid or filled, so there is no edge to follow and
 * no foot to check: one short question about the light, with what our own code measured beside it.
 */
import { view } from '@/lib/automation/askChain/shown';
import type { ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import { quoted } from '@/lib/automation/programBox/seenWords';
import { isRecord } from '@/lib/guards';

import type { Doubt, Finished, Looked } from './look';

export const LIGHT_PAGE = `A program changed only the light and the color of a photo for a person who runs a small shop. Nothing in it was cut, moved or painted: do not look for that. Picture 1 is the photo as it was, picture 2 as it is now. The numbers come from a program and are right.

"asked": went light and color the way they asked, and about as far? “A little” or “a bit” is a small step, seen beside the old one and no more; without such a word the step is plain to see. A tint that was to go is gone: what is white or gray in truth looks so now.
"lost": is something burnt out to plain white, or sunk in black, that could be seen before and matters: cloth, a label, folds, a face, the thing for sale?
"real": do skin, food, wood, metal and cloth still look real, not gray, orange or washed out? Where that distance from dark to light shrank by a third, a gray veil lies over it.

What the photo had before is no fault. "ok" is false only when the person would send it back.
Answer with one JSON object and nothing else, each "see" in at most ten words for the person:
{"asked": {"see": "…", "ok": true or false}, "lost": {"see": "…", "ok": true or false}, "real": {"see": "…", "ok": true or false}}`;

/** Commands of the program box that change every pixel by one rule, and those that change none; `light`, `open`, `save` and `say` are steps of a line. */
const LIGHT: ReadonlySet<string> = new Set(['fixLight', 'withLook', 'light']);
const CHANGES_NOTHING: ReadonlySet<string> = new Set(['open', 'save', 'say', 'forEach', 'readPicture', 'openFile', 'draw', 'seen', 'measure', 'learnLook', 'savePicture', 'answer', 'log', 'if', 'for', 'while', 'return', 'Number', 'String', 'parseInt', 'parseFloat', 'max', 'min', 'abs', 'round', 'toFixed', 'slice', 'map', 'join', 'includes']);

/** Whether all that this program does to a picture is light and color, the same rule for every pixel. In doubt it is not. */
export function isLightOnly(program: string): boolean {
  const plain = program.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\$]|\\.|\$(?!\{))*`/gu, '\'\'').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu, ''), called = [...plain.matchAll(/([A-Za-z_$][\w$]*)\s*\(/gu)].map(([, name]) => name!);
  // A line that begins with a thing, `found[1].light(0.3)`, is about that alone.
  return !/\.data\b|=>\s*\[|`|\bfound\b/u.test(plain) && called.some((name) => LIGHT.has(name)) && called.every((name) => LIGHT.has(name) || CHANGES_NOTHING.has(name));
}

const EDGE = 768, SAMPLES = 40_000;
/** In percent of white, as an eye sees it. */
function toneOf({ data }: Pixels): { readonly light: number; readonly burnt: number; readonly sunk: number; readonly red: number; readonly blue: number; /** Between its dark and its light parts. */ readonly spread: number } {
  const step = Math.max(1, Math.floor(data.length / 4 / SAMPLES)) * 4;
  const lights: number[] = [];
  let count = 0, light = 0, burnt = 0, sunk = 0, red = 0, blue = 0;
  for (let at = 0; at < data.length; at += step) {
    if (data[at + 3]! < 128) continue;
    const r = data[at]!, g = data[at + 1]!, b = data[at + 2]!;
    count += 1; lights.push(r * 0.299 + g * 0.587 + b * 0.114); light += lights.at(-1)!; red += r - g; blue += b - g;
    if (Math.min(r, g, b) >= 252) burnt += 1;
    if (Math.max(r, g, b) <= 6) sunk += 1;
  }
  const share = (sum: number, of: number): number => Math.round(sum / Math.max(1, count) / of * 1000) / 10;
  lights.sort((a, b) => a - b);
  const at = (part: number): number => lights[Math.floor((lights.length - 1) * part)] ?? 0;
  return { spread: Math.round((at(0.95) - at(0.05)) / 2.55), light: share(light, 255), burnt: share(burnt, 1), sunk: share(sunk, 1), red: share(red, 255), blue: share(blue, 255) };
}

const answered = (answer: string): Record<string, unknown> | null => { try { const raw: unknown = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)); return isRecord(raw) ? raw : null; } catch { return null; } };
type Asker = (question: Omit<ModelAsk, 'model'>) => Promise<string | null>;

/** `large` is asked only when the small one would send it back, and both must say so. */
export async function lookAtLight(wish: string, { before, name, now }: Finished & { readonly before: Pixels }, small: Asker, large: Asker): Promise<Looked> {
  const was = toneOf(before), is = toneOf(now), pictures = [before, now].map((one) => view(one, '', undefined, EDGE).pixels);
  const words = [`The person said: ${quoted(wish)}`, `Measured, before and now, in percent: light ${String(was.light)} and ${String(is.light)}; from its dark to its light parts ${String(was.spread)} and ${String(is.spread)}; burnt out to plain white ${String(was.burnt)} and ${String(is.burnt)}; sunk in black ${String(was.sunk)} and ${String(is.sunk)}; red over green ${String(was.red)} and ${String(is.red)}; blue over green ${String(was.blue)} and ${String(is.blue)}.`].join('\n\n');
  const ask = async (who: Asker): Promise<Doubt[] | null> => {
    const said = await who({ for: 'result', page: LIGHT_PAGE, pictures, words }), raw = said === null ? null : answered(said), all = ['asked', 'lost', 'real'].map((part) => raw?.[part]);
    if (!all.every((one) => isRecord(one) && typeof one.ok === 'boolean')) return null;
    return (all as Record<string, unknown>[]).flatMap(({ ok, see }, n): Doubt[] => (ok ? [] : [{ place: null, why: typeof see === 'string' && see.trim() ? see.trim().slice(0, 240) : 'The light or the color does not look right.', ...(n === 0 ? { isMissed: true as const } : {}) }]));
  };
  const first = await ask(small) ?? await ask(small), doubts = first?.length ? await ask(large) ?? first : first;
  return { name, doubts, close: { places: [], isPair: true, ground: null } };
}
