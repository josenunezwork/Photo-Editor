import { THING_PLANE, besideWords, chooseThings, distinctThings, holeShare, readThingAnswer, scoreThings, thingCell, thingGrid, unseenPeople, type PeopleMap, type PhotoBox, type PhotoThing, type ThingAnswer } from '@/lib/segmentation/photoThings';
import { deepestPoint, maskBounds } from '@/lib/segmentation/sam2EdgeRefine';
import { clickContactSeeds, fillSmallHoles, removeSmallIslands, selectClickSeedPlane, upsamplePromptLogits } from '@/lib/segmentation/sam2MaskSelection';
import type { LocalSegmentationRuntime } from './localSegmentationRuntime';
import { readPhotoPeople } from './photoPeople';
import type { PromptFrame, PromptPoint, PromptThing, PromptThings } from './promptSegmentationProtocol';
import type { PromptSegmentationRuntime } from './promptSegmentationRuntime';

// The quiet look for the things in a photo, inside the finder's worker: the grid, the people, the choosing
// (photoThings.ts), whole-thing promotion (sofa over single cushion, whole lamp over shade), contact-seed joining
// (attaching a lamp's arm and base), then one outline and small cut-out picture per thing.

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
/** Tiny speckle-only hole limit so leaf gaps and handle openings stay open for full-photo refinement. */
const SPECKLE_HOLE = 0.0008;

