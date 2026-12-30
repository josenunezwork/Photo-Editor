import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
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
import {
  parseScenePointPrompt,
  sceneSamAnswerKey,
  sceneSamBoxKey as boxKey,
  sceneSamPointPromptKey as pointPromptKey,
} from '@/lib/automation/generalImage/sceneSamProtocol';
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

interface PackedSceneMask {
  readonly shape: SceneRawSegmentMask;
  readonly packed: Uint8Array;
  readonly length: number;
}

interface SceneSamMemoEntry {
  readonly masks: readonly PackedSceneMask[];
  readonly bytes: number;
}

const EMPTY_ALPHA = new Uint8Array(0);

// The 16,384-entry cap only backstops 0-byte empty answers (32 MB holds ~4,000 packed masks).
// Gzip level 1 preserves non-0/255 values in guarded uncleaned masks that 1-bit packing would lose.
export class SceneSamMemo {
  private readonly entries = new Map<string, SceneSamMemoEntry>();
  private bytes = 0;
  hits = 0;
  misses = 0;

  constructor(
    readonly maxEntries = 16_384,
    readonly maxBytes = 32 * 1024 * 1024,
  ) {}

  static key(sourceSha256: string, width: number, height: number, mode: string, prompt: string): string {
    return sceneSamAnswerKey(sourceSha256, width, height, mode, prompt);
  }

  get size(): number { return this.entries.size; }
  get retainedBytes(): number { return this.bytes; }

  has(key: string): boolean { return this.entries.has(key); }

  get(key: string): readonly SceneRawSegmentMask[] | undefined {
    const entry = this.entries.get(key);
    if (!entry) { this.misses += 1; return undefined; }
    const masks = unpackMasks(entry.masks);
    if (!masks) { this.delete(key); this.misses += 1; return undefined; }
    this.hits += 1;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return masks;
  }

  set(key: string, masks: readonly SceneRawSegmentMask[]): void {
    if (this.maxEntries < 1) return;
    const packed = masks.map((mask): PackedSceneMask => ({
      shape: Object.freeze({ ...mask, alpha: EMPTY_ALPHA }),
      // Copy to an exact-size Uint8Array: Node's gzipSync returns a slice of a 16 KB+ zlib slab that would otherwise stay pinned in memory.
      packed: Uint8Array.from(gzipSync(mask.alpha, { level: 1 })),
      length: mask.alpha.byteLength,
    }));
    const size = packed.reduce((sum, mask) => sum + mask.packed.byteLength, 0);
    if (size > this.maxBytes) return;
    this.delete(key);
    this.entries.set(key, { masks: packed, bytes: size });
    this.bytes += size;
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.maxEntries && this.bytes <= this.maxBytes) break;
      this.delete(oldest);
    }
  }

  private delete(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.bytes -= entry.bytes;
  }
}

function unpackMasks(masks: readonly PackedSceneMask[]): readonly SceneRawSegmentMask[] | null {
  const out: SceneRawSegmentMask[] = [];
  for (const { shape, packed, length } of masks) {
    // A fresh exact-size array per call, so a caller that edits it cannot reach the memo or another caller.
    const alpha = Uint8Array.from(gunzipSync(packed));
    if (alpha.byteLength !== length) return null;
    out.push(Object.freeze({ ...shape, alpha }));
  }
  return Object.freeze(out);
}

export class SceneSamSourceStore {
  private readonly entries = new Map<string, GeneralImagePixels>();
  private chars = 0;
  hits = 0;
  misses = 0;

  constructor(readonly maxEntries = 8, readonly maxChars = 64 * 1024 * 1024) {}

  get size(): number { return this.entries.size; }
  get retainedChars(): number { return this.chars; }

  set(sourceSha256: string, source: GeneralImagePixels): void {
    const chars = source.rgbaBase64.length;
    if (this.maxEntries < 1 || chars > this.maxChars) return;
    const existing = this.entries.get(sourceSha256);
    if (existing) { this.entries.delete(sourceSha256); this.chars -= existing.rgbaBase64.length; }
    this.entries.set(sourceSha256, source);
    this.chars += chars;
    for (const [oldest, held] of this.entries) {
      if (this.entries.size <= this.maxEntries && this.chars <= this.maxChars) break;
      this.entries.delete(oldest);
      this.chars -= held.rgbaBase64.length;
    }
  }

