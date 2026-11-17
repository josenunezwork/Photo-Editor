import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { decodeGeneralImagePixels, isValidGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputTypes';
import type { GeneralImageAsset, GeneralImagePixels } from '@/lib/automation/generalImage/types';

export interface GeneralImageWorkingContext extends Pick<GeneralImageWorkingScope, 'taskId' | 'intentEpoch' | 'goal' | 'userDirections' | 'requirements' | 'serviceContextDigest'> {
  readonly source: GeneralImageAsset; readonly mask: GeneralImageAsset | null;
}
export const generalImageWorkingContextKey = (context: GeneralImageWorkingContext) => JSON.stringify({ taskId: context.taskId, intentEpoch: context.intentEpoch, goal: context.goal, userDirections: context.userDirections, requirements: context.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) })), serviceContextDigest: context.serviceContextDigest });
export async function generalImageWorkingPixelDigest(pixels: GeneralImagePixels): Promise<string | null> {
  if (!isValidGeneralImagePixels(pixels)) return null;
  try { return await digestGeneralImagePixels(pixels); } catch { return null; }
}
export async function generalImageWorkingScope(context: GeneralImageWorkingContext): Promise<GeneralImageWorkingScope | null> {
  const sourceSha256 = await generalImageWorkingPixelDigest(context.source); const protectionMaskSha256 = context.mask ? await generalImageWorkingPixelDigest(context.mask) : null;
  return sourceSha256 && (!context.mask || protectionMaskSha256) ? { taskId: context.taskId, intentEpoch: context.intentEpoch, width: context.source.width, height: context.source.height, goal: context.goal, userDirections: context.userDirections, requirements: context.requirements, sourceSha256, protectionMaskSha256, serviceContextDigest: context.serviceContextDigest } : null;
}
export const sameGeneralImageWorkingIds = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every(id => right.includes(id));

/** The browser checks CURRENT preservation and ORIGINAL permission independently before admitting a returned candidate. */
export function preservesGeneralImageWorkingInput(original: GeneralImagePixels, working: GeneralImagePixels, output: GeneralImagePixels, originalMask: GeneralImageAsset | null, editMask: GeneralImageAsset | null = originalMask): boolean {
  if (original.width !== working.width || original.height !== working.height || original.width !== output.width || original.height !== output.height) return false;
  const before = decodeGeneralImagePixels(original), current = decodeGeneralImagePixels(working), after = decodeGeneralImagePixels(output);
  const permission = originalMask ? decodeGeneralImagePixels(originalMask) : null; const edit = editMask ? decodeGeneralImagePixels(editMask) : null;
  try {
    if (!before || !current || !after || originalMask && (!permission || originalMask.width !== original.width || originalMask.height !== original.height) || editMask && (!edit || editMask.width !== original.width || editMask.height !== original.height)) return false;
    for (let index = 0; index < before.length; index += 4) {
      if (current[index + 3] !== before[index + 3] || after[index + 3] !== before[index + 3]) return false;
      for (let channel = 0; channel < 4; channel += 1) if ((edit && edit[index + 3] === 0 && after[index + channel] !== current[index + channel]) || (permission && permission[index + 3] === 0 && after[index + channel] !== before[index + channel])) return false;
    }
    return true;
  } finally { before?.fill(0); current?.fill(0); after?.fill(0); permission?.fill(0); edit?.fill(0); }
}
