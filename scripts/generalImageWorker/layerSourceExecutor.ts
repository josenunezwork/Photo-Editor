import { readFileSync } from 'node:fs';
import {
  GENERAL_IMAGE_WORKER_LAYER_SOURCES,
  type GeneralImageLayerSourceRequest,
  type GeneralImageLayerSourceResult,
  type GeneralImageWorkerLayerSourceKind,
} from '@/lib/automation/generalImage/layerSourceProtocol';
import { decodeGeneralImageBytes, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageExperimentRequest, type GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { generalImageShippedHelperSource } from './pythonPreludes';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, type GeneralImageQualifiedPythonTools } from './pythonToolContext';
import type { GeneralImageComputeRunner } from './service';

const MEASURED_MARK_REMOVAL_PY = readFileSync(new URL('./measuredMarkRemoval.py', import.meta.url), 'utf8');
const DONOR_INPAINT_PY = generalImageShippedHelperSource(
  readFileSync(new URL('./donorInpaint.py', import.meta.url), 'utf8'),
);

/** Single source of truth for which LayerProgram worker Sources the runner can execute. */
export function availableWorkerLayerSources(
  runner: Pick<GeneralImageComputeRunner, 'qualifiedPythonTools'>,
): readonly GeneralImageWorkerLayerSourceKind[] {
  const tools: GeneralImageQualifiedPythonTools | null | undefined = runner.qualifiedPythonTools?.();
  if (!tools || tools.toolkitRevision !== GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION) {
    return Object.freeze([]);
  }
  const hasLama = tools.inpaintRegion === GENERAL_IMAGE_INPAINT_HELPER_REVISION;
  return Object.freeze(
    GENERAL_IMAGE_WORKER_LAYER_SOURCES.filter(kind => kind !== 'lama' || hasLama),
  );
}

function alphaAssetFromBase64(
  id: string,
  name: string,
  width: number,
  height: number,
  alpha8Base64: string,
  role: 'mask' | 'reference' = 'mask',
): GeneralImageAsset | null {
  const alpha = decodeGeneralImageBytes(alpha8Base64, width * height);
  if (!alpha) return null;
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < alpha.length; i += 1) {
    rgba[i * 4 + 3] = alpha[i]!;
  }
  const encoded = encodeGeneralImagePixels(width, height, rgba);
  if (!encoded) return null;
  return { id, name, role, ...encoded };
}

function fullFrameAlphaAssetFromRoi(
  id: string,
  name: string,
  fullW: number,
  fullH: number,
  roi: Readonly<{ x: number; y: number; width: number; height: number }>,
  alpha8Base64: string,
): GeneralImageAsset | null {
  const roiAlpha = decodeGeneralImageBytes(alpha8Base64, roi.width * roi.height);
  if (!roiAlpha) return null;
  const rgba = new Uint8Array(fullW * fullH * 4);
  for (let ry = 0; ry < roi.height; ry += 1) {
    const dstRow = (roi.y + ry) * fullW + roi.x;
    const srcRow = ry * roi.width;
    for (let rx = 0; rx < roi.width; rx += 1) {
      rgba[(dstRow + rx) * 4 + 3] = roiAlpha[srcRow + rx]!;
    }
  }
  const encoded = encodeGeneralImagePixels(fullW, fullH, rgba);
  if (!encoded) return null;
  return { id, name, role: 'mask', ...encoded };
}

function slicePixelsRoi(
  full: GeneralImagePixels,
  roi: Readonly<{ x: number; y: number; width: number; height: number }>,
): GeneralImagePixels | null {
  const decoded = decodeGeneralImagePixels(full);
  if (!decoded) return null;
  if (roi.x === 0 && roi.y === 0 && roi.width === full.width && roi.height === full.height) {
    return full;
  }
  const out = new Uint8Array(roi.width * roi.height * 4);
  const rowBytes = roi.width * 4;
  for (let ry = 0; ry < roi.height; ry += 1) {
    const srcStart = ((roi.y + ry) * full.width + roi.x) * 4;
    out.set(decoded.subarray(srcStart, srcStart + rowBytes), ry * rowBytes);
  }
  return encodeGeneralImagePixels(roi.width, roi.height, out);
}

function describeWireSourceKind(kind: GeneralImageLayerSourceRequest['kind']): string {
  switch (kind) {
    case 'donor': return 'inpaint:donor';
    case 'lama': return 'inpaint:lama';
    case 'recolor-surface': return 'op:recolor-surface';
    case 'remove-mark': return 'op:remove-mark';
    case 'ground-composite': return 'op:ground-composite';
  }
}

function refused(kind: GeneralImageLayerSourceRequest['kind'], reason: string): GeneralImageLayerSourceResult {
  return Object.freeze({
    kind: 'refused' as const,
    sourceKind: describeWireSourceKind(kind),
    reason,
  });
}

