import { THING_PLANE, besideWords, chooseThings, distinctThings, readThingAnswer, scoreThings, thingCell, thingGrid, unseenPeople, type PeopleMap, type PhotoBox, type ThingAnswer } from '@/lib/segmentation/photoThings';
import { deepestPoint, maskBounds } from '@/lib/segmentation/sam2EdgeRefine';
import { finishPromptMask } from '@/lib/segmentation/sam2MaskSelection';
import type { LocalSegmentationRuntime } from './localSegmentationRuntime';
import { readPhotoPeople } from './photoPeople';
import type { PromptFrame, PromptPoint, PromptThing, PromptThings } from './promptSegmentationProtocol';
import type { PromptSegmentationRuntime } from './promptSegmentationRuntime';

// The quiet look for the things in a photo, inside the finder's worker: the grid, the people, the choosing
// (photoThings.ts), then one full outline and one small cut-out picture per thing.

/** What the look asks of the worker's models; every call stops at an abort. */
export interface PhotoThingsHost {
  /** The encoded photo. */
  frame(): PromptFrame;
  /** Three raw outlines for each point (in the frame's pixels), one after another. */
  decode(points: readonly PromptPoint[], read: (index: number, logits: Float32Array, iou: Float32Array) => void): Promise<void>;
  /** The people model's class scores for one 256 x 256 square. */
  people(square: Uint8Array): Promise<Float32Array>;
}

/** What a look that was stopped already knows. The next look on the same photo goes on from there. */
export interface PhotoThingsProgress { readonly answers: ThingAnswer[]; asked: number; people: PeopleMap | null }
export const newPhotoThingsProgress = (): PhotoThingsProgress => ({ answers: [], asked: 0, people: null });

/** The cut-out pictures' longest side in pixels: sharp at the row's size on a fine screen. */
const PICTURE = 96;

/** The photo at the choosing's plane size, three bytes a cell. */
function planeColours(frame: PromptFrame): Uint8Array {
  const out = new Uint8Array(THING_PLANE * THING_PLANE * 3);
  for (let y = 0; y < THING_PLANE; y++) for (let x = 0; x < THING_PLANE; x++) {
    const from = (Math.floor(((y + 0.5) * frame.height) / THING_PLANE) * frame.width + Math.floor(((x + 0.5) * frame.width) / THING_PLANE)) * 4;
    const to = (y * THING_PLANE + x) * 3;
    for (let c = 0; c < 3; c++) out[to + c] = frame.rgba[from + c]!;
  }
  return out;
}

/** The thing on its own, centred in a square a little larger than itself. */
export function thingPicture(frame: PromptFrame, alpha: Uint8Array, box: { x: number; y: number; width: number; height: number }): PromptThing['picture'] {
  const side = Math.max(box.width, box.height) * 1.06;
  const size = Math.max(16, Math.min(PICTURE, Math.round(side)));
  const step = side / size, left = box.x + (box.width - side) / 2, top = box.y + (box.height - side) / 2;
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    const y0 = Math.floor(top + y * step), y1 = Math.max(y0 + 1, Math.floor(top + (y + 1) * step));
    for (let x = 0; x < size; x++) {
      const x0 = Math.floor(left + x * step), x1 = Math.max(x0 + 1, Math.floor(left + (x + 1) * step));
      let r = 0, g = 0, b = 0, inside = 0;
      for (let v = Math.max(0, y0); v < Math.min(frame.height, y1); v++) for (let u = Math.max(0, x0); u < Math.min(frame.width, x1); u++) {
        const at = v * frame.width + u;
        if (!alpha[at]) continue;
        r += frame.rgba[at * 4]!; g += frame.rgba[at * 4 + 1]!; b += frame.rgba[at * 4 + 2]!; inside++;
      }
      if (!inside) continue;
      rgba.set([r / inside, g / inside, b / inside, (255 * inside) / ((y1 - y0) * (x1 - x0))], (y * size + x) * 4);
    }
  }
  return { size, rgba };
}

