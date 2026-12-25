import type { Compositor } from '@/engine/Compositor';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { SubjectBackgroundSource } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import type { SubjectCutoutRefusalReason } from '@/lib/marketplace/busySceneCutout';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { srgbToLinear } from '@/lib/color/color';
import { createSubjectSelection } from '@/lib/selection/subjectSelection';
import type { Document } from '@/model/Document';
import type { Selection } from '@/model/Selection';

import { edgeFromPhoto, type LinearColor } from './inFrontEdge';

/** Long side of the picture a press is looked at in. */
const SAMPLE_EDGE = 1024;

interface Point { readonly x: number; readonly y: number }

/** The subject of a picture that need not be the open one, found on this device as Select Subject finds it; `pressed` says which, where there are several. */
async function subjectOf(picture: Document, pressed: Point | null, renderer: Compositor, signal: AbortSignal): Promise<{ readonly selection: Selection | null; readonly face: number }> {
  const { height, width } = picture, edge = Math.max(width, height);
  const source: SubjectBackgroundSource = { identity: picture, width, height, revision: 0, sourceTier: 'S0' };
  const sample = (longest: number) => signal.aborted ? Promise.resolve(null) : renderer.captureCompositeSampleAsync(picture, longest, signal);
  let found: Selection | null = null, face = 0;
  const finder = createSubjectSelection({
    read: () => signal.aborted ? null : source,
    capture: () => renderer.captureCompositeSample(picture, edge).data,
    captureAsync: async () => (await sample(edge))?.data ?? null,
    capturePreview: () => renderer.captureCompositeSample(picture, 1500),
    capturePreviewAsync: () => sample(1500),
    refineFullFromSource: (_source, seed, grid) => renderer.refineSubjectCutoutGpu(picture, seed, grid, signal),
    // A large picture is looked at small: `working` has the size of `rgba`, not the picture's. The press is told as a share of it.
    cutout: async (working, rgba) => {
      const { runSubjectCutoutWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
      let refusalReason: SubjectCutoutRefusalReason | null = null;
      const outcome = await runSubjectCutoutWorker({ width: working.width, height: working.height, rgba, documentId: picture.id, ...(pressed ? { hint: { point: { x: pressed.x / width, y: pressed.y / height } } } : {}) }, signal, (seen) => { face = seen ? seen.grid.reduce((sum, cell) => sum + cell, 0) / (seen.preprocess.resizedWidth * seen.preprocess.resizedHeight) : 0; }, (reason) => { refusalReason = reason; }, undefined, undefined, true);
      return outcome ?? (refusalReason ? { alpha: null, refusalReason } : null);
    },
    fitEdge: async (_source, subject) => {
      const outline = await import('@/lib/selection/hardCutoutEdge').catch(() => null);
      return outline?.hasHardOutline(subject, width, height) ? outline.fitHardCutoutEdge(subject, renderer.captureCompositeSample(picture, edge)) : subject;
    },
    publish: (_source, selection) => { found = selection; return true; },
    // Nothing found is no refusal here: the press is looked at by itself next.
    notify: () => undefined,
  });
  try { await finder.select('subject', 'replace', signal); } finally { finder.dispose(); }
  return { selection: found, face };
}

/** The part of a subject that was pressed, so somebody standing apart from it stays behind. */
function partAt({ data, height, width }: Pick<Selection, 'data' | 'height' | 'width'>, { x, y }: Point): Float32Array | null {
  const solid = Uint8Array.from(data, (value) => (value >= 0.5 ? 1 : 0));
  const { components, labels } = labelComponents(solid, width, height);
  const pressed = labels[Math.floor(y) * width + Math.floor(x)]!;
  if (!pressed) return null;
  if (components.length === 1) return data;
  // Soft edge pixels carry no label; those round another part go with it.
  const part = data.slice(), rim = Math.max(2, Math.round(Math.max(width, height) * 0.004));
  for (const { box, id } of components) {
    if (id === pressed) continue;
    for (let py = Math.max(0, box.y - rim); py < Math.min(height, box.y + box.height + rim); py += 1) {
      for (let px = Math.max(0, box.x - rim); px < Math.min(width, box.x + box.width + rim); px += 1) {
        const at = py * width + px;
        if (labels[at] !== pressed && (labels[at] === id || part[at]! < 0.5)) part[at] = 0;
      }
    }
  }
  return part;
}

/** Colours alone mark a shaded wall only in part, and end just short of the photo's edge. */
function reachesSides(part: Float32Array, width: number, height: number, sides: number): boolean {
  const margin = Math.ceil(Math.max(width, height) * 0.02);
  let top = false, bottom = false, left = false, right = false;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (part[y * width + x]! < 0.5) continue;
      top ||= y < margin; bottom ||= y >= height - margin; left ||= x < margin; right ||= x >= width - margin;
    }
  }
  return Number(top) + Number(bottom) + Number(left) + Number(right) >= sides;
}

/** A person in a long coat covers this many times their face; a small face in a landscape does not make the landscape a person. */
const PERSON_TO_FACE = 120;

function isPerson(part: Float32Array, face: number): boolean {
  let area = 0;
  for (let i = 0; i < part.length; i += 1) if (part[i]! >= 0.5) area += 1;
  return area <= part.length * face * PERSON_TO_FACE;
}

/** Share of what the finder marked that must lie in the person for the whole person to stand in front: a face, a sleeve. */
const PART_OF_PERSON = 0.85;

