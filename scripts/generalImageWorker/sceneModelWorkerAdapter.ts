import { createHash } from 'node:crypto';
import { decodeGeneralImageBytes, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  getOrBuildSceneModel,
  SCENE_MODEL_GRID,
  SceneModelCache,
  type SceneGlassPaneDetection,
  type SceneModel,
  type SceneModelTools,
  type SceneNormalizedBox,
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
import { isUnreliableSamMask, SAM_NAME_CHECK_MIN_SCORE } from './samRegionCheck';
import { GENERAL_IMAGE_LAYER_PROGRAM_PROTECTED_PROMPTS } from '@/lib/automation/generalImage/deliveryGateTypes';

export interface WorkerSceneModelSegmenter {
  segment(request: Sam31Request, signal: AbortSignal): Promise<Sam31Response>;
  prewarmPhoto?(source: Sam31Request['source'], signal: AbortSignal): Promise<void>;
  readonly failed?: boolean;
}

// The delivery gate's protection prompts (and the bare legacy face) keep every score so a weak person is seen.
const PROTECTION_TEXTS: ReadonlySet<string> = new Set([...GENERAL_IMAGE_LAYER_PROGRAM_PROTECTED_PROMPTS, 'face']);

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
    expectedMode: 'text' | 'interactive',
    expectedScoreKind: 'predicted-iou' | 'detector-confidence',
    // Weak 0.50-0.79 detections cross the transport so the scene model can admit them only with corroboration.
    minScore: number = SAM_NAME_CHECK_MIN_SCORE,
  ): readonly SceneRawSegmentMask[] | null => {
    if (response.version !== SAM31_VERSION || response.mode !== expectedMode
      || response.sourceSha256 !== sourceSha256 || response.width !== source.width || response.height !== source.height
      || response.modelId !== SAM31_MODEL_ID || response.checkpointSha256 !== SAM31_CHECKPOINT_SHA256) return null;
    if (response.detectedCount === 0) return Object.freeze([]);
    const out: SceneRawSegmentMask[] = [];
    for (const raw of response.masks) {
      if (raw.scoreKind !== expectedScoreKind || raw.score < minScore) continue;
      const decoded = decodeGeneralImageBytes(raw.alpha8Base64, source.width * source.height);
      if (!decoded) continue;
      const cleaned = cleanSamMask(decoded, source.width, source.height);
      if (!cleaned.alpha.some(v => v >= 128)) continue;
      const unreliable = cleaned.guarded && isUnreliableSamMask(cleaned.alpha, source.width, source.height, 2);
      out.push(Object.freeze({
        alpha: Uint8Array.from(cleaned.alpha),
        width: source.width,
        height: source.height,
        ...(cleaned.guarded ? { cleanupGuarded: true as const } : {}),
        ...(unreliable ? { unreliable: true as const } : {}),
        score: raw.score,
        scoreKind: raw.scoreKind,
      }));
    }
    // A completed search with nothing above the floor is [], never null (null means the worker failed).
    return Object.freeze(out);
  };

  const segmentText = async (text: string, signal: AbortSignal) => {
    const requestId = `scene-text-${++seq}`;
    const response = await segmenter.segment({
      version: SAM31_VERSION, requestId, source: samSource, mode: 'text', text,
    }, signal).catch(() => null);
    // Protection needs to distinguish a weak person detection from a completed empty search.
    const floor = PROTECTION_TEXTS.has(text) ? 0 : SAM_NAME_CHECK_MIN_SCORE;
    return response?.requestId === requestId ? parseMasks(response, 'text', 'detector-confidence', floor) : null;
  };

  return Object.freeze({
    ...(segmenter.prewarmPhoto ? {
      prewarm: async (signal: AbortSignal) => {
        await segmenter.prewarmPhoto!(samSource, signal).catch(() => undefined);
      },
    } : {}),
    segmentText,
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
      return response && response.requestId === requestId ? parseMasks(response, 'interactive', 'predicted-iou') : null;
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