/** The photo's look under way or stopped halfway; one photo at a time, like the finder's own. */
let stopped = null as { readonly key: string; readonly progress: PhotoThingsProgress } | null;

/** The look on the finder's resident photo, its turns taken from the finder's queue and stopped by `signal`. */
export async function lookForPhotoThings(finder: PromptSegmentationRuntime, people: LocalSegmentationRuntime, sampleKey: string, words: readonly PhotoBox[], signal: AbortSignal): Promise<PromptThings> {
  const { width, height } = finder.residentFrame(sampleKey);
  if (stopped?.key !== sampleKey) stopped = { key: sampleKey, progress: newPhotoThingsProgress() };
  const { progress } = stopped;
  const found = await lookForThings({
    frame: () => finder.residentFrame(sampleKey),
    decode: (points, read) => finder.decodeMany(sampleKey, points, width, height, read, signal),
    people: async (square) => { signal.throwIfAborted(); return people.classScores(square, signal); },
  }, progress, words);
  stopped = null;
  return found;
}

/** The photo's things, the likeliest first; none of the `words` laid on it. `progress` is filled as the look goes, so an abort loses nothing. */
export async function lookForThings(host: PhotoThingsHost, progress: PhotoThingsProgress, words: readonly PhotoBox[] = []): Promise<PromptThings> {
  const frame = host.frame();
  const { width, height } = frame;
  const points = thingGrid(width, height);
  const inFrame = (list: readonly { x: number; y: number }[]) => list.map((p) => ({ x: p.x * width, y: p.y * height }));
  const keep = (into: ThingAnswer[], from: number, at: readonly { x: number; y: number }[]) => (index: number, logits: Float32Array, iou: Float32Array) => {
    for (let k = 0; k < iou.length; k++) {
      const answer = readThingAnswer(logits, k, iou[k]!, from + index, thingCell(at[index]!.x, at[index]!.y));
      if (answer) into.push(answer);
    }
  };
  if (progress.asked < points.length) {
    const from = progress.asked, left = points.slice(from), store = keep(progress.answers, from, left);
    await host.decode(inFrame(left), (index, logits, iou) => { store(index, logits, iou); progress.asked = from + index + 1; });
  }
  progress.people ??= await readPhotoPeople(frame, (square) => host.people(square));
  const colours = planeColours(frame);
  const choose = (answers: readonly ThingAnswer[]) => {
    const things = distinctThings(answers, points.map((p) => thingCell(p.x, p.y)));
    scoreThings(things, progress.people, colours);
    return chooseThings(besideWords(things, words));
  };
  let chosen = choose(progress.answers);
  const more = unseenPeople(progress.people, chosen);
  if (more.length) {
    const answers = [...progress.answers];
    await host.decode(inFrame(more), keep(answers, points.length, more));
    points.push(...more);
    chosen = choose(answers);
  }
  const outlines: { alpha: Uint8Array; at: number }[] = [];
  const asked = inFrame(chosen.map((thing) => points[thing.point]!));
  await host.decode(asked, (index, logits) => {
    const from = chosen[index]!.candidate * THING_PLANE * THING_PLANE;
    outlines.push({ alpha: finishPromptMask(logits.subarray(from, from + THING_PLANE * THING_PLANE), width, height, [asked[index]!]).alpha, at: index });
  });
  const things: PromptThing[] = [];
  for (const { alpha, at } of outlines) {
    const box = maskBounds(alpha, width, height);
    const inside = box && deepestPoint(alpha, width, box);
    if (!inside) continue;
    things.push({
      x: inside.point.x / width, y: inside.point.y / height,
      box: { left: box.x / width, top: box.y / height, width: box.width / width, height: box.height / height },
      person: chosen[at]!.person >= 0.4,
      alpha, picture: thingPicture(frame, alpha, box),
    });
  }
  return { width, height, things };
}