function bitCount(value: number): number {
  let v = value - ((value >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

function sharedBits(a: Uint32Array, b: Uint32Array): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) n += bitCount(a[i]! & b[i]!);
  return n / (THING_PLANE * THING_PLANE);
}

/** Measures mean RGB, cell count, and bounding-box fill ratio of cells in `bits` (optionally excluding `skip`). */
function regionStats(bits: Uint32Array, colours: Uint8Array, skip?: Uint32Array) {
  let r = 0, g = 0, b = 0, count = 0;
  let x0 = THING_PLANE, x1 = -1, y0 = THING_PLANE, y1 = -1;
  for (let i = 0; i < THING_PLANE * THING_PLANE; i++) {
    if (((bits[i >>> 5]! >>> (i & 31)) & 1) === 0) continue;
    if (skip && (((skip[i >>> 5]! >>> (i & 31)) & 1) !== 0)) continue;
    r += colours[i * 3]!; g += colours[i * 3 + 1]!; b += colours[i * 3 + 2]!; count++;
    const x = i % THING_PLANE, y = (i - x) / THING_PLANE;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const fill = count ? count / Math.max(1, (x1 - x0 + 1) * (y1 - y0 + 1)) : 1;
  return { count, fill, colour: count ? [r / count, g / count, b / count] as const : [0, 0, 0] as const };
}

/**
 * Promotes a chosen sub-part (a single sofa cushion, a lamp shade) to a clean non-ground enclosing whole thing from the
 * same grid scan (the whole sofa, the whole lamp) without welding a separate blocky object of another colour (such as
 * a terracotta pot below green foliage).
 */
function promoteWholes(chosen: readonly PhotoThing[], all: readonly PhotoThing[], colours: Uint8Array): PhotoThing[] {
  const promoted: PhotoThing[] = [];
  for (const part of chosen) {
    let pick = part;
    if (part.person < 0.4) {
      const partStats = regionStats(part.bits, colours);
      for (const whole of all) {
        if (whole === part || whole.sides > 1 || whole.frame > 0.16) continue;
        if (whole.area < part.area * 1.25 || whole.area > 0.38) continue;
        if (sharedBits(whole.bits, part.bits) < part.area * 0.78) continue;
        if (whole.iou < 0.72 || whole.steady < 0.45 || whole.points.size < Math.max(2, Math.ceil(part.points.size * 0.35))) continue;
        if (holeShare(whole.bits) > 0.40) continue;
        const added = regionStats(whole.bits, colours, part.bits);
        if (!added.count) continue;
        const colApart = Math.max(
          Math.abs(added.colour[0] - partStats.colour[0]),
          Math.abs(added.colour[1] - partStats.colour[1]),
          Math.abs(added.colour[2] - partStats.colour[2]),
        ) / 255;
        // Same-material whole (whole sofa enclosing one cushion) or slender articulated extension (lamp arm+base on a shade;
        // never a blocky terracotta pot under green leaves whose added fill >= 0.45 and colour differs).
        const sameMaterial = colApart <= 0.16 && whole.area <= 0.36;
        const slenderComposite = whole.iou >= 0.76 && whole.steady >= 0.48 && added.fill < 0.38 && whole.area <= Math.min(0.18, part.area * 5.0);
        if ((sameMaterial || slenderComposite) && whole.area > pick.area) pick = whole;
      }
    }
    if (!promoted.some((other) => sharedBits(other.bits, pick.bits) > 0.5 * Math.min(other.area, pick.area))) promoted.push(pick);
  }
  return promoted;
}

/** Measures stats of a 256x256 logit plane (positive cells). */
function planeStats(plane: Float32Array, colours: Uint8Array) {
  let r = 0, g = 0, b = 0, count = 0;
  let x0 = THING_PLANE, x1 = -1, y0 = THING_PLANE, y1 = -1;
  for (let i = 0; i < THING_PLANE * THING_PLANE; i++) {
    if (plane[i]! <= 0) continue;
    r += colours[i * 3]!; g += colours[i * 3 + 1]!; b += colours[i * 3 + 2]!; count++;
    const x = i % THING_PLANE, y = (i - x) / THING_PLANE;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const area = count / (THING_PLANE * THING_PLANE);
  const fill = count ? count / Math.max(1, (x1 - x0 + 1) * (y1 - y0 + 1)) : 1;
  return { count, area, fill, x0, x1, y0, y1, colour: count ? [r / count, g / count, b / count] as const : [0, 0, 0] as const };
}

/** Whether two logit planes touch (within `gap` cells on the 256-plane), returning overlap, contact count, and closest cell pair. */
function planeContact(a: Float32Array, b: Float32Array, gap: number): { overlap: number; near: number; ax: number; ay: number; bx: number; by: number } {
  let overlap = 0, near = 0, bestD = Infinity, ax = -1, ay = -1, bx = -1, by = -1;
  for (let y = 0; y < THING_PLANE; y++) {
    const row = y * THING_PLANE;
    for (let x = 0; x < THING_PLANE; x++) {
      const i = row + x;
      if (a[i]! <= 0) continue;
      if (b[i]! > 0) { overlap++; continue; }
      let hit = false;
      for (let dy = -gap; dy <= gap; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= THING_PLANE) continue;
        for (let dx = -gap; dx <= gap; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= THING_PLANE) continue;
          if (b[ny * THING_PLANE + nx]! > 0) {
            hit = true;
            const d = dx * dx + dy * dy;
            if (d < bestD) { bestD = d; ax = x; ay = y; bx = nx; by = ny; }
          }
        }
      }
      if (hit) near++;
    }
  }
  return { overlap, near, ax, ay, bx, by };
}

/** Bridges a tiny 1..4 cell gap between two merged parts on the 256-plane so downstream connectivity keeps both parts. */
function bridgeGap(plane: Float32Array, ax: number, ay: number, bx: number, by: number): void {
  if (ax < 0 || bx < 0) return;
  const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
  for (let s = 0; s <= steps; s++) {
    const x = Math.round(ax + ((bx - ax) * s) / Math.max(1, steps));
    const y = Math.round(ay + ((by - ay) * s) / Math.max(1, steps));
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < THING_PLANE && ny < THING_PLANE && plane[ny * THING_PLANE + nx]! <= 0) {
        plane[ny * THING_PLANE + nx] = 1;
      }
    }
  }
}

/**
 * After contact-seed joining, merges touching articulated parts (e.g. a lamp's shade + upper brass arm + lower arm/base)
 * and touching same-material furniture parts (e.g. sofa cushions), and drops smaller sub-parts now enclosed inside a
 * joined whole so tapping anywhere on the thing marks the whole thing.
 */
