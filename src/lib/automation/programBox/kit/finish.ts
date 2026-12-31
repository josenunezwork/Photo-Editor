/**
 * The same thing in the same light, of another surface, as two curves for `recolor`: matte paint lets a gleam run out, weak and wide, and is paler in its
 * depths; gloss gathers it, narrow and strong, and is deeper beside it. Only light that is in the photo is moved: nothing is mirrored that was not there.
 * It is put on the light around a pixel (surface.ts), not on the pixel, so edges, ribs and print keep their lines.
 */
export type Finish = 'matte' | 'satin' | 'gloss';
/** A surface of one's own: `shine` how strong its gleams are, `wide` how far they run out, `texture` how much of the fine grain of it; each is 1 as it was. */
export interface OwnFinish { readonly shine?: number; readonly wide?: number; readonly texture?: number }
export type FinishOf = Finish | OwnFinish;
interface Way { /** Of all that is lighter than the thing itself so much is left where its lit side ends; and the power that makes a gleam wide, below 1, or narrow. */ readonly lit: number; readonly power: number; /** Of all that is darker. */ readonly shade: number; /** Of the fine texture. */ readonly texture: number }
const WAYS: Readonly<Record<Finish, Way>> = { matte: { lit: 0.5, power: 0.75, shade: 0.74, texture: 1 }, satin: { lit: 0.85, power: 0.9, shade: 0.9, texture: 0.9 }, gloss: { lit: 1.45, power: 1.5, shade: 1.25, texture: 0.5 } };
/** Lighter than its own color by less than this, a thing has hardly any shine, and none can be made stronger. As light as this at the most a gleam gets. */
const SHINE = 0.05, MOST = 0.985, MOST_OF_IT = 4;

export function finishFor(finish: unknown): Way | null {
  if (finish === undefined || finish === null) return null;
  if (typeof finish === 'string' && Object.hasOwn(WAYS, finish)) return WAYS[finish as Finish];
  const own = typeof finish === 'object' ? finish as Record<string, unknown> : null;
  if (!own || Object.entries(own).some(([name, much]) => !['shine', 'wide', 'texture'].includes(name) || typeof much !== 'number' || !(much >= 0 && much <= MOST_OF_IT) || (name === 'wide' && much < 0.25))) throw new Error(`{finish} takes 'matte', 'satin' or 'gloss', or a surface of your own, {shine: 0.5, wide: 1.3, texture: 1}: each is 1 as it was, from 0 to ${MOST_OF_IT.toString()}, and wide from 0.25. It got ${JSON.stringify(finish) ?? String(finish)}.`);
  const { shine = 1, texture = 1, wide = 1 } = finish as OwnFinish;
  return { lit: shine, power: 1 / wide, shade: (1 + shine) / 2, texture };
}
/** Print shares a little of its thing's color, up to a third, and is no gleam that a finish may change. */
export const notPrint = (own: number): number => Math.min(1, Math.max(0, (own - 0.4) / 0.5));
/** `middle`: the light of the new color; `top`: where the lit side of the thing ends in it. */
export function finished({ lit, power, shade }: Way, middle: number, top: number): (light: number) => number {
  const span = Math.max(SHINE, top - middle);
  return (light) => {
    if (light <= middle) return middle - (middle - light) * shade;
    // Beyond the lit side a gleam of matte paint grows ever more slowly; one of gloss goes on as it was, or each metal plate would burn out.
    const t = (light - middle) / span, by = (t <= 1 ? lit * t ** power : power < 1 ? lit * (1 + power * Math.log(t)) : lit + t - 1) * span, room = MOST - middle;
    return middle + (by < room * 0.7 ? by : room * (1 - 0.3 * Math.exp(-(by / room - 0.7) / 0.3)));
  };
}
