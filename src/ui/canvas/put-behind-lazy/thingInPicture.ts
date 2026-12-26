import type { SubjectCutoutGrid } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutGrid';
import type { SubjectBackgroundSource } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import type { SubjectCutoutRefusalReason } from '@/lib/marketplace/busySceneCutout';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import type { SubjectFinishPorts } from '@/lib/selection/subjectFinish';
import { createSubjectSelection } from '@/lib/selection/subjectSelection';
import type { Selection } from '@/model/Selection';

/** Long side of the picture a press is looked at in. */
export const SAMPLE_EDGE = 1024;
/** Long side of the grid used for connected-component selection so 24 MP never stalls the main thread. */
const PART_GRID = 512;

export interface PressPoint { readonly x: number; readonly y: number }
interface Sample { readonly width: number; readonly height: number; readonly data: Uint8Array }

/** Compact coarse in-front matte (top-down rows, 0..255) shown at once while full-size finishing runs. */
export interface CoarseMask {
  readonly width: number;
  readonly height: number;
  readonly alpha: Uint8Array;
}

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

/** Whether the object finder looked. A download helps unless this device cannot run it. */
export type FinderUse = 'used' | 'cannot-run' | 'not-here' | 'offline' | 'download-failed';
export interface FinderDownload { readonly loaded: number; readonly total: number }

interface Subject { readonly selection: Selection | null; readonly face: number; readonly finished: boolean }

/** Isolates the connected component under `point` on a working byte matte at <= `PART_GRID` resolution (< 2 ms). */
function partAtWorking(working: CoarseMask, point: PressPoint, docWidth: number, docHeight: number): CoarseMask | null {
  const { width, height, alpha } = working;
  const wx = Math.min(width - 1, Math.max(0, Math.floor((point.x * width) / docWidth)));
  const wy = Math.min(height - 1, Math.max(0, Math.floor((point.y * height) / docHeight)));
  if (alpha[wy * width + wx]! < 128) return null;
  const scale = Math.min(1, PART_GRID / Math.max(width, height));
  const gw = Math.max(1, Math.round(width * scale)), gh = Math.max(1, Math.round(height * scale));
  const solid = new Uint8Array(gw * gh);
  if (gw === width && gh === height) {
    for (let i = 0; i < alpha.length; i += 1) if (alpha[i]! >= 128) solid[i] = 1;
  } else {
    for (let gy = 0; gy < gh; gy += 1) {
      const sy = Math.min(height - 1, Math.floor(((gy + 0.5) * height) / gh)) * width;
      const row = gy * gw;
      for (let gx = 0; gx < gw; gx += 1) {
        if (alpha[sy + Math.min(width - 1, Math.floor(((gx + 0.5) * width) / gw))]! >= 128) solid[row + gx] = 1;
      }
    }
  }
  const { components, labels } = labelComponents(solid, gw, gh);
  const gx0 = Math.min(gw - 1, Math.max(0, Math.floor((point.x * gw) / docWidth)));
  const gy0 = Math.min(gh - 1, Math.max(0, Math.floor((point.y * gh) / docHeight)));
  const pressed = labels[gy0 * gw + gx0]!;
  if (!pressed) return null;
  if (components.length === 1) return working;
  const out = alpha.slice();
  const rim = Math.max(2, Math.round(Math.max(width, height) * 0.004));
  for (const { box, id } of components) {
    if (id === pressed) continue;
    const x0 = Math.max(0, Math.floor((box.x * width) / gw) - rim);
    const y0 = Math.max(0, Math.floor((box.y * height) / gh) - rim);
    const x1 = Math.min(width, Math.ceil(((box.x + box.width) * width) / gw) + rim);
    const y1 = Math.min(height, Math.ceil(((box.y + box.height) * height) / gh) + rim);
    for (let ry = y0; ry < y1; ry += 1) {
      const gRow = Math.min(gh - 1, Math.floor(((ry + 0.5) * gh) / height)) * gw;
      const row = ry * width;
      for (let rx = x0; rx < x1; rx += 1) {
        const lbl = labels[gRow + Math.min(gw - 1, Math.floor(((rx + 0.5) * gw) / width))]!;
        if (lbl !== pressed && (lbl === id || out[row + rx]! < 128)) out[row + rx] = 0;
      }
    }
  }
  return { width, height, alpha: out };
}

