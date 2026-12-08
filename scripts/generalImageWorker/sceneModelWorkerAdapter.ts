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
import type { ScenePointPrompt } from '@/lib/automation/generalImage/sceneModelTypes';
import { parseScenePointPrompt } from '@/lib/automation/generalImage/sceneSamProtocol';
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
 * Remembers completed SAM answers by (source sha, size, mode, prompt) so a task that asks the same question again
 * (live runs repeated identical queries 3-6 times, up to 23 calls per photo) reuses the answer. In the service, raw
 * text detections are already cached (`Sam31TextCache`); this memo also covers box and point questions, and skips the
 * decode and `cleanSamMask` work on every repeat. SAM decodes the same
 * cached image embedding for the same prompt, so a remembered answer is the answer a repeat call would give.
 * Only completed searches are kept (an empty search included); failures, aborts and mismatched replies are not.
 * Bounded by entry count and retained mask bytes; least recently used answers go first. Callers get their own
 * copies of the mask bytes, so a caller that edits a mask cannot change a later answer.
 */
export class SceneSamMemo {
  private readonly entries = new Map<string, readonly SceneRawSegmentMask[]>();
  private bytes = 0;
  hits = 0;
  misses = 0;

  constructor(
    readonly maxEntries = 64,
    readonly maxBytes = 32 * 1024 * 1024,
  ) {}

  static key(sourceSha256: string, width: number, height: number, mode: string, prompt: string): string {
    return `${sourceSha256}:${width}x${height}|${mode}|${prompt}`;
  }

  get size(): number { return this.entries.size; }
  get retainedBytes(): number { return this.bytes; }

  get(key: string): readonly SceneRawSegmentMask[] | undefined {
    const masks = this.entries.get(key);
    if (!masks) { this.misses += 1; return undefined; }
    this.hits += 1;
    this.entries.delete(key);
    this.entries.set(key, masks);
    return copyMasks(masks);
  }

  set(key: string, masks: readonly SceneRawSegmentMask[]): void {
    const size = masks.reduce((sum, mask) => sum + mask.alpha.byteLength, 0);
    if (size > this.maxBytes || this.maxEntries < 1) return;
    this.delete(key);
    this.entries.set(key, copyMasks(masks));
    this.bytes += size;
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.maxEntries && this.bytes <= this.maxBytes) break;
      this.delete(oldest);
    }
  }

  private delete(key: string): void {
    const masks = this.entries.get(key);
    if (!masks) return;
    this.entries.delete(key);
    this.bytes -= masks.reduce((sum, mask) => sum + mask.alpha.byteLength, 0);
  }
}

function copyMasks(masks: readonly SceneRawSegmentMask[]): readonly SceneRawSegmentMask[] {
  return Object.freeze(masks.map(mask => Object.freeze({ ...mask, alpha: Uint8Array.from(mask.alpha) })));
}

const gridPoint = ([x, y]: readonly [number, number]): [number, number] => [x / SCENE_MODEL_GRID, y / SCENE_MODEL_GRID];

const gridBox = (box: SceneNormalizedBox): [[number, number], [number, number]] => [
  [box.left / SCENE_MODEL_GRID, box.top / SCENE_MODEL_GRID],
  [box.right / SCENE_MODEL_GRID, box.bottom / SCENE_MODEL_GRID],
];

const boxKey = (box: SceneNormalizedBox) => `${box.left},${box.top},${box.right},${box.bottom}`;

function pointPromptKey(prompt: ScenePointPrompt): string {
  const points = (list: readonly (readonly [number, number])[]) => list.map(([x, y]) => `${x},${y}`).join(';');
  return `fg=${points(prompt.foreground)}|bg=${points(prompt.background)}|box=${prompt.box ? boxKey(prompt.box) : ''}`;
}

/**
 * Adapts the local worker's SAM 3.1 runner and pane-lattice counter to `SceneModelTools`
 * so lazy Tier-1 `PartQuery` grounding shares one cached `SceneModel` per revision.
 */
export function createWorkerSceneModelTools(
  source: GeneralImagePixels,
  sourceSha256: string,
  segmenter: WorkerSceneModelSegmenter | undefined,
  // A long-lived service passes one memo for all requests; otherwise the memo lives as long as these tools.
  memo: SceneSamMemo = new SceneSamMemo(),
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

  const remembered = async (
    mode: 'text' | 'box' | 'points',
    prompt: string,
    signal: AbortSignal,
    run: () => Promise<readonly SceneRawSegmentMask[] | null>,
  ): Promise<readonly SceneRawSegmentMask[] | null> => {
    // An aborted call fails exactly as the segmenter would have failed it.
    if (signal.aborted) return null;
    const key = SceneSamMemo.key(sourceSha256, source.width, source.height, mode, prompt);
    const known = memo.get(key);
    if (known) return known;
    const masks = await run();
    if (masks && !signal.aborted) memo.set(key, masks);
    return masks;
  };

  const interactive = async (
    prefix: string,
    prompts: Extract<Sam31Request, { mode: 'interactive' }>['prompts'],
    signal: AbortSignal,
  ) => {
    const requestId = `${prefix}-${++seq}`;
    const response = await segmenter.segment({
      version: SAM31_VERSION, requestId, source: samSource, mode: 'interactive', prompts,
    }, signal).catch(() => null);
    return response && response.requestId === requestId ? parseMasks(response, 'interactive', 'predicted-iou') : null;
  };

  const segmentText = async (text: string, signal: AbortSignal) => remembered('text', text, signal, async () => {
    const requestId = `scene-text-${++seq}`;
    const response = await segmenter.segment({
      version: SAM31_VERSION, requestId, source: samSource, mode: 'text', text,
    }, signal).catch(() => null);
    // Protection needs to distinguish a weak person detection from a completed empty search.
    const floor = PROTECTION_TEXTS.has(text) ? 0 : SAM_NAME_CHECK_MIN_SCORE;
    return response?.requestId === requestId ? parseMasks(response, 'text', 'detector-confidence', floor) : null;
  });

  return Object.freeze({
    ...(segmenter.prewarmPhoto ? {
      prewarm: async (signal: AbortSignal) => {
        await segmenter.prewarmPhoto!(samSource, signal).catch(() => undefined);
      },
    } : {}),
    segmentText,
    // The label is a description only; SAM's interactive decoder does not read it, so it is not part of the memo key.
    segmentBox: async (box: SceneNormalizedBox, _label: string | undefined, signal: AbortSignal) =>
      remembered('box', boxKey(box), signal, () => interactive('scene-box', {
        foreground: [], background: [], box: gridBox(box),
      }, signal)),
    segmentPoints: async (prompt: ScenePointPrompt, _label: string | undefined, signal: AbortSignal) => {
      const parsed = parseScenePointPrompt(prompt);
      if (!parsed) return null;
      return remembered('points', pointPromptKey(parsed), signal, () => interactive('scene-points', {
        foreground: parsed.foreground.map(gridPoint),
        background: parsed.background.map(gridPoint),
        box: parsed.box ? gridBox(parsed.box) : null,
      }, signal));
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