  get(sourceSha256: string): GeneralImagePixels | undefined {
    const source = this.entries.get(sourceSha256);
    if (!source) { this.misses += 1; return undefined; }
    this.hits += 1;
    this.entries.delete(sourceSha256);
    this.entries.set(sourceSha256, source);
    return source;
  }
}

export type SceneSamQuestion =
  | { readonly mode: 'text'; readonly text: string }
  | { readonly mode: 'box'; readonly box: SceneNormalizedBox }
  | { readonly mode: 'points'; readonly prompt: ScenePointPrompt };

export function sceneSamMemoKey(
  sourceSha256: string, width: number, height: number, question: SceneSamQuestion,
): string | null {
  if (question.mode === 'text') return SceneSamMemo.key(sourceSha256, width, height, 'text', question.text);
  if (question.mode === 'box') return SceneSamMemo.key(sourceSha256, width, height, 'box', boxKey(question.box));
  const parsed = parseScenePointPrompt(question.prompt);
  return parsed ? SceneSamMemo.key(sourceSha256, width, height, 'points', pointPromptKey(parsed)) : null;
}

export function rememberedSceneSamAnswer(
  memo: SceneSamMemo, source: Pick<GeneralImagePixels, 'width' | 'height'>, sourceSha256: string, question: SceneSamQuestion,
): readonly SceneRawSegmentMask[] | undefined {
  const key = sceneSamMemoKey(sourceSha256, source.width, source.height, question);
  return key !== null && memo.has(key) ? memo.get(key) : undefined;
}

const gridPoint = ([x, y]: readonly [number, number]): [number, number] => [x / SCENE_MODEL_GRID, y / SCENE_MODEL_GRID];

const gridBox = (box: SceneNormalizedBox): [[number, number], [number, number]] => [
  [box.left / SCENE_MODEL_GRID, box.top / SCENE_MODEL_GRID],
  [box.right / SCENE_MODEL_GRID, box.bottom / SCENE_MODEL_GRID],
];

export function createWorkerSceneModelTools(
  source: GeneralImagePixels,
  sourceSha256: string,
  segmenter: WorkerSceneModelSegmenter | undefined,
  memo: SceneSamMemo = new SceneSamMemo(),
): SceneModelTools {
  if (!segmenter || segmenter.failed === true) return Object.freeze({});
  let seq = 0;
  const samSource = { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64, sha256: sourceSha256 };

  const parseMasks = (
    response: Sam31Response,
    expectedMode: 'text' | 'interactive',
    expectedScoreKind: 'predicted-iou' | 'detector-confidence',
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
    return Object.freeze(out);
  };

  const remembered = async (
    question: SceneSamQuestion,
    signal: AbortSignal,
    run: () => Promise<readonly SceneRawSegmentMask[] | null>,
  ): Promise<readonly SceneRawSegmentMask[] | null> => {
    if (signal.aborted) return null;
    const key = sceneSamMemoKey(sourceSha256, source.width, source.height, question);
    if (key === null) return null;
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

  const segmentText = async (text: string, signal: AbortSignal) => remembered({ mode: 'text', text }, signal, async () => {
    const requestId = `scene-text-${++seq}`;
    const response = await segmenter.segment({
      version: SAM31_VERSION, requestId, source: samSource, mode: 'text', text,
    }, signal).catch(() => null);
    // Protection prompts use score floor 0 so weak person detections are never conflated with a completed empty search.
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
    segmentBox: async (box: SceneNormalizedBox, _label: string | undefined, signal: AbortSignal) =>
      remembered({ mode: 'box', box }, signal, () => interactive('scene-box', {
        foreground: [], background: [], box: gridBox(box),
      }, signal)),
    segmentPoints: async (prompt: ScenePointPrompt, _label: string | undefined, signal: AbortSignal) => {
      const parsed = parseScenePointPrompt(prompt);
      if (!parsed) return null;
      return remembered({ mode: 'points', prompt: parsed }, signal, () => interactive('scene-points', {
        foreground: parsed.foreground.map(gridPoint),
        background: parsed.background.map(gridPoint),
        box: parsed.box ? gridBox(parsed.box) : null,
      }, signal));
    },
    countGlassPanes: async (signal: AbortSignal) => detectGlassPaneBank(samSource, segmenter, signal),
  });
}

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
