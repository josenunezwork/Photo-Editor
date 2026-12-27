/**
 * Draws on one photo what the CPU path cannot: a recorded Look, a filter without a kernel, or a text or logo with a
 * shadow, a turn or a blend mode. It is the editor's own renderer on a canvas of its own, so the open photo is never
 * touched and a repeat looks as the editor drew it. Main thread only.
 */

import { Compositor } from '@/engine/Compositor';
import { getPreset, instantiateOpPresetNodes, isSupportedOpPresetNode, loadCustomPresets, opPresetInstanceKey, type OpPreset, type OpPresetNode } from '@/engine/ops/presets';
import { createAdjustmentNode, hasOp } from '@/engine/ops/registry';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { FORMER_LOOKS } from '@/lib/effect/formerLooks';
import { loadLookPhotoAdaptation } from '@/lib/shell/lookPhotoAdaptationLoader';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';

import type { RecordedLookLeftV1, RecordedLookPartV1 } from './recordedAutomationTypes';
import type { RecordedEffectPainterV1, RecordedEffectStepV1, RecordedLayerPainterV1, RecordedRasterV1 } from './recordedDocumentRender';

/** A run draws photo after photo on one renderer; its graphics memory is given back this long after the last one. */
const IDLE_MS = 5_000;

let renderer: Compositor | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;

function release(): void {
  clearTimeout(idle);
  renderer?.dispose();
  renderer = null;
}

/** The Look's `nodes` with what a person changed about them; none when this Look has no such part any more. */
function asLeft(nodes: readonly AdjustmentNode[], parts: readonly RecordedLookPartV1[]): AdjustmentNode[] {
  const partAt = new Map(parts.map(({ at, node }) => [at, node]));
  if (parts.some(({ at, node }) => !nodes[at] || (node !== null && node.type !== nodes[at].type))) return [];
  return nodes.flatMap((node, index): AdjustmentNode[] => {
    const part = partAt.get(index);
    if (part === undefined) return [node];
    return part === null ? [] : [{ ...node, params: { ...node.params, ...structuredClone(part.params) } as AdjustmentNode['params'], opacity: part.opacity ?? node.opacity }];
  });
}

/** One of the app's Looks, or a saved one. */
const lookOf = (presetId: string) => getPreset(presetId) ?? loadCustomPresets().find((entry) => entry.id === presetId);

const LOOK_COMPARE_BUDGET = { maxDepth: 16, maxNodes: 4_000, maxStringCodeUnits: 64_000, maxUtf8Bytes: 64_000 } as const;

function normalizedLookNodes(nodes: readonly OpPresetNode[]): string | null {
  try {
    return canonicalStableJson(
      nodes.filter(isSupportedOpPresetNode).map(({ enabled, opacity, params, type }) => ({
        enabled: enabled ?? true,
        opacity: opacity ?? 1,
        params: params ?? {},
        type,
      })),
      LOOK_COMPARE_BUDGET,
    );
  } catch {
    return null;
  }
}

/**
 * The Look to apply for a recorded step: uses the stored Look only if it is still the same
 * (same name and settings), otherwise uses the copy carried with the step. A step without a copy is older than the
 * Looks' present settings and keeps the former ones.
 */
export function resolveRecordedLookPreset(presetId: string, look?: RecordedLookLeftV1): OpPreset | undefined {
  const stored = lookOf(presetId);
  if (!look?.preset) return FORMER_LOOKS.find(({ id }) => id === presetId) ?? stored;
  const carried: OpPreset = {
    id: presetId,
    label: look.preset.name,
    nodes: look.preset.nodes.map(({ enabled, opacity, params, type }) => ({
      type: type as OpPresetNode['type'],
      params: structuredClone(params) as OpPresetNode['params'],
      ...(opacity !== undefined ? { opacity } : {}),
      ...(enabled !== undefined ? { enabled } : {}),
    })),
  };
  if (stored && stored.label === carried.label) {
    const storedNodes = normalizedLookNodes(stored.nodes);
    if (storedNodes !== null && storedNodes === normalizedLookNodes(carried.nodes)) return stored;
  }
  return carried;
}

/** Whether the step's Look was deleted, or was saved on another device, with no carried copy. Opening the photo would not help then. */
export function isRecordedLookMissing(step: RecordedEffectStepV1, look?: RecordedLookLeftV1): boolean {
  return step.type === 'apply-look-preset' && !resolveRecordedLookPreset(step.presetId, look);
}