function shareInside(part: Float32Array, whole: Float32Array): number {
  let area = 0, inside = 0;
  for (let i = 0; i < part.length; i += 1) if (part[i]! >= 0.5) { area += 1; if (whole[i]! >= 0.5) inside += 1; }
  return area ? inside / area : 0;
}

/** The mean colour a layer covers with, or null when it covers nothing. */
function colorOf(document: Document, layerId: string, renderer: Compositor): LinearColor | null {
  const alone = document.layers.filter((layer) => layer.id === layerId).map((layer) => ({ ...layer, parentId: null, clipToBelow: false }));
  const { data } = renderer.captureCompositeSample({ ...document, selection: null, revision: nextTransientRenderRevision(document.revision), layers: alone }, 512);
  const sum = [0, 0, 0];
  let covered = 0;
  for (let p = 0; p < data.length; p += 4) {
    if (data[p + 3]! < 230) continue;
    covered += 1;
    for (let c = 0; c < 3; c += 1) sum[c]! += srgbToLinear(data[p + c]! / 255);
  }
  return covered ? [sum[0]! / covered, sum[1]! / covered, sum[2]! / covered] : null;
}

export interface ThingUnderPress {
  /** As large as the photo and 0 to 1, or null when nothing stands there. */
  readonly inFront: Float32Array | null;
  /** Whether the object finder looked. A download helps unless this device cannot run it. */
  readonly finder: 'used' | 'cannot-run' | 'not-here' | 'offline' | 'download-failed';
}

export interface FinderDownload { readonly loaded: number; readonly total: number }

/**
 * What stands under a press. It is looked for in the picture without the layer, which may lie over it: first with the
 * object finder where this device has it (or the person has just said yes to its download), then as the photo's subject,
 * then, with `guess`, by what is round the press. Its outline is then read from the photo itself.
 */
export async function thingUnderPress(
  document: Document, layerId: string, point: Point, renderer: Compositor, signal: AbortSignal,
  { guess = false, onDownload }: { readonly guess?: boolean; readonly onDownload?: (progress: FinderDownload) => void } = {},
): Promise<ThingUnderPress> {
  const { height, width } = document;
  const picture: Document = {
    ...document, selection: null, revision: nextTransientRenderRevision(document.revision),
    layers: document.layers.map((layer) => (layer.id === layerId ? { ...layer, visible: false } : layer)),
  };
  const read = (edge: number) => {
    const { data, ...size } = renderer.captureCompositeSample(picture, edge);
    return { ...size, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  };
  const press = { sampleKey: `${document.id}:${String(document.revision)}:without:${layerId}`, docWidth: width, docHeight: height };
  let finder: ThingUnderPress['finder'] = 'used';
  const none = () => ({ inFront: null, finder });
  const withEdge = async (part: Float32Array): Promise<ThingUnderPress> => {
    const letters = colorOf(document, layerId, renderer);
    return { inFront: await edgeFromPhoto(part, read(Math.max(width, height)), letters, signal), finder };
  };

  const [{ promptMaskTouchesBackground }, { selectAskObject }] = await Promise.all([
    import('@/lib/segmentation/sam2MaskSelection'), import('@/ui/canvas/segmentation-lazy/askObjectSelector'),
  ]);
  // The selector's worker knows whether the finder is here; without the person's yes it never downloads it.
  const answer = await selectAskObject({
    ...press, read: () => read(SAMPLE_EDGE), readAt: read, points: [point], mode: 'click', signal, ...(onDownload ? { onProgress: onDownload } : {}),
  });
  if (signal.aborted) return none();
  let marked: Float32Array | null = null;
  if (answer.ok) marked = promptMaskTouchesBackground(answer.mask, width, height) ? null : partAt({ data: answer.mask, height, width }, point);
  // Offline is said only where the browser says so too; a server that does not answer is a failed download.
  else if (answer.reason === 'offline' || answer.reason === 'download-failed') finder = answer.reason === 'offline' && !navigator.onLine ? 'offline' : 'download-failed';
  // Cancelled without this press being stopped: the person said Not Now to the question before.
  else finder = answer.reason === 'not-allowed' || answer.reason === 'cancelled' ? 'not-here' : 'cannot-run';

  const whole = await subjectOf(picture, null, renderer, signal);
  if (signal.aborted) return none();
  const subject = whole.selection && partAt(whole.selection, point), person = subject && isPerson(subject, whole.face);
  // A press on a face or a sleeve means the person, hair and all; the finder answers it with the face.
  if (marked) return withEdge(person && shareInside(marked, subject) >= PART_OF_PERSON ? subject : marked);
  if (subject && (person || !reachesSides(subject, width, height, 2))) return withEdge(subject);
  // What is left is a guess that takes a patch of sand or wall as readily as a thing, so the finder is offered before it.
  if (finder === 'used' || (finder !== 'cannot-run' && !guess)) return none();
  const near = await subjectOf(picture, point, renderer, signal);
  if (signal.aborted) return none();
  const nearby = near.selection && partAt(near.selection, point);
  if (nearby && (isPerson(nearby, near.face) || !reachesSides(nearby, width, height, 2))) return withEdge(nearby);
  const { runPointObjectWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
  const quick = await runPointObjectWorker({ ...press, docX: point.x, docY: point.y, documentId: document.id, preferWholeSubject: true, excludePeople: false }, () => read(SAMPLE_EDGE), signal);
  // A rough spot round the press is no thing, and neither is the wall or the floor.
  const part = quick?.mask && !quick.fellBack ? partAt({ data: quick.mask, height, width }, point) : null;
  return part && !reachesSides(part, width, height, 2) ? withEdge(part) : none();
}
