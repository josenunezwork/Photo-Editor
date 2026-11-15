import { ASK_STARTER_THUMBNAIL_CSS_PX } from '@/engine/askDraftPreview';
import type { DraftThumbnailSampler, ReadbackPixels } from '@/engine/Compositor';
import { creativeStreamedSourceShapeIsEligibleV1 } from '@/lib/automation/agent/creative/regions/regionalCorrectionAdmission';
import { classifyCreativePartnerExistingGraphV1 } from '@/lib/automation/agent/creativePartner/existingGraphAdmission';
import { CREATIVE_ASSIGNMENT_COMPILER_V1 } from '@/lib/automation/agent/creativePartner/ownedGraphCompiler';
import {
  analysePhotoStatistics,
  autoCorrection,
  autoCorrectionKind,
  type PhotoStatistics,
} from '@/lib/automation/agent/creativePartner/photoStatistics';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { Document } from '@/model/Document';
import { askOnDeviceGraphV1, askOnDeviceServesV1 } from '@/ui/automation/agentRun/creative/partner/askOnDevice';
import {
  createCreativePartnerSelectionNeutralCompilerV1,
  creativePartnerDocumentWithoutSelectionV1,
  creativePartnerSelectionIdentityV1,
} from '@/ui/canvas/agent/creativePartnerSelectionContext';

export interface CreativePartnerStarterThumbnailRenderer {
  createDraftThumbnailSampler(document: Document, longEdge: number): DraftThumbnailSampler | null;
  getSourceRevision(layerId: string): number;
  readonly resources: Readonly<{
    getTexture(layerId: string): unknown;
    getMaskGeneration(layerId: string): number;
  }>;
}

export interface CreativePartnerStarterThumbnailSourceV1 {
  readonly document: Document;
  readonly renderer: CreativePartnerStarterThumbnailRenderer;
  readonly contentKey: string;
}

export interface AskStarterThumbnailItemV1 {
  readonly text: string;
  readonly group?: 'fixes' | 'moods' | 'finishing';
}

export interface RenderAskStarterThumbnailsBatchInputV1 {
  readonly source: CreativePartnerStarterThumbnailSourceV1;
  readonly starters: readonly AskStarterThumbnailItemV1[];
  readonly dpr?: number;
  readonly sliceSize?: number;
  readonly peekPhotoStatistics?: () => PhotoStatistics | null;
  readonly isCurrent?: () => boolean;
  readonly signal: AbortSignal;
  readonly encodePixels?: (pixels: ReadbackPixels) => string | null;
  readonly onPlain?: (plainUrl: string) => void;
  readonly onLook: (starterText: string, url: string | null) => void;
  readonly onRanked?: (texts: readonly string[]) => void;
}

const SELECTION_NEUTRAL_COMPILER = createCreativePartnerSelectionNeutralCompilerV1(CREATIVE_ASSIGNMENT_COMPILER_V1);
const PHOTO_STATISTICS_MAX_EDGE = 256;
const DEFAULT_SLICE_SIZE = 1;

const modelKeyCache = new WeakMap<Document, string>();
const binaryTokens = new WeakMap<object, number>();
let nextBinaryToken = 1;

function binaryToken(value: object): number {
  let token = binaryTokens.get(value);
  if (token === undefined) {
    token = nextBinaryToken++;
    binaryTokens.set(value, token);
  }
  return token;
}

function visualJsonReplacer(_key: string, value: unknown): unknown {
  if (value !== null && typeof value === 'object' && ArrayBuffer.isView(value)) {
    return { view: value.constructor.name, byteLength: value.byteLength, token: binaryToken(value) };
  }
  return value;
}

/**
 * Hashes only the document properties that change rendered output or starter
 * compilation, so layer renames, active-layer switches, guides, DPI and store
 * viewport/tool ticks never re-render starter thumbnails.
 */