/** Downsamples a float mask to a compact byte `CoarseMask` (<= `PART_GRID` long edge) for instant preview. */
function floatToCoarse(mask: Float32Array, width: number, height: number): CoarseMask {
  const scale = Math.min(1, PART_GRID / Math.max(width, height));
  const gw = Math.max(1, Math.round(width * scale)), gh = Math.max(1, Math.round(height * scale));
  const alpha = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy += 1) {
    const sy = Math.min(height - 1, Math.floor(((gy + 0.5) * height) / gh)) * width;
    const row = gy * gw;
    for (let gx = 0; gx < gw; gx += 1) {
      alpha[row + gx] = Math.round(Math.max(0, Math.min(1, mask[sy + Math.min(width - 1, Math.floor(((gx + 0.5) * width) / gw))]!)) * 255);
    }
  }
  return { width: gw, height: gh, alpha };
}

/** Ports for `finishFoundSubject` / `cutThingUnderClick` on a `PressedPicture`. Reuses a cached 1500 px preview when given. */
export function finishPortsFor(
  picture: PressedPicture,
  signal: AbortSignal,
  readPreview?: () => Promise<Sample | null>,
): SubjectFinishPorts {
  const { width, height } = picture, edge = Math.max(width, height);
  const sample = (longest: number) => (signal.aborted ? Promise.resolve(null) : picture.readAsync(longest, signal));
  return {
    preview: async () => {
      if (signal.aborted) return null;
      const small = readPreview ? await readPreview() : await sample(1500);
      return small ? { width: small.width, height: small.height, data: small.data.slice() } : null;
    },
    full: () => sample(edge),
    refine: (seed, grid) => (signal.aborted ? Promise.resolve(null) : picture.refine(seed, grid, signal)),
  };
}

/** Working mattes already produced during `lookAhead`, so a press shows the coarse mask at once before `finish` settles. */
const workingAhead = new WeakMap<PressedPicture, CoarseMask>();
const workingListeners = new WeakMap<PressedPicture, Set<(working: CoarseMask) => void>>();

function notifyWorking(picture: PressedPicture, working: CoarseMask): void {
  workingAhead.set(picture, working);
  const listeners = workingListeners.get(picture);
  if (!listeners) return;
  for (const listener of [...listeners]) listener(working);
}