function mergeTouchingAndDropDuplicates(
  chosen: PhotoThing[],
  planes: (Float32Array | undefined)[],
  asked: PromptPoint[],
  colours: Uint8Array,
): { chosen: PhotoThing[]; planes: Float32Array[]; points: PromptPoint[][] } {
  const PLANE = THING_PLANE * THING_PLANE;
  const active = chosen
    .map((thing, i) => ({ thing, plane: planes[i], points: [asked[i]!] }))
    .filter((e): e is { thing: PhotoThing; plane: Float32Array; points: PromptPoint[] } => Boolean(e.plane));
  const mergeInto = (dst: Float32Array, src: Float32Array, contact: ReturnType<typeof planeContact>) => {
    for (let i = 0; i < PLANE; i++) if (src[i]! > dst[i]!) dst[i] = src[i]!;
    if (contact.overlap === 0) bridgeGap(dst, contact.ax, contact.ay, contact.bx, contact.by);
  };

  // 1. Transitive merge of touching same-material parts or slender articulated chains (lamp arm + shade + base).
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < active.length && !merged; i++) {
      const a = active[i]!;
      if (a.thing.person >= 0.4 || a.thing.sides > 1) continue;
      const sa = planeStats(a.plane, colours);
      if (sa.area > 0.14) continue;
      for (let j = i + 1; j < active.length; j++) {
        const b = active[j]!;
        if (b.thing.person >= 0.4 || b.thing.sides > 1) continue;
        const sb = planeStats(b.plane, colours);
        if (sb.area > 0.14) continue;
        // Fast bounding-box rejection (with 4-cell contact margin).
        if (sa.x1 + 4 < sb.x0 || sb.x1 + 4 < sa.x0 || sa.y1 + 4 < sb.y0 || sb.y1 + 4 < sa.y0) continue;
        const contact = planeContact(a.plane, b.plane, 4);
        const { overlap, near } = contact;
        const colApart = Math.max(
          Math.abs(sa.colour[0] - sb.colour[0]),
          Math.abs(sa.colour[1] - sb.colour[1]),
          Math.abs(sa.colour[2] - sb.colour[2]),
        ) / 255;
        // (a) Same-material touching modular parts (e.g. adjacent green sofa cushions/halves).
        const yOverlap = Math.max(0, Math.min(sa.y1, sb.y1) - Math.max(sa.y0, sb.y0));
        const sameFabricTouch = colApart <= 0.12 && (overlap >= Math.min(sa.count, sb.count) * 0.25 || (near >= 10 && yOverlap >= 0.45 * Math.min(sa.y1 - sa.y0 + 1, sb.y1 - sb.y0 + 1)));
        // (b) Slender articulated chain (e.g. brass lamp upper arm + lower arm/base + shade): at least one part is a
        // slender rod/arm (fill < 0.34, sides === 0) directly touching another small free-standing part (area <= 0.05).
        const aSlender = a.thing.sides === 0 && sa.fill < 0.34 && sa.area <= 0.04;
        const bSlender = b.thing.sides === 0 && sb.fill < 0.34 && sb.area <= 0.04;
        const articulated = (aSlender || bSlender) && a.thing.sides === 0 && b.thing.sides === 0
          && sa.area <= 0.05 && sb.area <= 0.05 && (overlap > 0 || near >= 4)
          && (sa.area + sb.area) <= 0.08;
        if (sameFabricTouch || articulated) {
          if (sb.count > sa.count) {
            mergeInto(b.plane, a.plane, contact);
            b.points.push(...a.points);
            active.splice(i, 1);
          } else {
            mergeInto(a.plane, b.plane, contact);
            a.points.push(...b.points);
            active.splice(j, 1);
          }
          merged = true;
          break;
        }
      }
    }
  }

  // 2. Drop any smaller non-person duplicate now mostly enclosed inside a larger non-person whole (e.g. a single
  // sofa cushion inside the whole joined sofa, or a lamp's lower arm inside the whole yellow lamp).
  const kept = active.filter((entry, idx) => {
    if (entry.thing.person >= 0.4) return true;
    const se = planeStats(entry.plane, colours);
    for (let j = 0; j < active.length; j++) {
      if (j === idx || active[j]!.thing.person >= 0.4) continue;
      const other = active[j]!;
      const so = planeStats(other.plane, colours);
      if (so.count <= se.count * 1.15) continue;
      const { overlap } = planeContact(entry.plane, other.plane, 0);
      if (overlap >= se.count * 0.65) return false;
    }
    return true;
  });

  return {
    chosen: kept.map((e) => e.thing),
    planes: kept.map((e) => e.plane),
    points: kept.map((e) => e.points),
  };
}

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
    const all = distinctThings(answers, points.map((p) => thingCell(p.x, p.y)));
    scoreThings(all, progress.people, colours);
    const filtered = besideWords(all, words);
    return promoteWholes(chooseThings(filtered), filtered, colours);
  };
  let chosen = choose(progress.answers);
  const more = unseenPeople(progress.people, chosen);
  if (more.length) {
    const answers = [...progress.answers];
    await host.decode(inFrame(more), keep(answers, points.length, more));
    points.push(...more);
    chosen = choose(answers);
  }
  const PLANE = THING_PLANE * THING_PLANE;
  const asked = inFrame(chosen.map((thing) => points[thing.point]!));
  const planes: Float32Array[] = [];
  await host.decode(asked, (index, logits) => {
    const from = chosen[index]!.candidate * PLANE;
    planes[index] = logits.slice(from, from + PLANE);
  });
  // Contact-seed completion (up to 2 hops) for non-person things: attaches a lamp's arm and base to its shade.
  for (let hop = 0; hop < 2; hop++) {
    const batch: { owner: number; point: PromptPoint }[] = [];
    for (let index = 0; index < chosen.length; index++) {
      const thing = chosen[index]!, plane = planes[index];
      if (!plane || thing.person >= 0.4 || thing.sides > 1) continue;
      for (const seed of clickContactSeeds(plane, asked[index]!, width, height)) batch.push({ owner: index, point: seed });
    }
    if (!batch.length) break;
    const byOwner = new Map<number, { point: PromptPoint; logits: Float32Array; iou: Float32Array }[]>();
    await host.decode(batch.map((b) => b.point), (i, logits, iou) => {
      const { owner, point } = batch[i]!;
      const list = byOwner.get(owner) ?? [];
      list.push({ point, logits: logits.slice(), iou: iou.slice() });
      byOwner.set(owner, list);
    });
    let anyJoined = false;
    for (const [owner, seeds] of byOwner) {
      const current = planes[owner]!;
      const decision = selectClickSeedPlane({ plane: current, candidates: [chosen[owner]!.candidate], dropped: 0 }, seeds, width, height);
      if (!decision.seeds.includes('joined')) continue;
      // Guard against welding a separate blocky object of another colour (e.g. a terracotta pot below green foliage),
      // while still joining same-material parts (sofa cushions, yellow lamp arm) and slender articulated parts (brass lamp arm).
      const next = decision.choice.plane;
      let curR = 0, curG = 0, curB = 0, curN = 0, addR = 0, addG = 0, addB = 0, addN = 0;
      let ax0 = THING_PLANE, ax1 = -1, ay0 = THING_PLANE, ay1 = -1;
      for (let i = 0; i < PLANE; i++) {
        const was = current[i]! > 0, now = next[i]! > 0;
        if (was) { curR += colours[i * 3]!; curG += colours[i * 3 + 1]!; curB += colours[i * 3 + 2]!; curN++; }
        else if (now) {
          addR += colours[i * 3]!; addG += colours[i * 3 + 1]!; addB += colours[i * 3 + 2]!; addN++;
          const x = i % THING_PLANE, y = (i - x) / THING_PLANE;
          if (x < ax0) ax0 = x; if (x > ax1) ax1 = x; if (y < ay0) ay0 = y; if (y > ay1) ay1 = y;
        }
      }
      if (!curN || !addN) continue;
      const colApart = Math.max(Math.abs(curR / curN - addR / addN), Math.abs(curG / curN - addG / addN), Math.abs(curB / curN - addB / addN)) / 255;
      const fill = addN / Math.max(1, (ax1 - ax0 + 1) * (ay1 - ay0 + 1));
      const slenderExtension = curN / PLANE < 0.045 && fill < 0.45;
      if (colApart <= 0.20 || slenderExtension) { planes[owner] = next; anyJoined = true; }
    }
    if (!anyJoined) break;
  }

  const merged = mergeTouchingAndDropDuplicates(chosen, planes, asked, colours);
  const outlines: { alpha: Uint8Array; at: number }[] = [];
  for (let index = 0; index < merged.chosen.length; index++) {
    const plane = merged.planes[index]!;
    const alpha = upsamplePromptLogits(plane, width, height);
    fillSmallHoles(alpha, width, height, SPECKLE_HOLE);
    removeSmallIslands(alpha, width, height, merged.points[index]!);
    outlines.push({ alpha, at: index });
  }
  const things: PromptThing[] = [];
  for (const { alpha, at } of outlines) {
    const box = maskBounds(alpha, width, height);
    const inside = box && deepestPoint(alpha, width, box);
    if (!inside) continue;
    things.push({
      x: inside.point.x / width, y: inside.point.y / height,
      box: { left: box.x / width, top: box.y / height, width: box.width / width, height: box.height / height },
      person: merged.chosen[at]!.person >= 0.4,
      alpha, picture: thingPicture(frame, alpha, box),
    });
  }
  return { width, height, things };
}
