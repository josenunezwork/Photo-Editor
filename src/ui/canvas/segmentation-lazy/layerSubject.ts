import type { Compositor } from '@/engine/Compositor';
import type { SubjectBackgroundSource } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import type { SubjectCutoutRefusalReason } from '@/lib/marketplace/busySceneCutout';
import { createSubjectSelection, subjectAlphaSelection } from '@/lib/selection/subjectSelection';
import { createDocument } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { cutoutDoubt } from '@/tools/paint/cutoutMend';

export interface LayerThing {
  /** 0 to 1 at the layer's own size. */
  readonly alpha: Float32Array;
  readonly unsure: boolean;
}

/** A part smaller than this share of the largest, standing apart, is not the product. */
const ASIDE_SHARE = 0.15, ASIDE_GAP = 0.03;

/** The thing without what a shop photo carries beside it, a maker's plate or a caption: small parts off to its side. */
export function withoutPartsAside(selection: Selection): Selection {
  const { data, height, width } = selection;
  const shown = new Uint8Array(data.length);
  // A faint trace between two parts does not join them.
  for (let at = 0; at < data.length; at += 1) if (data[at]! >= 0.5) shown[at] = 1;
  const { components, labels } = labelComponents(shown, width, height);
  const main = components.reduce<(typeof components)[number] | null>((largest, part) => !largest || part.pixels > largest.pixels ? part : largest, null);
  if (!main) return selection;
  const aside = components.filter(({ box, pixels }) => {
    if (pixels >= main.pixels * ASIDE_SHARE) return false;
    const middle = box.x + box.width / 2, gap = Math.max(box.y - main.box.y - main.box.height, main.box.y - box.y - box.height);
    return middle < main.box.x || middle > main.box.x + main.box.width || gap > main.box.height * ASIDE_GAP;
  });
  if (aside.length === 0) return selection;
  const gone = new Set(aside.map(({ id }) => id));
  const alpha = Uint8Array.from(data, (value) => Math.round(value * 255));
  const rim = Math.ceil(Math.max(width, height) * 0.01);
  for (const { box } of aside) {
    for (let y = Math.max(0, box.y - rim); y < Math.min(height, box.y + box.height + rim); y += 1) {
      for (let x = Math.max(0, box.x - rim); x < Math.min(width, box.x + box.width + rim); x += 1) {
        const at = y * width + x;
        if (labels[at] === 0 || gone.has(labels[at]!)) alpha[at] = 0;
      }
    }
  }
  return subjectAlphaSelection(width, height, alpha);
}

/**
 * Finds the thing in one layer's own picture on this device, just as Select Subject finds it when that picture is open
 * by itself. The layer need not be in a document. Null when nothing stands out.
 */
export async function findThingInLayer(renderer: Compositor, layer: Layer, signal: AbortSignal = new AbortController().signal): Promise<LayerThing | null> {
  const { w: width, h: height } = layer.sourceSize, fullEdge = Math.max(width, height);
  const alone = createDocument({ name: layer.name, width, height, layers: [layer] });
  const source: SubjectBackgroundSource = { identity: alone, width, height, revision: 0, sourceTier: 'S0' };
  const sample = (edge: number) => signal.aborted ? Promise.resolve(null) : renderer.captureCompositeSampleAsync(alone, edge, signal);
  let found: LayerThing | null = null;
  const finder = createSubjectSelection({
    read: () => signal.aborted ? null : source,
    capture: () => renderer.captureCompositeSample(alone, fullEdge).data,
    captureAsync: async () => (await sample(fullEdge))?.data ?? null,
    capturePreview: () => renderer.captureCompositeSample(alone, 1500),
    capturePreviewAsync: () => sample(1500),
    refineFullFromSource: (_source, seed, grid) => renderer.refineSubjectCutoutGpu(alone, seed, grid, signal),
    // A large picture is looked at small: `working` has the size of `rgba`, not the picture's.
    cutout: async (working, rgba) => {
      const { runSubjectCutoutWorker } = await import('./subjectCutoutWorkerClient');
      let refusalReason: SubjectCutoutRefusalReason | null = null;
      const outcome = await runSubjectCutoutWorker({ width: working.width, height: working.height, rgba, documentId: alone.id }, signal, undefined, (reason) => { refusalReason = reason; }, undefined, undefined, true);
      return outcome ?? (refusalReason ? { alpha: null, refusalReason } : null);
    },
    fitEdge: async (_source, subject) => {
      const edge = await import('@/lib/selection/hardCutoutEdge').catch(() => null);
      return edge?.hasHardOutline(subject, width, height) ? edge.fitHardCutoutEdge(subject, renderer.captureCompositeSample(alone, fullEdge)) : subject;
    },
    finish: async (_source, subject) => {
      const last = await import('@/lib/selection/subjectFinish').catch(() => null);
      return last ? last.finishFoundSubject(subject, width, height, {
        preview: () => sample(1500),
        full: () => sample(fullEdge),
        refine: async (seed, grid) => {
          const fitted = await renderer.refineSubjectCutoutGpu(alone, seed, grid, signal);
          if (fitted || signal.aborted) return fitted;
          const photo = await sample(fullEdge);
          const { refineFullSubjectCutout } = await import('@/lib/automation/agent/creativePartner/regions/subjectCutoutFull');
          return photo && refineFullSubjectCutout(width, height, photo.data, seed, grid, signal);
        },
      }) : subject;
    },
    publish: (_source, whole) => {
      const selection = withoutPartsAside(whole);
      if (!selection.bounds) return false;
      found = { alpha: selection.data, unsure: cutoutDoubt(selection, finder.isUnsure()) !== null };
      return true;
    },
    // Whoever asked says what came of it.
    notify: () => {},
  });
  try { await finder.select('subject', 'replace', signal); } finally { finder.dispose(); }
  return found;
}