/** Resolves `promise` or returns `fallback` at once if `signal` aborts. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal, fallback: T): Promise<T> {
  if (signal.aborted) return Promise.resolve(fallback);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => resolve(fallback);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
      (error) => { signal.removeEventListener('abort', onAbort); reject(error); },
    );
  });
}

/** The subject of a picture, found on this device as Select Subject finds it; `pressed` says which, where there are several. */
async function subjectOf(
  picture: PressedPicture,
  pressed: PressPoint | null,
  signal: AbortSignal,
  onWorking?: (working: CoarseMask) => void,
): Promise<Subject> {
  const { height, width } = picture, edge = Math.max(width, height);
  const versionKey = `${picture.sampleKey}:${pressed ? `${Math.round(pressed.x)},${Math.round(pressed.y)}` : 'whole'}`;
  const source: SubjectBackgroundSource = { identity: picture, width, height, revision: 0, sourceTier: 'S0', versionKey, cacheScope: picture };
  const sample = (longest: number) => (signal.aborted ? Promise.resolve(null) : picture.readAsync(longest, signal));
  // Cache the 1500 px preview for this call so `cutout` and `finish` share one GPU readback.
  let cachedPreview: Promise<Sample | null> | null = null;
  const getPreview = () => (cachedPreview ??= sample(1500));
  let found: Selection | null = null, face = 0, finished = false;
  const finder = createSubjectSelection({
    read: () => (signal.aborted ? null : source),
    capture: () => picture.read(edge).data,
    captureAsync: async () => (await sample(edge))?.data ?? null,
    capturePreview: () => picture.read(1500),
    capturePreviewAsync: getPreview,
    refineFullFromSource: (_source, seed, grid) => picture.refine(seed, grid, signal),
    // A large picture is looked at small: `working` has the size of `rgba`, not the picture's. The press is told as a share of it.
    cutout: async (working, rgba) => {
      const client = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
      let refusalReason: SubjectCutoutRefusalReason | null = null;
      const outcome = await client.runSubjectCutoutWorker(
        { width: working.width, height: working.height, rgba, documentId: picture.id, ...(pressed ? { hint: { point: { x: pressed.x / width, y: pressed.y / height } } } : {}) },
        signal,
        (seen) => { face = seen ? seen.grid.reduce((sum, cell) => sum + cell, 0) / (seen.preprocess.resizedWidth * seen.preprocess.resizedHeight) : 0; },
        (reason) => { refusalReason = reason; },
        undefined,
        undefined,
        true,
      );
      const settled = outcome?.method === 'contrast' && typeof client.surelyWhole === 'function'
        ? await client.surelyWhole(outcome, working, rgba, signal)
        : outcome;
      const alpha = settled && 'alpha' in settled ? settled.alpha : null;
      if (alpha && alpha.length === working.width * working.height) {
        const coarse: CoarseMask = { width: working.width, height: working.height, alpha };
        if (!pressed) notifyWorking(picture, coarse);
        onWorking?.(coarse);
      }
      return settled ?? (refusalReason ? { alpha: null, refusalReason } : null);
    },
    fitEdge: async (_source, subject) => {
      // `fitHardCutoutEdge` only acts on <= 4 MP photos; avoid any synchronous full-frame GPU readback above that.
      if (width * height > 4_000_000) return subject;
      const outline = await import('@/lib/selection/hardCutoutEdge').catch(() => null);
      if (!outline?.hasHardOutline(subject, width, height)) return subject;
      const full = await sample(edge);
      return full ? outline.fitHardCutoutEdge(subject, full) : subject;
    },
    finish: async (_source, candidate, finishSignal) => {
      if (typeof Worker === 'undefined') return candidate;
      const client = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
      if (typeof client.runSubjectFinishWorker !== 'function') return candidate;
      const tagged = candidate?.person ? { ...candidate, refinePersonEdge: true } : candidate;
      try {
        const result = await client.runSubjectFinishWorker(tagged, width, height, finishPortsFor(picture, finishSignal, getPreview), finishSignal);
        if (result) finished = true;
        return result;
      } catch {
        return candidate;
      }
    },
    publish: (_source, selection) => { found = selection; return true; },
    // Nothing found is no refusal here: the press is looked at by itself next.
    notify: () => undefined,
  });
  try { await finder.select('subject', 'replace', signal); } finally { finder.dispose(); }
  return { selection: found, face, finished };
}

const NOBODY: Subject = { selection: null, face: 0, finished: false };
const subjectsAhead = new WeakMap<PressedPicture, Promise<Subject>>();

/** Looks at a picture before its first press, once for all presses on it. Downloads nothing. `signal` ends with the picture. */
export async function lookAhead(picture: PressedPicture, signal: AbortSignal): Promise<void> {
  if (!subjectsAhead.has(picture)) {
    subjectsAhead.set(picture, subjectOf(picture, null, signal).catch(() => NOBODY));
  }
  const { warmAskObjectSelector } = await import('@/ui/canvas/segmentation-lazy/askObjectSelector');
  await warmAskObjectSelector({ sampleKey: picture.sampleKey, read: () => picture.readAsync(SAMPLE_EDGE, signal), signal }).catch(() => false);
}