export function askStarterModelKey(document: Document): string {
  const cached = modelKeyCache.get(document);
  if (cached !== undefined) return cached;
  const key = JSON.stringify({
    id: document.id,
    width: document.width,
    height: document.height,
    selection: creativePartnerSelectionIdentityV1(document.selection),
    lutAssets: document.lutAssets ?? null,
    layers: document.layers.map((layer, index) => ({
      id: layer.id,
      type: layer.type,
      parentId: layer.parentId,
      visible: layer.visible,
      opacity: layer.opacity,
      blendMode: layer.blendMode,
      clipToBelow: layer.clipToBelow,
      blendIf: layer.blendIf,
      offset: layer.offset,
      size: layer.size,
      sourceSize: layer.sourceSize,
      rotation: layer.rotation,
      quad: layer.quad ?? null,
      hasMask: layer.hasMask,
      maskEnabled: layer.maskEnabled,
      maskLinked: layer.maskLinked,
      adjustmentScope: layer.adjustmentScope,
      adjustmentSelection: layer.adjustmentSelection ?? null,
      // A locked single-layer S2 document refuses effect attachment on click; keep the tile honest.
      baseLocked: index === 0 && document.layers.length === 1 && layer.effects.length > 0 ? layer.locked : false,
      effects: layer.effects,
      styles: layer.styles,
      text: layer.text ?? null,
      vector: layer.vector ?? null,
      smartObject: layer.smartObject ?? null,
    })),
  }, visualJsonReplacer);
  modelKeyCache.set(document, key);
  return key;
}

export function askStarterPhotoContentKey(
  document: Document,
  renderer: Pick<CreativePartnerStarterThumbnailRenderer, 'getSourceRevision' | 'resources'>,
): string {
  const layerRevisions = document.layers
    .map(layer => `${layer.id}:${renderer.resources.getTexture(layer.id) ? 1 : 0}:${renderer.getSourceRevision(layer.id)}:${renderer.resources.getMaskGeneration(layer.id)}`)
    .join('|');
  return `${askStarterModelKey(document)}#${layerRevisions}`;
}

function uniqueThumbId(existingIds: ReadonlySet<string>, base: string): string {
  let candidate = base;
  let suffix = 1;
  while (existingIds.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

/**
 * Compiles `starterText` through the exact local planner and selection-neutral
 * owned-graph compiler used when clicking a starting point, so tile parameters
 * and document-unit scaling match the draft pixel-for-pixel.
 */
export function compileAskStarterDocumentV1(
  document: Document,
  starterText: string,
  photoStatistics: PhotoStatistics | null = null,
): Document | null {
  const correctionKind = autoCorrectionKind(starterText);
  if (correctionKind && photoStatistics && autoCorrection(photoStatistics, correctionKind).length === 0) {
    return document;
  }

  const starterPhoto = { documentId: document.id, width: document.width, height: document.height };
  const graph = askOnDeviceGraphV1(starterText, starterPhoto, photoStatistics);
  if (!graph) {
    return photoStatistics && askOnDeviceServesV1(starterText, starterPhoto, photoStatistics) ? document : null;
  }

  return compileAskStarterGraphDocumentV1(document, graph);
}

/** Compiles only mask-free local graphs; this render shape carries no publication authority. */
export function compileAskStarterGraphDocumentV1(document: Document, graph: CreativeAssignmentGraphV1): Document | null {
  if (graph.regions.length || graph.protection || graph.operations.some(operation => operation.scope.kind !== 'whole-photo')) return null;
  if (document.layers.length === 0 || document.width < 1 || document.height < 1) {
    return null;
  }
  const plain = creativePartnerDocumentWithoutSelectionV1(document);
  const pristine = creativeStreamedSourceShapeIsEligibleV1(plain, Number.MAX_SAFE_INTEGER);
  const topology = pristine ? null : classifyCreativePartnerExistingGraphV1(plain);
  if (!pristine && (topology?.code !== 'topology-supported' || (topology.tier === 'S2' && plain.layers[0]!.locked))) {
    return null;
  }
  const tier = pristine ? 'S0' : topology?.code === 'topology-supported' ? topology.tier : null;
  if (!tier) return null;

  const existingIds = new Set(plain.layers.flatMap(layer => [layer.id, ...layer.effects.map(effect => effect.id)]));
  const globals = graph.operations.filter(operation => operation.scope.kind === 'whole-photo');
  const compiled = SELECTION_NEUTRAL_COMPILER.compile({
    sourceDocument: document,
    anchorDocument: document,
    graph,
    regions: [],
    attemptOrigin: 'local',
    documentUnitInstanceIds: graph.operations.map(operation => operation.instanceId),
    ownedIds: {
      strategy: 'masked-adjustment-v1',
      baseLayerId: plain.layers[0]!.id,
      adjustmentLayerId: tier === 'S3' || tier === 'S4' ? uniqueThumbId(existingIds, 'ask-starter-thumb-adjustment') : null,
      protectionLayerId: null,
      globalEffects: globals.map((operation, index) => ({
        instanceId: operation.instanceId,
        effectId: uniqueThumbId(existingIds, `ask-starter-thumb-effect-${index}`),
      })),
      regionAdjustments: [],
    },
  });
  return compiled.code === 'compiled' ? compiled.document : null;
}

/**
 * Bounds a thumbnail readback to `analysePhotoStatistics`'s 256 × 256 ceiling and
 * mirrors `creativePartnerPhotoStatistics` selection coverage when cached stats are absent.
 */
export function computeAskStarterFallbackStatistics(document: Document, sample: ReadbackPixels): PhotoStatistics | null {
  if (sample.width < 1 || sample.height < 1 || sample.data.length !== sample.width * sample.height * 4) {
    return null;
  }
  let width = sample.width;
  let height = sample.height;
  let rgba: Uint8Array = sample.data;

  if (width * height > PHOTO_STATISTICS_MAX_EDGE * PHOTO_STATISTICS_MAX_EDGE) {
    const scale = Math.min(1, PHOTO_STATISTICS_MAX_EDGE / Math.max(width, height));
    const nextWidth = Math.max(1, Math.floor(width * scale));
    const nextHeight = Math.max(1, Math.floor(height * scale));
    const resampled = new Uint8Array(nextWidth * nextHeight * 4);
    for (let y = 0; y < nextHeight; y += 1) {
      const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / nextHeight));
      for (let x = 0; x < nextWidth; x += 1) {
        const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / nextWidth));
        const srcOffset = (sy * width + sx) * 4;
        const dstOffset = (y * nextWidth + x) * 4;
        resampled[dstOffset] = rgba[srcOffset]!;
        resampled[dstOffset + 1] = rgba[srcOffset + 1]!;
        resampled[dstOffset + 2] = rgba[srcOffset + 2]!;
        resampled[dstOffset + 3] = rgba[srcOffset + 3]!;
      }
    }
    width = nextWidth;
    height = nextHeight;
    rgba = resampled;
  }

  const selection = document.selection;
  if (!selection) {
    return analysePhotoStatistics(rgba, undefined, { width, height });
  }
  const coverage = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(selection.height - 1, Math.floor(((y + 0.5) * selection.height) / height));
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(selection.width - 1, Math.floor(((x + 0.5) * selection.width) / width));
      coverage[y * width + x] = Math.round((selection.data[sy * selection.width + sx] ?? 0) * 255);
    }
  }
  return analysePhotoStatistics(rgba, coverage);
}

