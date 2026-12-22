import { issueGeneralImageFrameKeep, verifyGeneralImageFrameKeep } from './framing';
import type { GeneralImageCanvasPort, GeneralImageCapture } from './types';
import { issueGeneralImageUpscaleKeep, verifyGeneralImageUpscaleKeep } from './upscale';

export type GeneralImageKeepRequest = Parameters<GeneralImageCanvasPort['publish']>[0];

const samePixels = (a: GeneralImageCapture['selectionMask'], b: GeneralImageCapture['selectionMask']): boolean =>
  a === b || Boolean(a && b && a.width === b.width && a.height === b.height && a.rgbaBase64 === b.rgbaBase64);

/** Whether a fresh capture holds exactly the photo, selection and approved area a draft was made from. */
export function sameGeneralImageCapture(current: GeneralImageCapture, captured: GeneralImageCapture): boolean {
  return samePixels(current.asset, captured.asset) && samePixels(current.selectionMask, captured.selectionMask)
    && current.canonicalRegion?.sha256 === captured.canonicalRegion?.sha256
    && current.areaOrigin === captured.areaOrigin
    && Boolean(current.canonicalRegionKey) === Boolean(captured.canonicalRegionKey);
}

/**
 * Moves a Keep made for `captured` onto `current`, a capture `sameGeneralImageCapture` accepted. Null when a receipt
 * was never issued for the presented capture.
 *
 * Both Keep receipts are bound to the capture the draft was made from, and the host checks them against the binding it
 * is handed. A photo that reopened, or whose Keep was undone, has a new binding: forwarding a receipt unchanged makes
 * the host refuse every framed or upscaled Keep as invalid. Each is checked against the presented capture first, then
 * reissued for the byte-identical fresh one.
 */
export function rebindGeneralImageKeep(request: GeneralImageKeepRequest, captured: GeneralImageCapture, current: GeneralImageCapture,
  canonicalRegionKey: string | null): GeneralImageKeepRequest | null {
  const receipt = request.upscaleKeep;
  if (receipt && !verifyGeneralImageUpscaleKeep(receipt, captured.binding, captured.asset, request.pixels)) return null;
  const frame = request.frameKeep;
  if (frame && !verifyGeneralImageFrameKeep(frame, captured.binding, captured.asset, request.pixels)) return null;
  // The frame receipt's generative scope names its region by the Run's key, and the host applies the scope
  // only to the key it is handed. Keep restores the region under a new key, so the scope moves with it; a
  // scope naming any other region is dropped, never moved, and the host then measures the region itself.
  const rebindFrame = (keep: NonNullable<typeof frame>) => {
    const { generativeRegionScope: scope, ...unscoped } = keep;
    return issueGeneralImageFrameKeep({
      ...unscoped, binding: current.binding, source: current.asset,
      ...(scope && canonicalRegionKey && scope.canonicalRegionKey === request.canonicalRegionKey
        ? { generativeRegionScope: Object.freeze({ canonicalRegionKey, requiresWholePhotoGrant: scope.requiresWholePhotoGrant }) } : {}),
    });
  };
  return {
    ...request,
    binding: current.binding,
    ...(request.canonicalRegionKey !== undefined ? { canonicalRegionKey } : {}),
    ...(receipt ? { upscaleKeep: issueGeneralImageUpscaleKeep(current.binding, current.asset, request.pixels) } : {}),
    ...(frame ? { frameKeep: rebindFrame(frame) } : {}),
  };
}
