import type { SubjectCutoutGrid } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutGrid';
import type { SubjectBackgroundCutoutResult, SubjectBackgroundSource } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import type { SubjectCutoutRefusalReason } from '@/lib/marketplace/busySceneCutout';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { createSubjectSelection } from '@/lib/selection/subjectSelection';
import type { HairMap } from '@/lib/selection/hairMap';
import type { Selection } from '@/model/Selection';

/** Long side of the picture a press is looked at in. */
export const SAMPLE_EDGE = 1024;

export interface PressPoint { readonly x: number; readonly y: number }
interface Sample { readonly width: number; readonly height: number; readonly data: Uint8Array }

/** A picture something is looked for in. It need not be the open photo, nor be on any canvas. */
export interface PressedPicture {
  readonly id: string;
  /** Names the picture as it is now: what the finders have read of it is kept under this name. */
  readonly sampleKey: string;
  readonly width: number;
  readonly height: number;
  /** The picture, at most `longest` on its long side. */
  readonly read: (longest: number) => Sample;
  readonly readAsync: (longest: number, signal: AbortSignal) => Promise<Sample | null>;
  /** The subject at the picture's own size, from its small outline `seed`. */
  readonly refine: (seed: Uint8Array, grid: SubjectCutoutGrid, signal: AbortSignal) => Promise<Uint8Array | null>;
}

/** What is known of a thing before its outline is read at the picture's own size: 0 to 1, from the top row down. */
export interface CoarseThing { readonly width: number; readonly height: number; readonly data: Float32Array }

/** Whether the object finder looked. A download helps unless this device cannot run it. */
export type FinderUse = 'used' | 'cannot-run' | 'not-here' | 'offline' | 'download-failed';
export interface FinderDownload { readonly loaded: number; readonly total: number }

interface Subject { readonly selection: Selection | null; readonly face: number; readonly hair: HairMap | null }
type OnCoarse = (subject: CoarseThing, face: number) => void;

/** Above this the parts of a mask are told apart, and its area is counted, on a grid: the page must not stand still. */
const LARGE = 4_000_000;
const PART_GRID = 1024;

/**
 * The subject of a picture, found on this device as Select Subject finds it; `pressed` says which, where there are several.
 * With `asksFinder` the object finder of Select Subject is asked too, but only where it lies on this device already: a press
 * has its own question before its own finder's download, and a second one never follows it.
 */
