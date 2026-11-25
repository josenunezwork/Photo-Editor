import { readFileSync } from 'node:fs';
import { sameFrameSize } from '@/lib/automation/generalImage/framing';
import {
  checkedGeneralImageRemovalPatch, GENERAL_IMAGE_REMOVAL_SOURCE_ID, GENERAL_IMAGE_REMOVAL_SOURCE_NAME,
  readGeneralImageRemovalReceipt, refineGeneralImageRemovalMask, type GeneralImageRemovalWindow,
} from '@/lib/automation/generalImage/operationRemoval';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageExperimentOutcome, GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';

const program = readFileSync(new URL('./measuredMarkRemoval.py', import.meta.url), 'utf8');

export function prepareMeasuredMarkRemoval(request: GeneralImageExperimentRequest, window: GeneralImageRemovalWindow,
  inpaintQualified: boolean): GeneralImageExperimentRequest | null {
  const { assets, version, taskId, intentEpoch } = request;
  const { crop } = window;
  const [source] = assets;
  if (Object.keys(request).length !== 5 || assets.length !== 1 || !source || source.role !== 'source'
    || source.id !== GENERAL_IMAGE_REMOVAL_SOURCE_ID || source.name !== GENERAL_IMAGE_REMOVAL_SOURCE_NAME
    || !sameFrameSize(source, crop)) return null;
  const before = decodeGeneralImagePixels(source);
  if (!before) return null;
  const mask = refineGeneralImageRemovalMask({ ...crop, data: before }, window);
  const alpha = new Uint8Array(crop.width * crop.height * 4);
  for (let y = mask.y; y < mask.y + mask.height; y++) {
    for (let x = mask.x; x < mask.x + mask.width; x++) alpha[(y * crop.width + x) * 4 + 3] = 255;
  }
  const pixels = encodeGeneralImagePixels(crop.width, crop.height, alpha);
  return pixels ? { version, taskId, intentEpoch, program: `${program}\n_MEASURED_REMOVAL_INPAINT_QUALIFIED = ${inpaintQualified ? 'True' : 'False'}`,
    assets: [source, { ...pixels, id: 'mask', name: 'Mark area', role: 'mask' }] } : null;
}

export function verifyMeasuredMarkRemoval(request: GeneralImageExperimentRequest, window: GeneralImageRemovalWindow,
  result: GeneralImageExperimentOutcome | null): GeneralImageExperimentOutcome | null {
  if (result?.kind !== 'candidate') return result;
  const source = request.assets[0]!;
  const before = decodeGeneralImagePixels(source), after = decodeGeneralImagePixels(result.pixels);
  const receipt = readGeneralImageRemovalReceipt(result.report.measurements);
  if (result.frame || !before || !after || !receipt) return null;
  const refined = { crop: window.crop, mask: refineGeneralImageRemovalMask({ ...source, data: before }, window) };
  return checkedGeneralImageRemovalPatch(
    { ...source, data: before }, { ...result.pixels, data: after }, source, refined, receipt,
  ) ? result : null;
}
