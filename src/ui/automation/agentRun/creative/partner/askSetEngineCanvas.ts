import { issueGeneralImageUpscaleKeep, verifyGeneralImageUpscaleKeep } from '@/lib/automation/generalImage/upscale';
import type { GeneralImageCanvasPort, GeneralImageCapture, GeneralImageCaptureOptions, GeneralImagePublication } from '@/lib/automation/generalImage/types';

/** Reopens the witnessed source only when Keep publishes and lets the real canvas validate the commit. */
export function createAskSetEngineCanvas(
  captured: GeneralImageCapture,
  captureOptions: GeneralImageCaptureOptions,
  withSource: <T>(action: (canvas: GeneralImageCanvasPort) => Promise<T>) => Promise<T>,
  sourceCurrent: () => Promise<boolean>,
  expectedTarget: () => Readonly<{ documentId: string; revision: number }> | null,
): GeneralImageCanvasPort {
  return {
    capture: async () => null,
    publish: async request => {
      if (request.binding !== captured.binding || request.signal.aborted || !await sourceCurrent()) return { status: 'stale' };
      try {
        return await withSource(async canvas => {
          if (request.signal.aborted || !await sourceCurrent()) return { status: 'stale' } as GeneralImagePublication;
          const target = expectedTarget();
          if (!target) return { status: 'stale' } as GeneralImagePublication;
          const current = await canvas.capture(request.signal, captureOptions);
          if (!current || request.signal.aborted || !await sourceCurrent()
            || expectedTarget() !== target || current.binding.documentId !== target.documentId || current.binding.revision !== target.revision
            || current.asset.width !== captured.asset.width || current.asset.height !== captured.asset.height
            || current.asset.rgbaBase64 !== captured.asset.rgbaBase64 || current.selectionMask || current.canonicalRegionKey) {
            return { status: 'stale' } as GeneralImagePublication;
          }
          const receipt = request.upscaleKeep;
          if (receipt && !verifyGeneralImageUpscaleKeep(receipt, captured.binding, captured.asset, request.pixels)) return { status: 'invalid' } as const;
          return await canvas.publish({
            ...request,
            binding: current.binding,
            ...(receipt ? { upscaleKeep: issueGeneralImageUpscaleKeep(current.binding, current.asset, request.pixels) } : {}),
          });
        });
      } catch {
        return { status: 'failed' };
      }
    },
  };
}
