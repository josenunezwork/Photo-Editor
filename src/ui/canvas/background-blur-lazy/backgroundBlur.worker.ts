/**
 * Draws the soft background beside the page. While a slider moves it draws a small picture, always of the newest settings;
 * once the sliders rest it draws the photo's own size, and stops that as soon as they move again.
 */
import { groundFrom, whereItStands, type BlurPhoto, type Depth } from './groundLine';
import { readBackground, readBackgroundInSteps, softBackground, type BlurSource } from './lensBlur';

/** `amount` from 0 to 1; `line` is where the thing stands, as a share of the height from the top. Null: there is no ground. */
export interface BlurSettings { readonly amount: number; readonly line: number | null }
export type BlurRequest =
  | { readonly kind: 'read'; readonly width: number; readonly height: number; readonly rgba: Uint8Array; /** The selection of what stays sharp, 0 to 1. */ readonly sharp: Float32Array }
  | { readonly kind: 'draw'; readonly id: number; readonly settings: BlurSettings };
export interface DrawnBlur { readonly id: number; readonly columns: number; readonly rows: number; readonly rgba: Uint8Array; readonly isWhole: boolean }
export type BlurReply =
  | { readonly kind: 'read'; readonly line: number | null; /** The middle of the thing, as a share of the width. */ readonly middle: number }
  | { readonly kind: 'drawn'; readonly drawn: DrawnBlur }
  | { readonly kind: 'empty' | 'failed' };

/** The long side of what is drawn while a slider moves, and of what the ground is read from. */
const QUICK_EDGE = 1280, GROUND_EDGE = 220;
const REST_MS = 150;

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<BlurRequest>) => void) | null;
  postMessage: (message: BlurReply, transfer?: Transferable[]) => void;
};

interface Reading { readonly whole: BlurPhoto; readonly quick: BlurPhoto; readonly quickSource: BlurSource; readonly ground: BlurPhoto; wholeSource: BlurSource | null; /** Reads the whole photo; it goes on where it stopped for a slider. */ readonly wholeSteps: ReturnType<typeof readBackgroundInSteps> }
let reading: Reading | null = null, isDrawing = false;
/** The newest settings that nobody has begun to draw. */
const next: { asked: { readonly id: number; readonly settings: BlurSettings } | null } = { asked: null };

const pause = (ms = 0) => new Promise<void>((done) => { setTimeout(done, ms); });

/** The photo with a long side of about `edge` pixels, or as it is when it is hardly longer. */
function smaller(photo: BlurPhoto, edge: number): BlurPhoto {
  const factor = Math.round(Math.max(photo.width, photo.height) / edge);
  if (factor <= 1) return photo;
  const width = Math.ceil(photo.width / factor), height = Math.ceil(photo.height / factor);
  const rgba = new Uint8Array(width * height * 4), sharp = new Uint8Array(width * height), sums = new Uint32Array(width * 5);
  for (let y = 0; y < height; y += 1) {
    const top = y * factor, bottom = Math.min(photo.height, top + factor);
    sums.fill(0);
    for (let v = top; v < bottom; v += 1) for (let x = 0, at = v * photo.width; x < width; x += 1) {
      const to = x * 5, right = v * photo.width + Math.min(photo.width, (x + 1) * factor);
      for (; at < right; at += 1) {
        sums[to]! += photo.rgba[at * 4]!; sums[to + 1]! += photo.rgba[at * 4 + 1]!; sums[to + 2]! += photo.rgba[at * 4 + 2]!; sums[to + 3]! += photo.rgba[at * 4 + 3]!;
        sums[to + 4]! += photo.sharp[at]!;
      }
    }
    for (let x = 0; x < width; x += 1) {
      const count = (bottom - top) * (Math.min(photo.width, (x + 1) * factor) - x * factor), to = y * width + x;
      for (let channel = 0; channel < 4; channel += 1) rgba[to * 4 + channel] = Math.round(sums[x * 5 + channel]! / count);
      sharp[to] = Math.round(sums[x * 5 + 4]! / count);
    }
  }
  return { width, height, rgba, sharp };
}

function read({ height, rgba, sharp, width }: Extract<BlurRequest, { kind: 'read' }>): BlurReply {
  const whole: BlurPhoto = { width, height, rgba, sharp: Uint8Array.from(sharp, (value) => Math.round(value * 255)) };
  const quick = smaller(whole, QUICK_EDGE), ground = smaller(whole, GROUND_EDGE), quickSource = readBackground(quick);
  if (!quickSource) return { kind: 'empty' };
  reading = { whole, quick, quickSource, ground, wholeSource: quick === whole ? quickSource : null, wholeSteps: readBackgroundInSteps(whole) };
  let sum = 0, count = 0;
  ground.sharp.forEach((value, at) => { sum += value * (at % ground.width + 0.5); count += value; });
  return { kind: 'read', line: whereItStands(ground), middle: count ? sum / count / ground.width : 0.5 };
}

/** Null when a slider has moved meanwhile. */
async function readWhole(steps: Reading['wholeSteps']): Promise<BlurSource | null> {
  while (!next.asked) {
    const step = steps.next();
    if (step.done) return step.value;
    await pause();
  }
  return null;
}

async function drawNewest({ ground, quick, quickSource, whole }: Reading): Promise<void> {
  const send = (id: number, { height: rows, width: columns }: BlurPhoto, rgba: Uint8Array) =>
    scope.postMessage({ kind: 'drawn', drawn: { id, columns, rows, rgba, isWhole: columns === whole.width } }, [rgba.buffer]);
  while (next.asked) {
    const { id, settings: { amount, line } } = next.asked, depth: Depth = { ground: line === null ? null : groundFrom(ground, line) };
    next.asked = null;
    const small = await softBackground(quickSource, depth, amount, () => Promise.resolve(true));
    if (small) send(id, quick, small);
    if (quick !== whole) await pause(REST_MS);
    if (quick === whole || next.asked) continue;
    const source = reading!.wholeSource ??= await readWhole(reading!.wholeSteps);
    const full = source && await softBackground(source, depth, amount, () => pause().then(() => next.asked === null));
    if (full) send(id, whole, full);
  }
}

scope.onmessage = ({ data }) => {
  const failed = () => scope.postMessage({ kind: 'failed' });
  if (data.kind === 'read') {
    try { scope.postMessage(read(data)); } catch { failed(); }
    return;
  }
  next.asked = data;
  if (isDrawing || !reading) return;
  isDrawing = true;
  void drawNewest(reading).catch(failed).finally(() => { isDrawing = false; });
};