function buildRecolorProgram(req: Extract<GeneralImageLayerSourceRequest, { kind: 'recolor-surface' }>): string {
  const [r, g, b] = req.targetRgb;
  const hasProtect = Boolean(req.protect8Base64);
  const edgeOptions = req.featherPx === 0 && !req.unmixEdges ? 'refine_edges=False, grow_px=0, ' : '';
  return [
    'def edit(images, context):',
    '    source = images[context["sourceAssetId"]]',
    '    mask = images["mask"][..., 3] > 0',
    hasProtect ? '    protect = images["protect"][..., 3] > 0' : '    protect = None',
    `    res = recolor_to_target(source, mask, (${r}, ${g}, ${b}), strength=${req.strength}, ${edgeOptions}feather_px=${req.featherPx}, protect_mask=protect, keep_details=True, protect_hardware=${req.protectHardware ? 'True' : 'False'}, unmix_edges=${req.unmixEdges ? 'True' : 'False'}, exclude_white_holes=True)`,
    '    return {"pixels": res["pixels"], "summary": "Recoloured the masked surface.", "measurements": dict(res["measurements"])}',
  ].join('\n');
}

function buildLamaProgram(): string {
  return [
    'def edit(images, context):',
    '    source = images[context["sourceAssetId"]]',
    '    mask = images["mask"][..., 3] != 0',
    '    inpaint = globals().get("inpaint_local_region")',
    '    if not callable(inpaint):',
    '        raise RuntimeError("inpaint_local_region is unavailable")',
    '    res = inpaint(source, mask)',
    '    return {"pixels": res["pixels"], "summary": "Inpainted masked region with LaMa.", "measurements": dict(res["measurements"])}',
  ].join('\n');
}

function buildDonorProgram(requireVerified: boolean): string {
  return [
    DONOR_INPAINT_PY,
    'def edit(images, context):',
    '    source = images[context["sourceAssetId"]]',
    '    mask = images["mask"][..., 3] != 0',
    `    res = donor_inpaint(source, mask, require_verified=${requireVerified ? 'True' : 'False'})`,
    '    applied = res["measurements"].get("donorApplied", 0) == 1',
    '    summary = "Reconstructed masked region from an aligned same-photo donor patch." if applied else "No verified same-photo donor patch was available for the masked region."',
    '    return {"pixels": res["pixels"], "summary": summary, "measurements": res["measurements"]}',
  ].join('\n');
}

function buildGroundCompositeProgram(req: Extract<GeneralImageLayerSourceRequest, { kind: 'ground-composite' }>): string {
  return [
    'def edit(images, context):',
    '    source = images[context["sourceAssetId"]]',
    '    subject = images["subject-mask"][..., 3] > 0',
    '    floor = (images["floor-mask"][..., 3] > 0) & ~subject',
    '    if not subject.any() or not floor.any():',
    '        return {"pixels": source.copy(), "summary": "A subject and floor outside the subject are required.", "measurements": {"groundApplied": 0}}',
    `    harmonized = harmonize_subject_to_scene(source, subject, strength=${req.harmonize}, edit_mask=subject, fill_holes=False)`,
    `    shadow = add_contact_shadow(source, subject, ground_mask=floor, edit_mask=floor, contact_strength=${req.contact}, cast_strength=0)`,
    '    merged = composite_floor_shadow(harmonized["pixels"], shadow["pixels"], floor, source_rgba=source, subject_mask=subject, edit_mask=floor, feather_px=0)',
    '    out = source.copy()',
    '    allowed = subject | floor',
    '    out[allowed, :3] = merged["pixels"][allowed, :3]',
    '    measurements = {"groundApplied": 1, "floorPixels": float(merged["measurements"].get("floorPixels", 0)), "shadowPixels": float(merged["measurements"].get("shadowPixels", 0))}',
    '    return {"pixels": out, "summary": "Matched the subject and its floor contact.", "measurements": measurements}',
  ].join('\n');
}

/**
 * Executes a stateless LayerProgram worker Source inside the confined Python compute runner.
 * Returns a typed `{ kind: 'refused' }` outcome whenever the solver is unavailable or declines
 * the region so the controller records a monotonic refused Attempt and routes around it.
 */
