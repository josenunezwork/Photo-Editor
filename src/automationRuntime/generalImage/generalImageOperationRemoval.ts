import { sliceRgbaRect } from '@/lib/automation/generalImage/areaEdit';
import { sameFrameSize } from '@/lib/automation/generalImage/framing';
import {
  checkedGeneralImageRemovalPatch, GENERAL_IMAGE_REMOVAL_PROGRAM_ID, GENERAL_IMAGE_REMOVAL_SOURCE_ID, GENERAL_IMAGE_REMOVAL_SOURCE_NAME,
  generalImageRemovalWindow, readGeneralImageRemovalReceipt, resolveGeneralImageRemovalMask, type GeneralImageRemovalLocation, type GeneralImageRemovalPatch,
} from '@/lib/automation/generalImage/operationRemoval';
import type { GeneralImageOperationFacts } from '@/lib/automation/generalImage/operationSceneFacts';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageCanvasPort, type GeneralImageSourceBinding, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';

export async function prepareGeneralImageMarkRemoval(input: {
  readonly location: GeneralImageRemovalLocation;
  readonly facts: GeneralImageOperationFacts;
  readonly canvas: GeneralImageCanvasPort;
  readonly binding: GeneralImageSourceBinding | null;
  readonly experiment: GeneralImageWorkerPort['experiment'];
  readonly taskId: string;
  readonly signal: AbortSignal;
  readonly current: () => boolean;
}): Promise<GeneralImageRemovalPatch | null> {
  const { location, facts, canvas, binding, experiment, taskId, signal, current } = input;
  const { native } = facts.scene;
  const window = generalImageRemovalWindow(location, native);
  if (!window || signal.aborted || !current()) return null;
  const { crop } = window;
  const before = sameFrameSize(facts.source, native) ? sliceRgbaRect(facts.source.data, facts.source.width, crop)
    : binding && await canvas.readOperationCrop?.(binding, crop, signal).catch(() => null);
  if (!before || signal.aborted || !current()) return null;
  const pixels = encodeGeneralImagePixels(crop.width, crop.height, before);
  if (!pixels) return null;
  const result = await experiment({
    version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, program: GENERAL_IMAGE_REMOVAL_PROGRAM_ID,
    assets: [{ ...pixels, id: GENERAL_IMAGE_REMOVAL_SOURCE_ID, name: GENERAL_IMAGE_REMOVAL_SOURCE_NAME, role: 'source' }],
  }, signal).catch(() => null);
  if (result?.kind !== 'candidate' || result.frame || signal.aborted || !current()) return null;
  const after = decodeGeneralImagePixels(result.pixels), receipt = readGeneralImageRemovalReceipt(result.report.measurements);
  if (!after || !receipt) return null;
  const resolved = resolveGeneralImageRemovalMask({ ...crop, data: before }, window);
  return checkedGeneralImageRemovalPatch(
    { ...crop, data: before }, { ...result.pixels, data: after }, native, { crop, mask: resolved.box }, receipt, resolved.pixels,
  );
}
