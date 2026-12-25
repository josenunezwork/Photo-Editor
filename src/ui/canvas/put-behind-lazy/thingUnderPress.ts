import type { Compositor } from '@/engine/Compositor';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { SubjectBackgroundSource } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import type { SubjectCutoutRefusalReason } from '@/lib/marketplace/busySceneCutout';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { promptObjectModelAllowed } from '@/lib/segmentation/promptObjectModelChoice';
import { createSubjectSelection } from '@/lib/selection/subjectSelection';
import type { Document } from '@/model/Document';
import type { Selection } from '@/model/Selection';

/** Long side of the picture a press is looked at in. */
const SAMPLE_EDGE = 1024;

interface Point { readonly x: number; readonly y: number }

/** The subject of a picture that need not be the open one, found on this device as Select Subject finds it; `pressed` says which, where there are several. */
async function subjectOf(picture: Document, pressed: Point | null, renderer: Compositor, signal: AbortSignal): Promise<Selection | null> {
  const { height, width } = picture, edge = Math.max(width, height);
  const source: SubjectBackgroundSource = { identity: picture, width, height, revision: 0, sourceTier: 'S0' };
  const sample = (longest: number) => signal.aborted ? Promise.resolve(null) : renderer.captureCompositeSampleAsync(picture, longest, signal);
  let found: Selection | null = null;
  const finder = createSubjectSelection({
    read: () => signal.aborted ? null : source,
    capture: () => renderer.captureCompositeSample(picture, edge).data,
    captureAsync: async () => (await sample(edge))?.data ?? null,
    capturePreview: () => renderer.captureCompositeSample(picture, 1500),
    capturePreviewAsync: () => sample(1500),
    refineFullFromSource: (_source, seed, grid) => renderer.refineSubjectCutoutGpu(picture, seed, grid, signal),
    cutout: async (_source, rgba) => {
      const { runSubjectCutoutWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
      let refusalReason: SubjectCutoutRefusalReason | null = null;
      const outcome = await runSubjectCutoutWorker({ width, height, rgba, documentId: picture.id, ...(pressed ? { hint: { point: pressed } } : {}) }, signal, undefined, (reason) => { refusalReason = reason; }, undefined, undefined, true);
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
  return found;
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

/**
 * What stands under a press, as large as the photo and 0 to 1, or null when nothing does. It is looked for in the
 * picture without the layer, which may lie over it: first with the object finder where the person has it, then as the
 * photo's subject, then by the colours round the press.
 */
export async function thingUnderPress(document: Document, layerId: string, point: Point, renderer: Compositor, signal: AbortSignal): Promise<Float32Array | null> {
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

  // What runs out of the photo on several sides is the wall or the floor, and nothing stands behind that.
  const standingAt = async (data: Float32Array, sides?: number) => {
    const { promptMaskTouchesBackground } = await import('@/lib/segmentation/sam2MaskSelection');
    const part = partAt({ data, height, width }, point);
    return part && !promptMaskTouchesBackground(part, width, height, 0.5, sides) ? part : null;
  };

  // The finder's one download is asked for in Ask, where the question has its place, never here.
  if (promptObjectModelAllowed()) {
    const { selectAskObject } = await import('@/ui/canvas/segmentation-lazy/askObjectSelector');
    const answer = await selectAskObject({ ...press, read: () => read(SAMPLE_EDGE), readAt: read, points: [point], mode: 'click', signal });
    if (signal.aborted) return null;
    if (answer.ok) {
      const part = await standingAt(answer.mask);
      if (part) return part;
    }
  }
  for (const pressed of [null, point]) {
    const subject = await subjectOf(picture, pressed, renderer, signal);
    if (signal.aborted) return null;
    const part = subject && partAt(subject, point);
    if (part) return part;
  }
  const { runPointObjectWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
  const quick = await runPointObjectWorker({ ...press, docX: point.x, docY: point.y, documentId: document.id, preferWholeSubject: true, excludePeople: false }, () => read(SAMPLE_EDGE), signal);
  // A rough spot round the press is no thing. Colours alone also stop halfway up a shaded wall, so two sides are enough here.
  return quick?.mask && !quick.fellBack ? standingAt(quick.mask, 2) : null;
}