export async function findSubjectInPicture(picture: PressedPicture, pressed: PressPoint | null, signal: AbortSignal, onCoarse?: OnCoarse, asksFinder = false): Promise<Subject> {
  const { height, width } = picture, edge = Math.max(width, height);
  const source: SubjectBackgroundSource = { identity: picture, width, height, revision: 0, sourceTier: 'S0' };
  const sample = (longest: number) => signal.aborted ? Promise.resolve(null) : picture.readAsync(longest, signal);
  let found: Selection | null = null, face = 0, hair: HairMap | null = null;
  const finder = createSubjectSelection({
    read: () => signal.aborted ? null : source,
    capture: () => picture.read(edge).data,
    captureAsync: async () => (await sample(edge))?.data ?? null,
    capturePreview: () => picture.read(1500),
    capturePreviewAsync: () => sample(1500),
    refineFullFromSource: (_source, seed, grid) => picture.refine(seed, grid, signal),
    // A large picture is looked at small: `working` has the size of `rgba`, not the picture's. The press is told as a share of it.
    cutout: async (working, rgba) => {
      const computeQuick = async (): Promise<SubjectBackgroundCutoutResult | null> => {
        const { runSubjectCutoutWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
        let refusalReason: SubjectCutoutRefusalReason | null = null;
        const quick = await runSubjectCutoutWorker({ width: working.width, height: working.height, rgba, documentId: picture.id, ...(pressed ? { hint: { point: { x: pressed.x / width, y: pressed.y / height } } } : {}) }, signal, (seen) => { hair = seen?.hair ?? null; face = seen ? seen.grid.reduce((sum, cell) => sum + cell, 0) / (seen.preprocess.resizedWidth * seen.preprocess.resizedHeight) : 0; }, (reason) => { refusalReason = reason; }, undefined, undefined, true);
        return quick ?? (refusalReason ? { alpha: null, refusalReason } : null);
      };
      const outcome = asksFinder && !pressed
        ? await (await import('@/ui/canvas/cutout-finder/subjectObjectFinder')).computeSubjectCutoutWithFinder(working, rgba, picture.id, signal, { computeQuick, isModelAllowed: () => false })
        : await computeQuick();
      if (outcome?.alpha && onCoarse) onCoarse({ width: working.width, height: working.height, data: Float32Array.from(outcome.alpha, (value) => value / 255) }, face);
      return outcome;
    },
    fitEdge: async (_source, subject) => {
      // Larger ones it gives back as they are.
      if (width * height > LARGE) return subject;
      const outline = await import('@/lib/selection/hardCutoutEdge').catch(() => null);
      return outline?.hasHardOutline(subject, width, height) ? outline.fitHardCutoutEdge(subject, picture.read(edge)) : subject;
    },
    // Without the last look a lamp before a plain wall is no subject, a shoe loses its white sole and a dog keeps sand behind its back.
    // For a pressed one, run it only when the clicked candidate is already a bounded non-person object, and never let it swap away from the pressed spot.
    finish: async (_source, subject, finishing) => {
      if (subject?.person) return subject;
      const pressAt = pressed ? Math.max(0, Math.min(height - 1, Math.floor(pressed.y))) * width + Math.max(0, Math.min(width - 1, Math.floor(pressed.x))) : -1;
      if (pressed && (!subject || subject.alpha[pressAt]! < 128 || reachesSides(subject.alpha, width, height, 2, 128))) return subject;
      const { finishSubject } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
      const finished = await finishSubject(subject, width, height, { preview: () => sample(1500), full: () => sample(edge), refine: (seed, grid) => picture.refine(seed, grid, finishing) }, finishing);
      if (pressed && subject && (!finished || finished.alpha[pressAt]! < 128 || reachesSides(finished.alpha, width, height, 2, 128))) return subject;
      return finished;
    },
    publish: (_source, selection) => { found = selection; return true; },
    // Nothing found is no refusal here: the press is looked at by itself next.
    notify: () => undefined,
  });
  try { await finder.select('subject', 'replace', signal); } finally { finder.dispose(); }
  return { selection: found, face, hair };
}

const NOBODY: Subject = { selection: null, face: 0, hair: null };
interface Ahead { readonly subject: Promise<Subject>; readonly coarse: Promise<Parameters<OnCoarse> | null> }
const subjectsAhead = new WeakMap<PressedPicture, Ahead>();

/** Looks at a picture before its first press, once for all presses on it. Downloads nothing. `signal` ends with the picture. */
export async function lookAhead(picture: PressedPicture, signal: AbortSignal): Promise<void> {
  let tell: (coarse: Parameters<OnCoarse> | null) => void = () => undefined;
  const coarse = new Promise<Parameters<OnCoarse> | null>((resolve) => { tell = resolve; });
  const subject = findSubjectInPicture(picture, null, signal, (...seen) => tell(seen), true).catch(() => NOBODY).finally(() => tell(null));
  subjectsAhead.set(picture, { subject, coarse });
  const { warmAskObjectSelector } = await import('@/ui/canvas/segmentation-lazy/askObjectSelector');
  await warmAskObjectSelector({ sampleKey: picture.sampleKey, read: () => picture.readAsync(SAMPLE_EDGE, signal), signal }).catch(() => false);
}

/** The part of a subject that was pressed, so somebody standing apart from it stays behind. */
function partAt({ data, height, width }: Pick<Selection, 'data' | 'height' | 'width'>, { x, y }: PressPoint): Float32Array | null {
  const scale = width * height > LARGE ? PART_GRID / Math.max(width, height) : 1, gw = Math.round(width * scale), gh = Math.round(height * scale);
  const column = Int32Array.from({ length: width }, (_, px) => Math.min(gw - 1, Math.floor(px * scale))), row = (py: number) => Math.min(gh - 1, Math.floor(py * scale)) * gw;
  const solid = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy += 1) for (let gx = 0; gx < gw; gx += 1) {
    if (data[Math.min(height - 1, Math.floor((gy + 0.5) / scale)) * width + Math.min(width - 1, Math.floor((gx + 0.5) / scale))]! >= 0.5) solid[gy * gw + gx] = 1;
  }
  const { components, labels } = labelComponents(solid, gw, gh);
  const pressed = labels[row(Math.floor(y)) + column[Math.floor(x)]!]!;
  if (!pressed) return null;
  if (components.length === 1) return data;
  // Soft edge pixels carry no label; those round another part go with it.
  const part = data.slice(), rim = Math.max(2, Math.round(Math.max(width, height) * 0.004));
  for (const { box, id } of components) {
    if (id === pressed) continue;
    const right = Math.min(width, Math.ceil((box.x + box.width) / scale) + rim), foot = Math.min(height, Math.ceil((box.y + box.height) / scale) + rim);
    for (let py = Math.max(0, Math.floor(box.y / scale) - rim); py < foot; py += 1) {
      for (let px = Math.max(0, Math.floor(box.x / scale) - rim); px < right; px += 1) {
        const at = py * width + px, label = labels[row(py) + column[px]!];
        if (label !== pressed && (label === id || part[at]! < 0.5)) part[at] = 0;
      }
    }
  }
  return part;
}