export async function executeWorkerLayerSource(
  request: GeneralImageLayerSourceRequest,
  runner: GeneralImageComputeRunner,
  signal: AbortSignal,
): Promise<GeneralImageLayerSourceResult> {
  const advertised = availableWorkerLayerSources(runner);
  if (!advertised.includes(request.kind)) {
    return refused(request.kind, `Worker source ${describeWireSourceKind(request.kind)} is unavailable in this session.`);
  }

  let experimentReq: GeneralImageExperimentRequest;
  if (request.kind === 'recolor-surface') {
    const maskAsset = alphaAssetFromBase64('mask', 'Target mask', request.crop.width, request.crop.height, request.alpha8Base64);
    if (!maskAsset) return refused(request.kind, 'Invalid recolor target mask.');
    const assets: GeneralImageAsset[] = [
      { id: 'source', name: 'Source crop', role: 'source', ...request.crop },
      maskAsset,
    ];
    if (request.protect8Base64) {
      const protectAsset = alphaAssetFromBase64('protect', 'Protected mask', request.crop.width, request.crop.height, request.protect8Base64, 'reference');
      if (!protectAsset) return refused(request.kind, 'Invalid recolor protection mask.');
      assets.push(protectAsset);
    }
    experimentReq = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: request.taskId,
      intentEpoch: 0,
      program: buildRecolorProgram(request),
      assets,
    };
  } else if (request.kind === 'remove-mark') {
    const maskAsset = alphaAssetFromBase64('mask', 'Mark area', request.crop.width, request.crop.height, request.alpha8Base64);
    if (!maskAsset) return refused(request.kind, 'Invalid mark-removal mask.');
    const canInpaint = request.inpaintQualified && advertised.includes('lama');
    experimentReq = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: request.taskId,
      intentEpoch: 0,
      program: `${MEASURED_MARK_REMOVAL_PY}\n_MEASURED_REMOVAL_INPAINT_QUALIFIED = ${canInpaint ? 'True' : 'False'}\n_MEASURED_REMOVAL_VENT_GUARD = ${request.ventGuard ? 'True' : 'False'}`,
      assets: [
        { id: 'source', name: 'Source crop', role: 'source', ...request.crop },
        maskAsset,
      ],
    };
  } else if (request.kind === 'donor') {
    const fullMask = fullFrameAlphaAssetFromRoi(
      'mask',
      'Donor mask',
      request.fullPhoto.width,
      request.fullPhoto.height,
      request.roi,
      request.alpha8Base64,
    );
    if (!fullMask) return refused(request.kind, 'Invalid donor inpaint mask.');
    experimentReq = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: request.taskId,
      intentEpoch: 0,
      program: buildDonorProgram(request.requireVerified ?? true),
      assets: [
        { id: 'source', name: 'Full source photo', role: 'source', ...request.fullPhoto },
        fullMask,
      ],
    };
  } else if (request.kind === 'lama') {
    const maskAsset = alphaAssetFromBase64('mask', 'LaMa mask', request.crop.width, request.crop.height, request.alpha8Base64);
    if (!maskAsset) return refused(request.kind, 'Invalid LaMa inpaint mask.');
    experimentReq = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: request.taskId,
      intentEpoch: 0,
      program: buildLamaProgram(),
      assets: [
        { id: 'source', name: 'Source crop', role: 'source', ...request.crop },
        maskAsset,
      ],
    };
  } else {
    const subjectAsset = alphaAssetFromBase64('subject-mask', 'Subject mask', request.crop.width, request.crop.height, request.subjectAlpha8Base64, 'mask');
    const floorAsset = alphaAssetFromBase64('floor-mask', 'Floor mask', request.crop.width, request.crop.height, request.floorAlpha8Base64, 'reference');
    if (!subjectAsset || !floorAsset) return refused(request.kind, 'Invalid ground-composite masks.');
    experimentReq = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: request.taskId,
      intentEpoch: 0,
      program: buildGroundCompositeProgram(request),
      assets: [
        { id: 'source', name: 'Source crop', role: 'source', ...request.crop },
        subjectAsset,
        floorAsset,
      ],
    };
  }

  let outcome;
  try {
    outcome = await runner.experiment(experimentReq, signal);
  } catch (error) {
    if (signal.aborted) throw error;
    return refused(request.kind, error instanceof Error ? error.message : 'Worker source execution failed.');
  }

  if (outcome.kind !== 'candidate') {
    const reason = outcome.kind === 'refused'
      ? `Worker source refused (${outcome.diagnostic.stage}:${outcome.diagnostic.code}).`
      : outcome.report.summary || 'Worker source produced no candidate pixels.';
    return refused(request.kind, reason);
  }

  const measurements = outcome.report.measurements;
  const summary = outcome.report.summary || 'Worker source completed.';

  if (request.kind === 'remove-mark' && measurements.removalMethod === 0) {
    return refused(request.kind, summary);
  }
  if (request.kind === 'donor') {
    if (measurements.donorApplied !== 1 || (request.requireVerified !== false && measurements.donorVerified === 0)) {
      return refused(request.kind, summary);
    }
    const sliced = slicePixelsRoi(outcome.pixels, request.roi);
    if (!sliced) return refused(request.kind, 'Could not slice donor ROI from worker output.');
    return Object.freeze({
      kind: 'pixels' as const,
      pixels: sliced,
      summary,
      measurements,
    });
  }
  if (request.kind === 'ground-composite' && measurements.groundApplied === 0) {
    return refused(request.kind, summary);
  }

  return Object.freeze({
    kind: 'pixels' as const,
    pixels: outcome.pixels,
    summary,
    measurements,
  });
}
