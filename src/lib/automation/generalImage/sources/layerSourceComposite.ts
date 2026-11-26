import { compositeDetailTransferPatch } from '@/lib/automation/generalImage/detailTransfer';
import type { DetailTransferMode, Raster, ResolvedMatte, RgbCrop, RunSourceFn, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { compositeMatteEdge, estimateMatteEdge } from '@/lib/automation/generalImage/matteEdge';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';

function edgeTreatment(source: Source): 'repair' | 'surface' | null {
  if ('inpaint' in source) return 'repair';
  if ('fill' in source) return source.fill === 'match-ring' ? 'repair' : 'surface';
  if ('op' in source) {
    switch (source.op) {
      case 'remove-mark':
      case 'remove-corner-mark':
        return 'repair';
      case 'recolor-surface':
      case 'masked-tone':
      case 'adjust-tone-colour':
      case 'cutout-background':
      case 'replace-background':
        return 'surface';
    }
  }
  return null;
}

/** Source-independent edit bounds for the outside-pixel verifier. */
export function layerSourceVerificationMatte(source: Source, matte: ResolvedMatte): ResolvedMatte {
  if (matte.edge !== 'open' || !edgeTreatment(source)) return matte;
  return { ...matte, admitsEdgeWrites: true };
}

function solidBackgroundSource(op: Extract<Source, { op: string }>): Source {
  const params = (op.params ?? {}) as Readonly<Record<string, unknown>>;
  if (params.mode === 'transparent') return { fill: 'transparent' };
  const rgb = Array.isArray(params.targetRgb) ? params.targetRgb : [params.red, params.green, params.blue];
  return {
    fill: [
      typeof rgb[0] === 'number' ? rgb[0] : 255,
      typeof rgb[1] === 'number' ? rgb[1] : 255,
      typeof rgb[2] === 'number' ? rgb[2] : 255,
    ],
  };
}

export interface CompositedLayerSource {
  readonly raster: Raster;
  readonly changedPixels: number;
  readonly patch: RgbCrop;
  readonly alpha: Uint8Array;
}

/** Runs the same Source preparation and compositor for the render and competition paths. */
export async function renderLayerSource(
  source: Source,
  crop: RgbCrop,
  matte: ResolvedMatte,
  stage: Parameters<RunSourceFn>[4],
  runSource: RunSourceFn,
  destination: Raster,
  detail: DetailTransferMode,
): Promise<CompositedLayerSource> {
  const treatment = matte.edge ? edgeTreatment(source) : null;
  let patch: RgbCrop, alpha = matte.alpha;
  let workingSource = crop;
  if (treatment) {
    const open = matte.edge === 'open';
    const edge = estimateMatteEdge(crop, matte.alpha, matte.band, open, !open);
    const repairing = treatment === 'repair';
    const { width, height } = crop;
    const solverAlpha = new Uint8Array(alpha.length);
    const blendAlpha = new Uint8Array(alpha.length);
    let grewHole = false;
    for (let i = 0; i < alpha.length; i++) {
      const prior = alpha[i]!;
      const fraction = open || prior === 255 ? edge.fraction[i]! : Math.min(prior, edge.fraction[i]!);
      if (repairing) {
        // Solve a clean patch beyond the mixed pixels, then crossfade only in the clean tail.
        solverAlpha[i] = prior ? 255 : 0;
        if (!prior && open && fraction > 0) grewHole = true;
        blendAlpha[i] = open
          ? Math.max(prior, Math.min(255, fraction * 8))
          : prior;
      } else {
        solverAlpha[i] = fraction ? 255 : 0;
        blendAlpha[i] = fraction;
      }
    }
    workingSource = repairing ? crop : edge.foreground;
    if (grewHole) {
      for (let i = 0; i < alpha.length; i++) {
        if (alpha[i] || !matte.band[i] || !edge.fraction[i]) continue;
        const x = i % width, y = Math.floor(i / width);
        for (let yy = Math.max(0, y - 1); yy <= Math.min(height - 1, y + 1); yy++) {
          for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx++) {
            const j = yy * width + xx;
            if (matte.band[j]) solverAlpha[j] = 255;
          }
        }
      }
    }
    const ring = grewHole ? computeRing(solverAlpha, width, height, DEFAULT_MATTE_BAND_PX) : matte.band;
    let producer = source;
    if ('op' in source) {
      if (source.op === 'recolor-surface') {
        producer = { ...source, params: { ...(source.params as object), featherPx: 0, unmixEdges: false } };
      } else if (source.op === 'replace-background' || source.op === 'cutout-background') {
        producer = solidBackgroundSource(source);
      }
    }
    patch = await runSource(producer, workingSource, solverAlpha, ring, stage);
    if (patch.width !== width || patch.height !== height || patch.data.length !== crop.data.length) {
      throw new RangeError('Edge Source returned a patch on a different grid.');
    }
    alpha = blendAlpha;
    if (!repairing && edge.foreground.data !== crop.data) {
      const output = patch.data.slice();
      for (let i = 0; i < alpha.length; i++) {
        const weight = alpha[i]!;
        if (!weight || weight === 255 || !edge.separated[i]) continue;
        compositeMatteEdge(crop.data, edge.foreground.data, patch.data, output, i * 4, weight / 255);
        alpha[i] = 255;
      }
      patch = { ...patch, data: output };
      workingSource = crop;
    }
  } else {
    patch = await runSource(source, crop, alpha, matte.band, stage);
  }

  const composited = compositeDetailTransferPatch({
    destination,
    roi: matte.roi,
    alpha,
    band: matte.band,
    patch,
    workingSource: workingSource.width === patch.width && workingSource.height === patch.height ? workingSource : null,
    detail,
  });
  return { raster: composited.raster, changedPixels: composited.changedPixels, patch, alpha };
}