export interface AskStarterCrop {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Finds the most changed window; transparent RGB and sub-byte noise cannot offer a fix. */
export function chooseAskStarterCrop(before: ReadbackPixels, after: ReadbackPixels): AskStarterCrop | null {
  const { width, height } = before;
  if (width < 1 || height < 1 || after.width !== width || after.height !== height
    || before.data.length !== width * height * 4 || after.data.length !== before.data.length) return null;
  const stride = width + 1;
  const sums = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let row = 0;
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const alpha = Math.min(before.data[offset + 3]!, after.data[offset + 3]!) / 255;
      const difference = Math.max(Math.abs(before.data[offset]! - after.data[offset]!), Math.abs(before.data[offset + 1]! - after.data[offset + 1]!), Math.abs(before.data[offset + 2]! - after.data[offset + 2]!)) * alpha;
      row += difference;
      sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1]! + row;
    }
  }
  const cropHeight = Math.max(1, Math.floor(Math.min(height * 0.65, width / 1.4)));
  const cropWidth = Math.max(1, Math.min(width, Math.round(cropHeight * 1.4)));
  let best: AskStarterCrop | null = null;
  let bestScore = -1;
  let bestDistance = Infinity;
  for (let y = 0; y <= height - cropHeight; y += 1) {
    for (let x = 0; x <= width - cropWidth; x += 1) {
      const sum = sums[(y + cropHeight) * stride + x + cropWidth]! - sums[y * stride + x + cropWidth]!
        - sums[(y + cropHeight) * stride + x]! + sums[y * stride + x]!;
      const score = sum / (cropWidth * cropHeight);
      const distance = (x + cropWidth / 2 - width / 2) ** 2 + (y + cropHeight / 2 - height / 2) ** 2;
      if (score > bestScore + 1e-6 || Math.abs(score - bestScore) <= 1e-6 && distance < bestDistance) {
        bestScore = score;
        bestDistance = distance;
        best = { x, y, width: cropWidth, height: cropHeight };
      }
    }
  }
  // Two display levels averaged over the best window excludes imperceptible corrections.
  return bestScore >= 2 ? best : null;
}

export interface AskStarterDifference {
  readonly score: number;
  readonly signature: Float32Array;
}

