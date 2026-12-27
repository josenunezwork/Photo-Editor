import { THING_PLANE, besideWords, chooseThings, distinctThings, readThingAnswer, scoreThings, thingCell, thingGrid, unseenPeople, type PeopleMap, type PhotoBox, type ThingAnswer } from '@/lib/segmentation/photoThings';
import { mayBePart, piecesOf, wholePlane, wholesOfParts, type AskSmallPhoto } from '@/lib/segmentation/photoWholes';
import { deepestPoint, maskBounds } from '@/lib/segmentation/sam2EdgeRefine';
import { finishPromptMask } from '@/lib/segmentation/sam2MaskSelection';
import type { LocalSegmentationRuntime } from './localSegmentationRuntime';
import { isMostlyPerson, readPhotoPeople } from './photoPeople';
import type { PromptFrame, PromptPoint, PromptThing, PromptThings } from './promptSegmentationProtocol';
import type { PromptSegmentationRuntime } from './promptSegmentationRuntime';

// The quiet look for the things in a photo, inside the finder's worker: the grid, the people, the choosing
// (photoThings.ts), the parts put back together (photoWholes.ts), then one full outline and one small cut-out picture
// per thing.

/** What the look asks of the worker's models; every call stops at an abort. */
export interface PhotoThingsHost {
  /** The encoded photo. */
  frame(): PromptFrame;
  /** Three raw outlines for each point (in the frame's pixels), one after another. */
  decode(points: readonly PromptPoint[], read: (index: number, logits: Float32Array, iou: Float32Array) => void): Promise<void>;
  /** The people model's class scores for one 256 x 256 square. */
  people(square: Uint8Array): Promise<Float32Array>;
  /** Another picture encoded beside the photo; `work` asks at points of it as `decode` does at points of the photo. */
  beside<T>(picture: PromptFrame, work: (decode: PhotoThingsHost['decode']) => Promise<T>): Promise<T>;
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

/** What fills the rest of the picture: the mean photo the finder was trained on, so nothing for it to find. */
const PLAIN = [124, 116, 104, 255] as const;

/**
 * Asks the finder about the photo at half its size, where it sees whole things and not their parts. Two copies share one
 * picture and meet only at a corner: the photo at the top left, and its mirror image at the bottom right as a second witness.
 */
export function askAtHalfSize<T>(host: PhotoThingsHost, work: (ask: AskSmallPhoto) => Promise<T>): Promise<T> {
  const { width, height, rgba } = host.frame();
  const across = width >> 1, down = height >> 1, picture = new Uint8Array(width * height * 4);
  for (let i = 0; i < picture.length; i++) picture[i] = PLAIN[i & 3]!;
  for (let y = 0; y < down; y++) for (let x = 0; x < across; x++) {
    const from = (y * 2 * width + x * 2) * 4, to = (y * width + x) * 4, mirrored = ((height - down + y) * width + width - 1 - x) * 4;
    for (let c = 0; c < 3; c++) picture[to + c] = picture[mirrored + c] = (rgba[from + c]! + rgba[from + 4 + c]! + rgba[from + width * 4 + c]! + rgba[from + width * 4 + 4 + c]! + 2) >> 2;
  }
  // Where a share of the photo lies in the picture, on either copy.
  const at = (x: number, y: number, mirrored: boolean) => {
    const u = (x * across) / width, v = (y * down) / height;
    return mirrored ? { x: 1 - u, y: 1 - down / height + v } : { x: u, y: v };
  };
  return host.beside({ width, height, rgba: picture }, (decode) => work(async (places) => {
    const out: (Float32Array | null)[] = places.map(() => null);
    const shares = Array.from({ length: THING_PLANE }, (_, i) => (i + 0.5) / THING_PLANE);
    const points = places.map(({ cell, mirrored }) => at(shares[cell % THING_PLANE]!, shares[Math.floor(cell / THING_PLANE)]!, mirrored));
    await decode(points.map((point) => ({ x: point.x * width, y: point.y * height })), (index, logits) => {
      const plane = new Float32Array(THING_PLANE * THING_PLANE), { cell, mirrored } = places[index]!, last = THING_PLANE - 2;
      for (let y = 0; y < THING_PLANE; y++) for (let x = 0; x < THING_PLANE; x++) {
        const point = at(shares[x]!, shares[y]!, mirrored), fu = point.x * THING_PLANE - 0.5, fv = point.y * THING_PLANE - 0.5;
        const u = Math.min(last, Math.max(0, Math.floor(fu))), v = Math.min(last, Math.max(0, Math.floor(fv))), dx = fu - u, dy = fv - v, i = v * THING_PLANE + u;
        plane[y * THING_PLANE + x] = (logits[i]! * (1 - dx) + logits[i + 1]! * dx) * (1 - dy) + (logits[i + THING_PLANE]! * (1 - dx) + logits[i + THING_PLANE + 1]! * dx) * dy;
      }
      if (plane[cell]! > 0) out[index] = plane;
    });
    return out;
  }));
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
    beside: (picture, work) => finder.visit(picture, ({ decode }) => work(decode), signal),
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
  const answers = [...progress.answers];
  let chosen = choose(answers);
  const more = unseenPeople(progress.people, chosen);
  if (more.length) {
    await host.decode(inFrame(more), keep(answers, points.length, more));
    points.push(...more);
    chosen = choose(answers);
  }
  const outlines: { alpha: Uint8Array; at: number; bits: Uint32Array; personScore: number; parts?: Uint8Array[] }[] = [];
  const finish = (plane: Float32Array, asked: readonly PromptPoint[]) => finishPromptMask(plane, width, height, asked).alpha;
  const draw = async (pieces: readonly ThingAnswer[], done: (planes: readonly Float32Array[], asked: readonly PromptPoint[]) => void) => {
    const asked = inFrame(pieces.map((piece) => points[piece.point]!)), planes: Float32Array[] = [];
    await host.decode(asked, (index, logits) => {
      const from = pieces[index]!.candidate * THING_PLANE * THING_PLANE;
      planes.push(logits.slice(from, from + THING_PLANE * THING_PLANE));
    });
    done(planes, asked);
  };
  const unionBits = (indices: readonly number[]): Uint32Array => {
    const out = new Uint32Array(chosen[indices[0]!]!.bits.length);
    for (const index of indices) {
      const src = chosen[index]!.bits;
      for (let w = 0; w < out.length; w += 1) out[w]! |= src[w]!;
    }
    return out;
  };
  // A small copy costs the finder one more look at the photo: only where a thing might be a part.
  const wholes = chosen.some(mayBePart) ? await askAtHalfSize(host, (ask) => wholesOfParts(chosen, colours, ask)) : [];
  const single = chosen.map((_, i) => i).filter((i) => !wholes.some((whole) => whole.parts.includes(i)));
  await draw(single.map((i) => chosen[i]!), (planes, asked) => planes.forEach((plane, k) => {
    const at = single[k]!;
    outlines.push({ alpha: finish(plane, [asked[k]!]), at, bits: chosen[at]!.bits, personScore: chosen[at]!.person });
  }));
  // The pieces of a whole begin with its parts.
  for (const whole of wholes) await draw(piecesOf(whole, chosen, answers), (planes, asked) => outlines.push({
    alpha: finish(wholePlane(whole, planes), asked),
    at: Math.min(...whole.parts),
    bits: unionBits(whole.parts),
    personScore: Math.max(...whole.parts.map((part) => chosen[part]!.person)),
    parts: whole.parts.map((_, k) => finish(planes[k]!, [asked[k]!])),
  }));
  outlines.sort((a, b) => a.at - b.at);
  const things: PromptThing[] = [];
  for (const { alpha, bits, personScore, parts } of outlines) {
    const box = maskBounds(alpha, width, height);
    const inside = box && deepestPoint(alpha, width, box);
    if (!inside) continue;
    // The tile map can mistake a plain clay cup or mug for skin at a single scale; verify across three scales with
    // surrounding context (`isLikeSkin = true`) so uncertain objects stay "This thing" rather than "Person or pet".
    const person = personScore >= 0.4
      && await isMostlyPerson(frame, bits, (square) => host.people(square), true);
    things.push({
      x: inside.point.x / width, y: inside.point.y / height,
      box: { left: box.x / width, top: box.y / height, width: box.width / width, height: box.height / height },
      person,
      alpha, ...(parts ? { parts } : {}), picture: thingPicture(frame, alpha, box),
    });
  }
  return { width, height, things };
}