/** The part of a subject that was pressed, so somebody standing apart from it stays behind. Runs at <= `PART_GRID` so 24 MP never stalls. */
function partAt({ data, height, width }: Pick<Selection, 'data' | 'height' | 'width'>, { x, y }: PressPoint): Float32Array | null {
  const px = Math.min(width - 1, Math.max(0, Math.floor(x)));
  const py = Math.min(height - 1, Math.max(0, Math.floor(y)));
  if (data[py * width + px]! < 0.5) return null;
  const scale = Math.min(1, PART_GRID / Math.max(width, height));
  const gw = Math.max(1, Math.round(width * scale)), gh = Math.max(1, Math.round(height * scale));
  const solid = new Uint8Array(gw * gh);
  if (gw === width && gh === height) {
    for (let i = 0; i < data.length; i += 1) if (data[i]! >= 0.5) solid[i] = 1;
  } else {
    for (let gy = 0; gy < gh; gy += 1) {
      const sy = Math.min(height - 1, Math.floor(((gy + 0.5) * height) / gh)) * width;
      const row = gy * gw;
      for (let gx = 0; gx < gw; gx += 1) {
        if (data[sy + Math.min(width - 1, Math.floor(((gx + 0.5) * width) / gw))]! >= 0.5) solid[row + gx] = 1;
      }
    }
  }
  const { components, labels } = labelComponents(solid, gw, gh);
  const gx0 = Math.min(gw - 1, Math.max(0, Math.floor((x * gw) / width)));
  const gy0 = Math.min(gh - 1, Math.max(0, Math.floor((y * gh) / height)));
  const pressed = labels[gy0 * gw + gx0]!;
  if (!pressed) return null;
  if (components.length === 1) return data;
  // Soft edge pixels carry no label; those round another part go with it.
  const part = data.slice(), rim = Math.max(2, Math.round(Math.max(width, height) * 0.004));
  for (const { box, id } of components) {
    if (id === pressed) continue;
    const x0 = Math.max(0, Math.floor((box.x * width) / gw) - rim);
    const y0 = Math.max(0, Math.floor((box.y * height) / gh) - rim);
    const x1 = Math.min(width, Math.ceil(((box.x + box.width) * width) / gw) + rim);
    const y1 = Math.min(height, Math.ceil(((box.y + box.height) * height) / gh) + rim);
    for (let ry = y0; ry < y1; ry += 1) {
      const gRow = Math.min(gh - 1, Math.floor(((ry + 0.5) * gh) / height)) * gw;
      const row = ry * width;
      for (let rx = x0; rx < x1; rx += 1) {
        const lbl = labels[gRow + Math.min(gw - 1, Math.floor(((rx + 0.5) * gw) / width))]!;
        if (lbl !== pressed && (lbl === id || part[row + rx]! < 0.5)) part[row + rx] = 0;
      }
    }
  }
  return part;
}

/** Colours alone mark a shaded wall only in part, and end just short of the photo's edge. */
function reachesSides(part: Float32Array, width: number, height: number, sides: number): boolean {
  const margin = Math.ceil(Math.max(width, height) * 0.02);
  const step = Math.max(1, Math.floor(Math.max(width, height) / PART_GRID));
  let top = false, bottom = false, left = false, right = false;
  for (let y = 0; y < height; y += step) {
    const row = y * width;
    for (let x = 0; x < width; x += step) {
      if (part[row + x]! < 0.5) continue;
      top ||= y < margin; bottom ||= y >= height - margin; left ||= x < margin; right ||= x >= width - margin;
    }
  }
  return Number(top) + Number(bottom) + Number(left) + Number(right) >= sides;
}

/** A person in a long coat covers this many times their face; a small face in a landscape does not make the landscape a person. */
const PERSON_TO_FACE = 120;