/** Average signed display changes into a common grid so texture and different crops cannot hide duplicate looks. */
export function measureAskStarterDifference(before: ReadbackPixels, after: ReadbackPixels): AskStarterDifference {
  const edge = 12;
  const signature = new Float32Array(edge * edge * 3);
  const counts = new Uint32Array(edge * edge);
  for (let y = 0; y < before.height; y += 1) {
    for (let x = 0; x < before.width; x += 1) {
      const pixel = (y * before.width + x) * 4;
      const cell = Math.floor(y * edge / before.height) * edge + Math.floor(x * edge / before.width);
      const alpha = Math.min(before.data[pixel + 3]!, after.data[pixel + 3]!) / 255;
      counts[cell]!++;
      for (let channel = 0; channel < 3; channel += 1) {
        signature[cell * 3 + channel]! += (after.data[pixel + channel]! - before.data[pixel + channel]!) * alpha;
      }
    }
  }
  let score = 0;
  let cells = 0;
  for (let cell = 0; cell < counts.length; cell += 1) {
    if (!counts[cell]) continue;
    for (let channel = 0; channel < 3; channel += 1) signature[cell * 3 + channel]! /= counts[cell]!;
    score += Math.max(Math.abs(signature[cell * 3]!), Math.abs(signature[cell * 3 + 1]!), Math.abs(signature[cell * 3 + 2]!));
    cells += 1;
  }
  return { score: cells ? score / cells : 0, signature };
}

/** Looks that remove the photo's colour: at most one leads the row, and each counts for less when ranked. */
const MONOCHROME_STARTER_TEXTS: ReadonlySet<string> = new Set(['noir', 'sepia']);

/** Strongest useful member of each family first; every later option must look different from all earlier ones. */
export function rankAskStarterLooks<T extends AskStarterThumbnailItemV1 & AskStarterDifference>(candidates: readonly T[]): T[] {
  // Removing colour is always the largest change, so unweighted it would win every photo's row.
  const weight = (item: T) => item.score * (MONOCHROME_STARTER_TEXTS.has(item.text) ? 0.4 : 1);
  const sorted = candidates.filter(item => item.score >= 2).sort((a, b) => weight(b) - weight(a) || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
  const selected: T[] = [];
  const add = (candidate: T) => {
    if (selected.some(earlier => {
      let distance = 0;
      for (let i = 0; i < candidate.signature.length; i += 3) {
        distance += Math.max(Math.abs(candidate.signature[i]! - earlier.signature[i]!),
          Math.abs(candidate.signature[i + 1]! - earlier.signature[i + 1]!),
          Math.abs(candidate.signature[i + 2]! - earlier.signature[i + 2]!));
      }
      return distance / (candidate.signature.length / 3) < Math.max(3, Math.min(candidate.score, earlier.score) * 0.5);
    })) return;
    selected.push(candidate);
  };
  for (const group of ['fixes', 'moods', 'finishing'] as const) {
    for (const candidate of sorted.filter(item => item.group === group)) {
      if (MONOCHROME_STARTER_TEXTS.has(candidate.text) && selected.some(item => MONOCHROME_STARTER_TEXTS.has(item.text))) continue;
      const count = selected.length;
      add(candidate);
      if (selected.length > count) break;
    }
  }
  for (const candidate of sorted.filter(item => item.group)) add(candidate);
  for (const candidate of sorted.filter(item => !item.group)) add(candidate);
  return selected;
}

/** Copies display readbacks only; all colour operations remain in the GL sampler. */
export function splitAskStarterPixels(before: ReadbackPixels, after: ReadbackPixels, crop: AskStarterCrop): ReadbackPixels {
  const data = new Uint8Array(crop.width * crop.height * 4);
  const middle = Math.floor(crop.width / 2);
  for (let y = 0; y < crop.height; y += 1) {
    for (let x = 0; x < crop.width; x += 1) {
      const source = x < middle ? before.data : after.data;
      const offset = ((crop.y + y) * before.width + crop.x + x) * 4;
      const target = (y * crop.width + x) * 4;
      data[target] = source[offset]!;
      data[target + 1] = source[offset + 1]!;
      data[target + 2] = source[offset + 2]!;
      data[target + 3] = source[offset + 3]!;
    }
  }
  return { width: crop.width, height: crop.height, data };
}

export function encodeAskStarterThumbnailUrl(
  pixels: ReadbackPixels,
  scratchCanvas?: HTMLCanvasElement | null,
): string | null {
  if (typeof document === 'undefined' || pixels.width < 1 || pixels.height < 1) {
    return null;
  }
  const expectedLength = pixels.width * pixels.height * 4;
  if (pixels.data.length !== expectedLength) {
    return null;
  }
  const canvas = scratchCanvas ?? document.createElement('canvas');
  if (canvas.width !== pixels.width) canvas.width = pixels.width;
  if (canvas.height !== pixels.height) canvas.height = pixels.height;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    return null;
  }
  if (!ctx || typeof ImageData === 'undefined') {
    return null;
  }
  const clamped = new Uint8ClampedArray(expectedLength);
  clamped.set(pixels.data);
  ctx.putImageData(new ImageData(clamped, pixels.width, pixels.height), 0, 0);

  let opaque = true;
  for (let index = 3; index < pixels.data.length; index += 4) {
    if (pixels.data[index] !== 255) {
      opaque = false;
      break;
    }
  }
  return opaque ? canvas.toDataURL('image/jpeg', 0.88) : canvas.toDataURL('image/png');
}