/** Every how many pixels a mask is looked at where only its place or its area is asked for. */
const strideOf = (pixels: number): number => (pixels > LARGE ? Math.ceil(Math.sqrt(pixels / 1_000_000)) : 1);

/** Colours alone mark a shaded wall only in part, and end just short of the photo's edge. */
export function reachesSides(part: Float32Array | Uint8Array, width: number, height: number, sides: number, min = 0.5): boolean {
  const margin = Math.ceil(Math.max(width, height) * 0.02);
  const stride = strideOf(part.length);
  let top = false, bottom = false, left = false, right = false;
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      if (part[y * width + x]! < min) continue;
      top ||= y < margin; bottom ||= y >= height - margin; left ||= x < margin; right ||= x >= width - margin;
    }
  }
  return Number(top) + Number(bottom) + Number(left) + Number(right) >= sides;
}

/** A person in a long coat covers this many times their face; a small face in a landscape does not make the landscape a person. */
const PERSON_TO_FACE = 120;

function isPerson(part: Float32Array, face: number): boolean {
  const stride = strideOf(part.length);
  let area = 0;
  for (let i = 0; i < part.length; i += stride) if (part[i]! >= 0.5) area += stride;
  return area <= part.length * face * PERSON_TO_FACE;
}

/** Share of what the finder marked that must lie in the person for the whole person to be meant: a face, a sleeve. */
const PART_OF_PERSON = 0.85;

export function shareInside(part: Float32Array, whole: Float32Array): number {
  const stride = strideOf(part.length);
  let area = 0, inside = 0;
  for (let i = 0; i < part.length; i += stride) if (part[i]! >= 0.5) { area += 1; if (whole[i]! >= 0.5) inside += 1; }
  return area ? inside / area : 0;
}

/**
 * What stands under a press, as large as the picture and 0 to 1, with a rough outline; null when nothing stands there.
 * It is looked for with the object finder where this device has it (or the person has just said yes to its download),
 * then as the picture's subject, then, with `guess`, by what is round the press. `part` asks for only what lies right at
 * the press: the plate, not the candle on it. `byFinder`: the finder can read the outline again up close (`refineAskObject`).
 * `isPerson`: it is somebody, hair and all, and `hair` says where that is. `onCoarse` hears once of the subject under the press, before it is read at the picture's own size.
 */
