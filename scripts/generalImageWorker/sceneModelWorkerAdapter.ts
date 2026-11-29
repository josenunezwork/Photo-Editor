import { createHash } from 'node:crypto';
import { decodeGeneralImageBytes, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  getOrBuildSceneModel,
  SCENE_MODEL_GRID,
  SCENE_MODEL_LIMITS,
  SceneModelCache,
  type SceneGlassPaneDetection,
  type SceneModel,
  type SceneModelTools,
  type SceneNormalizedBox,
  type ScenePixelBox,
  type SceneRawSegmentMask,
} from '@/lib/automation/generalImage/sceneModel';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';
import {
  parseSam31Request,
  parseSam31Response,
  SAM31_CHECKPOINT_SHA256,
  SAM31_MODEL_ID,
  SAM31_VERSION,
  type Sam31Request,
  type Sam31Response,
} from '@/lib/segmentation/sam31Protocol';
import { filterRepeatedPaneBank, SAM_BANK_MIN_INSTANCES } from './samBankRegularity';
import { cleanSamMask } from './samMaskCleanup';
import { isUnreliableSamMask } from './samRegionCheck';

export interface WorkerSceneModelSegmenter {
  segment(request: Sam31Request, signal: AbortSignal): Promise<Sam31Response>;
  prewarmPhoto?(source: Sam31Request['source'], signal: AbortSignal): Promise<void>;
  readonly failed?: boolean;
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function detectGlassPaneBank(
  samSource: Sam31Request['source'],
  segmenter: WorkerSceneModelSegmenter,
  signal: AbortSignal,
): Promise<SceneGlassPaneDetection | null> {
  signal.throwIfAborted();
  const request = parseSam31Request({
    version: SAM31_VERSION,
    requestId: 'scene_glass_pane_bank',
    source: samSource,
    mode: 'text',
    text: 'glass window pane',
  });
  if (!request) return null;
  const rgba = Buffer.from(samSource.rgbaBase64, 'base64');
  if (sha256(rgba) !== samSource.sha256) return null;
  try {
    const response = parseSam31Response(await segmenter.segment(request, signal));
    signal.throwIfAborted();
    if (!response || response.requestId !== request.requestId || response.mode !== 'text'
      || response.sourceSha256 !== samSource.sha256 || response.width !== samSource.width
      || response.height !== samSource.height
      || !response.acceptedUnion || !response.acceptedBoxes
      || response.acceptedUnion.instances !== response.detectedCount
      || response.acceptedBoxes.length < SAM_BANK_MIN_INSTANCES) return null;
    const result = filterRepeatedPaneBank({
      unionAlpha: new Uint8Array(Buffer.from(response.acceptedUnion.alpha8Base64, 'base64')),
      acceptedBoxes: response.acceptedBoxes,
      width: samSource.width,
      height: samSource.height,
      sourceRgba: new Uint8Array(rgba),
    });
    const detected = result.keptPanes.filter(pane => !pane.inferred);
    if (!result.applied || detected.length < SAM_BANK_MIN_INSTANCES || !result.alpha.some(v => v > 0)) {
      return null;
    }
    return Object.freeze({
      paneCount: result.keptPanes.length,
      detectedCount: detected.length,
      inferredCount: result.inferredPanes.length,
      bankAlpha: Uint8Array.from(result.alpha),
      paneBoxes: Object.freeze(result.keptPanes.map(pane => Object.freeze({
        x: Math.round(pane.bbox.x),
        y: Math.round(pane.bbox.y),
        width: Math.max(1, Math.round(pane.bbox.width)),
        height: Math.max(1, Math.round(pane.bbox.height)),
      }))),
      width: samSource.width,
      height: samSource.height,
    });
  } catch {
    signal.throwIfAborted();
    return null;
  }
}

/**
 * Adapts the local worker's SAM 3.1 runner and pane-lattice counter to `SceneModelTools`
 * so lazy Tier-1 `PartQuery` grounding shares one cached `SceneModel` per revision.
 */
export function createWorkerSceneModelTools(
  source: GeneralImagePixels,
  sourceSha256: string,
  segmenter: WorkerSceneModelSegmenter | undefined,
): SceneModelTools {
  if (!segmenter || segmenter.failed === true) return Object.freeze({});
  let seq = 0;
  const samSource = { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64, sha256: sourceSha256 };

  const parseMasks = (
    response: Sam31Response,
    frame: Sam31Request['source'],
    expectedMode: 'text' | 'interactive',
    expectedScoreKind: 'predicted-iou' | 'detector-confidence',
    minScore: number = SCENE_MODEL_LIMITS.minSamScore,
  ): readonly SceneRawSegmentMask[] | null => {
    if (response.version !== SAM31_VERSION || response.mode !== expectedMode
      || response.sourceSha256 !== frame.sha256 || response.width !== frame.width || response.height !== frame.height
      || response.modelId !== SAM31_MODEL_ID || response.checkpointSha256 !== SAM31_CHECKPOINT_SHA256) return null;
    if (response.detectedCount === 0) return Object.freeze([]);
    const out: SceneRawSegmentMask[] = [];
    for (const raw of response.masks) {
      if (raw.scoreKind !== expectedScoreKind || raw.score < minScore) continue;
      const decoded = decodeGeneralImageBytes(raw.alpha8Base64, frame.width * frame.height);
      if (!decoded) continue;
      const cleaned = cleanSamMask(decoded, frame.width, frame.height);
      if (!cleaned.alpha.some(v => v >= 128)) continue;
      const unreliable = cleaned.guarded && isUnreliableSamMask(cleaned.alpha, frame.width, frame.height, 2);
      out.push(Object.freeze({
        alpha: Uint8Array.from(cleaned.alpha),
        width: frame.width,
        height: frame.height,
        ...(cleaned.guarded ? { cleanupGuarded: true as const } : {}),
        ...(unreliable ? { unreliable: true as const } : {}),
        score: raw.score,
        scoreKind: raw.scoreKind,
      }));
    }
    const belowDetectorFloor = !response.hasMore && response.masks.every(raw =>
      raw.scoreKind === expectedScoreKind && raw.score < minScore);
    return out.length > 0 || belowDetectorFloor ? Object.freeze(out) : null;
  };

  const segmentText = async (frame: Sam31Request['source'], text: string, signal: AbortSignal) => {
    const requestId = `scene-text-${++seq}`;
    const response = await segmenter.segment({
      version: SAM31_VERSION, requestId, source: frame, mode: 'text', text,
    }, signal).catch(() => null);
    // Protection needs to distinguish a weak person detection from a completed empty search.
    const floor = /^(?:person|face)$/.test(text) ? 0 : SCENE_MODEL_LIMITS.minSamScore;
    return response?.requestId === requestId ? parseMasks(response, frame, 'text', 'detector-confidence', floor) : null;
  };

  return Object.freeze({
    ...(segmenter.prewarmPhoto ? {
      prewarm: async (signal: AbortSignal) => {
        await segmenter.prewarmPhoto!(samSource, signal).catch(() => undefined);
      },
    } : {}),
    segmentText: (text: string, signal: AbortSignal) => segmentText(samSource, text, signal),
    segmentTextNear: async (text: string, near: ScenePixelBox, signal: AbortSignal) => {
      // Leave context around the seed for the detector, then map back before applying the original write scope.
      const x = Math.max(0, near.x - Math.ceil(near.width / 2));
      const y = Math.max(0, near.y - Math.ceil(near.height / 2));
      const width = Math.min(source.width, near.x + Math.ceil(near.width * 1.5)) - x;
      const height = Math.min(source.height, near.y + Math.ceil(near.height * 1.5)) - y;
      const input = Buffer.from(source.rgbaBase64, 'base64');
      const crop = Buffer.alloc(width * height * 4);
      for (let row = 0; row < height; row++) {
        const start = ((y + row) * source.width + x) * 4;
        input.copy(crop, row * width * 4, start, start + width * 4);
      }
      const masks = await segmentText({ width, height, rgbaBase64: crop.toString('base64'), sha256: sha256(crop) }, text, signal);
      return masks?.map(mask => {
        const alpha = new Uint8Array(source.width * source.height);
        for (let row = 0; row < height; row++) {
          alpha.set(mask.alpha.subarray(row * width, (row + 1) * width), (y + row) * source.width + x);
        }
        return { ...mask, alpha, width: source.width, height: source.height };
      }) ?? null;
    },
    segmentBox: async (box: SceneNormalizedBox, _label: string | undefined, signal: AbortSignal) => {
      const requestId = `scene-box-${++seq}`;
      const response = await segmenter.segment({
        version: SAM31_VERSION,
        requestId,
        source: samSource,
        mode: 'interactive',
        prompts: {
          foreground: [],
          background: [],
          box: [
            [box.left / SCENE_MODEL_GRID, box.top / SCENE_MODEL_GRID],
            [box.right / SCENE_MODEL_GRID, box.bottom / SCENE_MODEL_GRID],
          ],
        },
      }, signal).catch(() => null);
      return response && response.requestId === requestId ? parseMasks(response, samSource, 'interactive', 'predicted-iou') : null;
    },
    countGlassPanes: async (signal: AbortSignal) => detectGlassPaneBank(samSource, segmenter, signal),
  });
}

/** Worker-side SceneModel cache keyed by (documentRevision, sourceSha256). */
export const workerSceneModelCache = new SceneModelCache();

export function resolveWorkerSceneModel(options: {
  readonly source: GeneralImagePixels;
  readonly documentRevision: string;
  readonly sourceSha256?: string;
  readonly segmenter?: WorkerSceneModelSegmenter;
  readonly cache?: SceneModelCache;
}): SceneModel | null {
  const bytes = decodeGeneralImagePixels(options.source);
  if (!bytes) return null;
  const digest = options.sourceSha256 ?? sha256(bytes);
  const tools = createWorkerSceneModelTools(options.source, digest, options.segmenter);
  return getOrBuildSceneModel(options.cache ?? workerSceneModelCache, {
    pixels: options.source,
    nativeSize: { width: options.source.width, height: options.source.height },
    documentRevision: options.documentRevision,
    sourceSha256: digest,
    tools,
  });
}
