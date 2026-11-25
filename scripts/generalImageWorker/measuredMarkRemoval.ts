import { readFileSync } from 'node:fs';
import { sameFrameSize } from '@/lib/automation/generalImage/framing';
import {
  checkedGeneralImageRemovalPatch, GENERAL_IMAGE_REMOVAL_SOURCE_ID, GENERAL_IMAGE_REMOVAL_SOURCE_NAME,
  readGeneralImageRemovalReceipt, resolveGeneralImageRemovalMask, type GeneralImageRemovalWindow,
} from '@/lib/automation/generalImage/operationRemoval';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageExperimentOutcome, GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';

const program = readFileSync(new URL('./measuredMarkRemoval.py', import.meta.url), 'utf8');

export function prepareMeasuredMarkRemoval(request: GeneralImageExperimentRequest, window: GeneralImageRemovalWindow,
  inpaintQualified: boolean, ventGuard = false): GeneralImageExperimentRequest | null {
  const { assets, version, taskId, intentEpoch } = request;
  const { crop } = window;
  const [source] = assets;
  if (Object.keys(request).length !== 5 || assets.length !== 1 || !source || source.role !== 'source'
    || source.id !== GENERAL_IMAGE_REMOVAL_SOURCE_ID || source.name !== GENERAL_IMAGE_REMOVAL_SOURCE_NAME
    || !sameFrameSize(source, crop)) return null;
  const before = decodeGeneralImagePixels(source);
  if (!before) return null;
  const resolved = resolveGeneralImageRemovalMask({ ...crop, data: before }, window);
  const alpha = new Uint8Array(crop.width * crop.height * 4);
  for (let i = 0; i < resolved.pixels.length; i++) {
    if (resolved.pixels[i]) alpha[i * 4 + 3] = 255;
  }
  const pixels = encodeGeneralImagePixels(crop.width, crop.height, alpha);
  return pixels ? { version, taskId, intentEpoch,
    program: `${program}\n_MEASURED_REMOVAL_INPAINT_QUALIFIED = ${inpaintQualified ? 'True' : 'False'}\n_MEASURED_REMOVAL_VENT_GUARD = ${ventGuard ? 'True' : 'False'}`,
    assets: [source, { ...pixels, id: 'mask', name: 'Mark area', role: 'mask' }] } : null;
}

export function verifyMeasuredMarkRemoval(request: GeneralImageExperimentRequest, window: GeneralImageRemovalWindow,
  result: GeneralImageExperimentOutcome | null): GeneralImageExperimentOutcome | null {
  if (result?.kind !== 'candidate') return result;
  const source = request.assets[0]!;
  const before = decodeGeneralImagePixels(source), after = decodeGeneralImagePixels(result.pixels);
  const receipt = readGeneralImageRemovalReceipt(result.report.measurements);
  if (result.frame || !before || !after || !receipt) return null;
  const resolved = resolveGeneralImageRemovalMask({ ...source, data: before }, window);
  return checkedGeneralImageRemovalPatch(
    { ...source, data: before }, { ...result.pixels, data: after }, source, { crop: window.crop, mask: resolved.box }, receipt, resolved.pixels,
  ) ? result : null;
}