export async function thingInPicture(
  picture: PressedPicture, point: PressPoint, signal: AbortSignal,
  { guess = false, onCoarse, onDownload, part = false }: { readonly guess?: boolean; readonly onCoarse?: (thing: CoarseThing) => void; readonly onDownload?: (progress: FinderDownload) => void; readonly part?: boolean } = {},
): Promise<{ readonly thing: Float32Array | null; readonly finder: FinderUse; readonly byFinder: boolean; readonly isPerson: boolean; readonly hair: HairMap | null }> {
  const { height, sampleKey, width } = picture;
  let finder: FinderUse = 'used';
  const answered = (thing: Float32Array | null, byFinder = false, somebody: Subject | null = null) => ({ thing, finder, byFinder, isPerson: somebody !== null, hair: somebody?.hair ?? null });
  const ahead = part ? undefined : subjectsAhead.get(picture);
  const showCoarse: OnCoarse = ({ data, height: h, width: w }, face) => {
    const small = signal.aborted ? null : partAt({ data, height: h, width: w }, { x: (point.x * w) / width, y: (point.y * h) / height });
    if (small && (isPerson(small, face) || !reachesSides(small, w, h, 2))) onCoarse?.({ width: w, height: h, data: small });
  };
  if (onCoarse) void ahead?.coarse.then((seen) => { if (seen) showCoarse(...seen); });

  const [{ promptMaskTouchesBackground }, { selectAskObject }] = await Promise.all([
    import('@/lib/segmentation/sam2MaskSelection'), import('@/ui/canvas/segmentation-lazy/askObjectSelector'),
  ]);
  // The selector's worker knows whether the finder is here; without the person's yes it never downloads it.
  const answer = await selectAskObject({
    sampleKey, docWidth: width, docHeight: height, read: () => picture.readAsync(SAMPLE_EDGE, signal), readAt: (longest) => picture.readAsync(longest, signal), points: [point], mode: part ? 'part' : 'click', signal,
    ...(onDownload ? { onProgress: onDownload } : {}),
  });
  if (signal.aborted) return answered(null);
  let marked: Float32Array | null = null;
  if (answer.ok) marked = promptMaskTouchesBackground(answer.mask, width, height) ? null : partAt({ data: answer.mask, height, width }, point);
  // Offline is said only where the browser says so too; a server that does not answer is a failed download.
  else if (answer.reason === 'offline' || answer.reason === 'download-failed') finder = answer.reason === 'offline' && !navigator.onLine ? 'offline' : 'download-failed';
  // Cancelled without this press being stopped: the person said Not Now to the question before.
  else if (answer.reason === 'not-allowed' || answer.reason === 'cancelled') finder = 'not-here';
  // 'no-object': it looked and saw bare wall or table, which a guess would take for a thing.
  else if (answer.reason !== 'no-object') finder = 'cannot-run';

  const whole = part ? NOBODY : await (ahead?.subject ?? findSubjectInPicture(picture, null, signal, showCoarse, true));
  if (signal.aborted) return answered(null);
  const subject = whole.selection && partAt(whole.selection, point), person = subject && isPerson(subject, whole.face);
  // A press on a face or a sleeve means the person, hair and all; the finder answers it with the face.
  if (marked) return person && shareInside(marked, subject) >= PART_OF_PERSON ? answered(subject, false, whole) : answered(marked, true);
  if (subject && (person || !reachesSides(subject, width, height, 2))) return answered(subject, false, person ? whole : null);
  // What is left is a guess that takes a patch of sand or wall as readily as a thing, so the finder is offered before it.
  if (finder === 'used' || (finder !== 'cannot-run' && !guess)) return answered(null);
  const near = part ? NOBODY : await findSubjectInPicture(picture, point, signal);
  if (signal.aborted) return answered(null);
  const nearby = near.selection && partAt(near.selection, point);
  if (nearby && (isPerson(nearby, near.face) || !reachesSides(nearby, width, height, 2))) return answered(nearby);
  const { runPointObjectWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
  const quick = await runPointObjectWorker({
    sampleKey, docWidth: width, docHeight: height, docX: point.x, docY: point.y, documentId: picture.id, preferWholeSubject: !part, excludePeople: false,
  }, () => picture.readAsync(SAMPLE_EDGE, signal), signal);
  // A rough spot round the press is no thing, and neither is the wall or the floor.
  const spot = quick?.mask && !quick.fellBack ? partAt({ data: quick.mask, height, width }, point) : null;
  return answered(spot && !reachesSides(spot, width, height, 2) ? spot : null);
}