/** The step's adjustments as the editor puts them on a photo; a Look is fitted to the photo it lands on. */
async function nodesOf(step: RecordedEffectStepV1, gl: Compositor, photo: Document, look: RecordedLookLeftV1 | undefined): Promise<AdjustmentNode[]> {
  if (step.type === 'apply-look-preset') {
    const preset = resolveRecordedLookPreset(step.presetId, look);
    if (!preset) return [];
    const { lookPhotoAdaptation } = await loadLookPhotoAdaptation();
    // One key for every photo, so grain and other chance patterns are the same each time a photo is drawn.
    const nodes = instantiateOpPresetNodes(preset, opPresetInstanceKey('recorded', 0, 'photo', preset.id),
      lookPhotoAdaptation(gl.captureCompositeSample(photo, 256)), look?.strength, getPreset(preset.id) !== undefined);
    return look?.parts ? asLeft(nodes, look.parts) : nodes;
  }
  if (!hasOp(step.op)) return [];
  const node = createAdjustmentNode(step.op);
  return [{ ...node, params: { ...node.params, ...structuredClone(step.params) } as AdjustmentNode['params'], opacity: (step.opacityBps ?? 10_000) / 10_000 }];
}

function canvas2d(width: number, height: number): CanvasRenderingContext2D {
  const context = Object.assign(document.createElement('canvas'), { width, height }).getContext('2d');
  if (!context) throw new Error('No 2D canvas context.');
  context.imageSmoothingQuality = 'high';
  return context;
}

function resized({ data, height, width }: RecordedRasterV1, to: Readonly<{ width: number; height: number }>): RecordedRasterV1 {
  const from = canvas2d(width, height), into = canvas2d(to.width, to.height);
  from.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  into.drawImage(from.canvas, 0, 0, to.width, to.height);
  return { width: to.width, height: to.height, data: new Uint8Array(into.getImageData(0, 0, to.width, to.height).data.buffer) };
}

/** The photo, and with it `over`, as `edited` leaves them. Null when it cannot be drawn here (too large for the graphics card, or its context is gone). */
async function drawnBy(source: RecordedRasterV1, over: Readonly<{ layer: Layer; pixels: RecordedRasterV1 }> | null,
  edited: (photo: Document, gl: Compositor) => Promise<Layer[] | null>): Promise<RecordedRasterV1 | null> {
  clearTimeout(idle);
  try {
    if (renderer?.isContextLost()) release();
    const gl = renderer ??= new Compositor(document.createElement('canvas'));
    const { width, height } = source;
    if (Math.max(width, height, over?.pixels.width ?? 0, over?.pixels.height ?? 0) > gl.caps.maxTextureSize) return null;
    const own = createRasterLayer({ name: 'Photo', width, height });
    try {
      gl.uploadPixelsToLayer(own.id, width, height, source.data);
      if (over) gl.uploadPixelsToLayer(over.layer.id, over.pixels.width, over.pixels.height, over.pixels.data);
      const photo = createDocument({ name: 'Photo', width, height, layers: [own] });
      const layers = await edited(photo, gl);
      if (!layers || gl.isContextLost()) return null;
      gl.invalidate();
      const drawn = gl.readCompositePixelsSrgb({ ...photo, layers, revision: photo.revision + 1 });
      return gl.isContextLost() ? null : { width, height, data: Uint8Array.from(drawn.data) } satisfies RecordedRasterV1;
    } finally {
      gl.disposeLayerResource(own.id);
      if (over) gl.disposeLayerResource(over.layer.id);
    }
  } catch {
    release();
    return null;
  } finally {
    idle = setTimeout(release, IDLE_MS);
  }
}

export const drawRecordedEffectV1: RecordedEffectPainterV1 = async (source, step, photoSize, look) => {
  if (photoSize && photoSize.width !== source.width) {
    // Blocks, blurs and grain are sized in the photo's pixels, so a small copy is drawn at the photo's size and shrunk again.
    const drawn = await drawRecordedEffectV1(resized(source, photoSize), step, undefined, look);
    return drawn && resized(drawn, source);
  }
  return drawnBy(source, null, async (photo, gl) => {
    const effects = await nodesOf(step, gl, photo, look);
    return effects.length > 0 ? [{ ...photo.layers[0]!, effects }] : null;
  });
};

export const drawRecordedLayerV1: RecordedLayerPainterV1 = async (source, { angle, blendMode, middle, opacity, pixels, size, styles, styleScale }) => {
  const { scaledStyles } = await import('@/lib/document/documentGeometry');
  const { width, height } = size ?? pixels;
  const layer: Layer = {
    ...createRasterLayer({ name: 'Layer', width, height, blendMode, opacity, rotation: angle, offset: { x: middle.x - width / 2, y: middle.y - height / 2 } }),
    sourceSize: { w: pixels.width, h: pixels.height },
    styles: scaledStyles(styles.map(({ params, type }, index) => ({ id: 'style-' + index.toString(), type, enabled: true, params: { ...params } })), styleScale),
  };
  return drawnBy(source, { layer, pixels }, (photo) => Promise.resolve([...photo.layers, layer]));
};