function yieldToMain(signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(!signal.aborted);
    }, 0);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function renderAskStarterThumbnailsBatchV1(
  input: RenderAskStarterThumbnailsBatchInputV1,
): Promise<void> {
  if (input.signal.aborted || input.starters.length === 0) {
    return;
  }
  if (!(await yieldToMain(input.signal))) {
    return;
  }
  const stillCurrent = () => !input.signal.aborted && (!input.isCurrent || input.isCurrent());
  if (!stillCurrent()) {
    return;
  }

  const dpr = Number.isFinite(input.dpr) && (input.dpr ?? 0) > 0 ? Math.min(3, input.dpr!) : 1;
  const longEdge = Math.max(1, Math.round(ASK_STARTER_THUMBNAIL_CSS_PX * dpr));
  const sliceSize = Math.max(1, Math.floor(input.sliceSize ?? DEFAULT_SLICE_SIZE));
  const sampler = input.source.renderer.createDraftThumbnailSampler(input.source.document, longEdge);
  if (!sampler) {
    return;
  }

  try {
    if (input.source.document.width * input.source.document.height >= 4_000_000) {
      if (!(await yieldToMain(input.signal)) || !stillCurrent()) {
        return;
      }
    }
    const scratchCanvas = !input.encodePixels && typeof document !== 'undefined'
      ? document.createElement('canvas')
      : null;
    const encode = input.encodePixels ?? ((pixels: ReadbackPixels) => encodeAskStarterThumbnailUrl(pixels, scratchCanvas));

    const plainPixels = sampler.sample(input.source.document);
    const plainUrl = encode(plainPixels);
    if (!plainUrl || !stillCurrent()) {
      return;
    }
    input.onPlain?.(plainUrl);

    if (!(await yieldToMain(input.signal)) || !stillCurrent()) {
      return;
    }

    let statistics = input.peekPhotoStatistics?.() ?? null;
    let statisticsComputed = statistics !== null;
    let renderedInSlice = 0;
    const looks: (AskStarterThumbnailItemV1 & AskStarterDifference & { url: string })[] = [];

    for (let index = 0; index < input.starters.length; index += 1) {
      if (!stillCurrent()) {
        return;
      }
      const starter = input.starters[index]!;
      if (!statisticsComputed) {
        statistics = computeAskStarterFallbackStatistics(input.source.document, plainPixels);
        statisticsComputed = true;
      }
      const compiled = compileAskStarterDocumentV1(input.source.document, starter.text, statistics);
      if (!compiled) {
        input.onLook(starter.text, null);
        continue;
      }
      if (compiled === input.source.document) {
        input.onLook(starter.text, null);
        continue;
      }
      const lookPixels = sampler.sample(compiled);
      const crop = chooseAskStarterCrop(plainPixels, lookPixels);
      const lookUrl = crop ? encode(splitAskStarterPixels(plainPixels, lookPixels, crop)) : null;
      if (!stillCurrent()) {
        return;
      }
      if (lookUrl) looks.push({ ...starter, ...measureAskStarterDifference(plainPixels, lookPixels), url: lookUrl });
      else input.onLook(starter.text, null);
      renderedInSlice += 1;
      if (renderedInSlice >= sliceSize && index + 1 < input.starters.length) {
        renderedInSlice = 0;
        if (!(await yieldToMain(input.signal))) {
          return;
        }
      }
    }
    if (!stillCurrent()) return;
    const ranked = rankAskStarterLooks(looks);
    input.onRanked?.(ranked.map(item => item.text));
    for (const look of looks) {
      if (!stillCurrent()) return;
      input.onLook(look.text, ranked.includes(look) ? look.url : null);
    }
  } finally {
    sampler.dispose();
  }
}