function isPerson(part: Float32Array, face: number): boolean {
  const step = Math.max(1, Math.floor(part.length / 250_000));
  let area = 0, total = 0;
  for (let i = 0; i < part.length; i += step) {
    total += 1;
    if (part[i]! >= 0.5) area += 1;
  }
  return area <= total * face * PERSON_TO_FACE;
}

/** Share of what the finder marked that must lie in the person for the whole person to be meant: a face, a sleeve. */
const PART_OF_PERSON = 0.85;

export function shareInside(part: Float32Array, whole: Float32Array): number {
  const step = Math.max(1, Math.floor(part.length / 250_000));
  let area = 0, inside = 0;
  for (let i = 0; i < part.length; i += step) if (part[i]! >= 0.5) { area += 1; if (whole[i]! >= 0.5) inside += 1; }
  return area ? inside / area : 0;
}

/** Edge-bounded on-device click finder (`cutThingUnderClick`), used before offering a model download. */
async function edgeBoundedAt(picture: PressedPicture, point: PressPoint, signal: AbortSignal): Promise<Float32Array | null> {
  if (typeof Worker === 'undefined') return null;
  const client = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
  if (typeof client.runThingUnderClickWorker !== 'function') return null;
  const { width, height } = picture;
  const found = await client.runThingUnderClickWorker(
    point.x / width,
    point.y / height,
    false,
    width,
    height,
    finishPortsFor(picture, signal),
    signal,
  ).catch(() => null);
  if (!found || signal.aborted || found.thing.length !== width * height) return null;
  const data = new Float32Array(found.thing.length);
  for (let i = 0; i < data.length; i += 1) data[i] = found.thing[i]! / 255;
  const clicked = partAt({ data, width, height }, point);
  return clicked && !reachesSides(clicked, width, height, 2) ? clicked : null;
}

/**
 * What stands under a press, as large as the picture and 0 to 1; null when nothing stands there.
 * It is looked for with the object finder where this device has it (or the person has just said yes to its download),
 * then as the picture's subject, then an edge-bounded object under the press, then, with `guess`, by what is round the press.
 * `onCoarse` is called as soon as a fast working mask covering the press is available, before full-size finishing completes.
 * `finished` is true when full-size finishing (`finishFoundSubject`) already ran in the worker.
 */
