/**
 * Off-main-thread sky segmentation & alpha matting worker.
 * Keeps 24 MP photos responsive, reports progress, and supports cancellation
 * via worker termination.
 */
import { buildSkyMoodMasks8, computeSkyMask, type SkyPreprocessGrid } from './skyMask';

export interface SkyMaskWorkerRequest {
  readonly width: number;
  readonly height: number;
  readonly rgba: ArrayBuffer;
  readonly strictness?: number;
  readonly includeMoodMasks?: boolean;
  readonly backgroundConfidence?: ArrayBuffer;
  readonly hairConfidence?: ArrayBuffer;
  readonly solidPersonConfidence?: ArrayBuffer;
  readonly preprocess?: SkyPreprocessGrid;
}

export type SkyMaskWorkerResponse =
  | Readonly<{ kind: 'progress'; progress: number }>
  | Readonly<{
      kind: 'done';
      hasSky: boolean;
      alpha8: ArrayBuffer;
      horizon8?: ArrayBuffer;
      land8?: ArrayBuffer;
      skyMeanRgb: readonly [number, number, number];
      coverage: number;
      horizonY: number;
      skyTopY: number;
      horizonProfile: ArrayBuffer;
      reason?: string;
    }>
  | Readonly<{ kind: 'error'; message: string }>;

const scope = self as unknown as Worker;

self.onmessage = (event: MessageEvent<SkyMaskWorkerRequest>) => {
  const req = event.data;
  try {
    let lastSent = -1;
    const result = computeSkyMask(new Uint8Array(req.rgba), req.width, req.height, {
      strictness: req.strictness,
      backgroundConfidence: req.backgroundConfidence ? new Float32Array(req.backgroundConfidence) : undefined,
      hairConfidence: req.hairConfidence ? new Float32Array(req.hairConfidence) : undefined,
      solidPersonConfidence: req.solidPersonConfidence ? new Float32Array(req.solidPersonConfidence) : undefined,
      preprocess: req.preprocess,
      onProgress: (progress) => {
        if (progress - lastSent >= 0.05 || progress >= 1) {
          lastSent = progress;
          scope.postMessage({ kind: 'progress', progress } satisfies SkyMaskWorkerResponse);
        }
      },
    });
    const alphaBuf = result.alpha8.buffer as ArrayBuffer;
    const profBuf = result.horizonProfile.buffer as ArrayBuffer;
    const transfer: Transferable[] = [alphaBuf, profBuf];
    let horizonBuf: ArrayBuffer | undefined;
    let landBuf: ArrayBuffer | undefined;
    if (req.includeMoodMasks && result.hasSky) {
      const moodMasks = buildSkyMoodMasks8(result, req.width, req.height);
      horizonBuf = moodMasks.horizon.buffer as ArrayBuffer;
      landBuf = moodMasks.land.buffer as ArrayBuffer;
      transfer.push(horizonBuf, landBuf);
    }
    scope.postMessage(
      {
        kind: 'done',
        hasSky: result.hasSky,
        alpha8: alphaBuf,
        ...(horizonBuf ? { horizon8: horizonBuf } : {}),
        ...(landBuf ? { land8: landBuf } : {}),
        skyMeanRgb: result.skyMeanRgb,
        coverage: result.coverage,
        horizonY: result.horizonY,
        skyTopY: result.skyTopY,
        horizonProfile: profBuf,
        ...(result.reason ? { reason: result.reason } : {}),
      } satisfies SkyMaskWorkerResponse,
      transfer,
    );
  } catch (error) {
    scope.postMessage({
      kind: 'error',
      message: error instanceof Error ? error.message : 'Sky detection failed.',
    } satisfies SkyMaskWorkerResponse);
  }
};