export async function thingInPicture(
  picture: PressedPicture, point: PressPoint, signal: AbortSignal,
  { guess = false, onDownload, part = false, onCoarse }: {
    readonly guess?: boolean;
    readonly onDownload?: (progress: FinderDownload) => void;
    readonly part?: boolean;
    readonly onCoarse?: (coarse: CoarseMask) => void;
  } = {},
): Promise<{ readonly thing: Float32Array | null; readonly finder: FinderUse; readonly byFinder: boolean; readonly finished: boolean }> {
  const { height, sampleKey, width } = picture;
  let finder: FinderUse = 'used';
  let emittedCoarse = false;
  const emitCoarseFromWorking = (working: CoarseMask) => {
    if (!onCoarse || emittedCoarse || signal.aborted) return;
    const piece = partAtWorking(working, point, width, height);
    if (!piece) return;
    emittedCoarse = true;
    onCoarse(piece);
  };
  const emitCoarseFromFloat = (mask: Float32Array) => {
    if (!onCoarse || emittedCoarse || signal.aborted) return;
    emittedCoarse = true;
    onCoarse(floatToCoarse(mask, width, height));
  };
  const answered = (thing: Float32Array | null, byFinder = false, finished = false) => ({ thing, finder, byFinder, finished });

  // Subscribe to the working matte from lookAhead so the coarse preview appears immediately when the user clicks.
  let unsubWorking: (() => void) | null = null;
  if (!part && onCoarse) {
    const existing = workingAhead.get(picture);
    if (existing) {
      emitCoarseFromWorking(existing);
    } else {
      let set = workingListeners.get(picture);
      if (!set) { set = new Set(); workingListeners.set(picture, set); }
      set.add(emitCoarseFromWorking);
      unsubWorking = () => { set?.delete(emitCoarseFromWorking); };
    }
  }

  try {
    const [{ promptMaskTouchesBackground }, { selectAskObject }] = await Promise.all([
      import('@/lib/segmentation/sam2MaskSelection'), import('@/ui/canvas/segmentation-lazy/askObjectSelector'),
    ]);
    // The selector's worker knows whether the finder is here; without the person's yes it never downloads it.
    const answer = await selectAskObject({
      sampleKey, docWidth: width, docHeight: height, read: () => picture.readAsync(SAMPLE_EDGE, signal), readAt: (edge) => picture.readAsync(edge, signal), points: [point], mode: part ? 'part' : 'click', signal,
      ...(onDownload ? { onProgress: onDownload } : {}),
    });
    if (signal.aborted) return answered(null);
    let marked: Float32Array | null = null;
    if (answer.ok) {
      marked = promptMaskTouchesBackground(answer.mask, width, height) ? null : partAt({ data: answer.mask, height, width }, point);
      if (marked) emitCoarseFromFloat(marked);
    }
    // Offline is said only where the browser says so too; a server that does not answer is a failed download.
    else if (answer.reason === 'offline' || answer.reason === 'download-failed') finder = answer.reason === 'offline' && !navigator.onLine ? 'offline' : 'download-failed';
    // Cancelled without this press being stopped: the person said Not Now to the question before.
    else if (answer.reason === 'not-allowed' || answer.reason === 'cancelled') finder = 'not-here';
    // 'no-object': it looked and saw bare wall or table, which a guess would take for a thing.
    else if (answer.reason !== 'no-object') finder = 'cannot-run';

    const ahead = subjectsAhead.get(picture);
    const whole = part
      ? NOBODY
      : ahead
        ? await untilAborted(ahead, signal, NOBODY)
        : await subjectOf(picture, null, signal, emitCoarseFromWorking);
    if (signal.aborted) return answered(null);
    const subject = whole.selection && partAt(whole.selection, point), person = subject && isPerson(subject, whole.face);
    // A press on a face or a sleeve means the person, hair and all; the finder answers it with the face.
    if (marked) return person && shareInside(marked, subject) >= PART_OF_PERSON ? answered(subject, false, whole.finished) : answered(marked, true, false);
    if (subject && (person || !reachesSides(subject, width, height, 2))) return answered(subject, false, whole.finished);

    // Secondary edge-bounded object (e.g. a mug, basket or potted plant beside the main subject), on-device with no download.
    if (!part && finder !== 'used') {
      const clicked = await edgeBoundedAt(picture, point, signal);
      if (signal.aborted) return answered(null);
      if (clicked) return answered(clicked, false, true);
    }

    // What is left is a guess that takes a patch of sand or wall as readily as a thing, so the finder is offered before it.
    if (finder === 'used' || (finder !== 'cannot-run' && !guess)) return answered(null);
    const near = part ? NOBODY : await subjectOf(picture, point, signal, emitCoarseFromWorking);
    if (signal.aborted) return answered(null);
    const nearby = near.selection && partAt(near.selection, point);
    if (nearby && (isPerson(nearby, near.face) || !reachesSides(nearby, width, height, 2))) return answered(nearby, false, near.finished);
    const { runPointObjectWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
    const quick = await runPointObjectWorker({
      sampleKey, docWidth: width, docHeight: height, docX: point.x, docY: point.y, documentId: picture.id, preferWholeSubject: !part, excludePeople: false,
    }, () => picture.readAsync(SAMPLE_EDGE, signal), signal);
    // A rough spot round the press is no thing, and neither is the wall or the floor.
    const spot = quick?.mask && !quick.fellBack ? partAt({ data: quick.mask, height, width }, point) : null;
    const valid = spot && !reachesSides(spot, width, height, 2) ? spot : null;
    if (valid) emitCoarseFromFloat(valid);
    return answered(valid, false, false);
  } finally {
    unsubWorking?.();
  }
}
