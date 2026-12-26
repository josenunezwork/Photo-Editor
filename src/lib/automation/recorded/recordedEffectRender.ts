/**
 * Draws on one photo what the CPU path cannot: a recorded Look, a filter without a kernel, or a text or logo with a
 * shadow, a turn or a blend mode. It is the editor's own renderer on a canvas of its own, so the open photo is never
 * touched and a repeat looks as the editor drew it. Main thread only.
 */

import { Compositor } from '@/engine/Compositor';
import { BUILTIN_LOOK_REVISION, getPreset, instantiateOpPresetNodes, loadCustomPresets, opPresetInstanceKey, type OpPreset } from '@/engine/ops/presets';
import { createAdjustmentNode, hasOp } from '@/engine/ops/registry';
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

/** Pre-retune definitions of built-in Looks whose settings changed at revision 2, kept so older recordings stay unchanged. */
const LEGACY_BUILTIN_LOOKS = new Map<string, OpPreset>([
  { id: 'vivid', label: 'Vivid', nodes: [{ type: 'vibrance', params: { vibrance: 0.4, saturation: 0.1 } }, { type: 'brightness-contrast', params: { contrast: 0.12 } }] },
  { id: 'dramatic', label: 'Dramatic', nodes: [{ type: 'brightness-contrast', params: { contrast: 0.22 } }, { type: 'vibrance', params: { vibrance: 0.25 } }, { type: 'sharpen', params: { stdDev: 0.9, scale: 0.8, threshold: 0 } }, { type: 'vignette', params: { amount: -0.4, midpoint: 0.55, roundness: 0.5, feather: 0.5 } }] },
  { id: 'warm-sunset', label: 'Warm Sunset', nodes: [{ type: 'color-temperature', params: { temperature: 0.5, tint: 0.1 } }, { type: 'vibrance', params: { vibrance: 0.3 } }, { type: 'vignette', params: { amount: -0.3, feather: 0.6 } }] },
  { id: 'cool-cinema', label: 'Cool Cinematic', nodes: [{ type: 'color-balance', params: { cyanRed: [-0.15, 0, 0.12], magentaGreen: [0, 0, 0], yellowBlue: [0.2, 0.05, -0.12], preserveLuminosity: true } }, { type: 'vibrance', params: { vibrance: 0.15, saturation: -0.1 } }, { type: 'vignette', params: { amount: -0.35, feather: 0.5 } }] },
  { id: 'portra-soft', label: 'Portra Soft', nodes: [{ type: 'exposure', params: { exposure: 0.22, blackLevel: 0 }, opacity: 0.85 }, { type: 'color-temperature', params: { temperature: 0.18, tint: 0.04 } }, { type: 'vibrance', params: { vibrance: 0.22, saturation: -0.04 } }, { type: 'clarity', params: { amount: -0.18, radius: 42 }, opacity: 0.75 }, { type: 'film-grain', params: { intensity: 0.08, size: 1.1, monochrome: true }, opacity: 0.7 }, { type: 'vignette', params: { amount: -0.18, midpoint: 0.58, roundness: 0.45, feather: 0.65 } }] },
  { id: 'dreamy-glow', label: 'Dreamy Glow', nodes: [{ type: 'glow', params: { radius: 14, strength: 0.8, threshold: 0.35 } }, { type: 'vibrance', params: { vibrance: 0.2 } }] },
  { id: 'cross-process', label: 'Cross Process', nodes: [{ type: 'color-balance', params: { cyanRed: [0.1, 0.05, -0.1], magentaGreen: [-0.05, 0.02, 0.06], yellowBlue: [-0.12, 0, 0.15], preserveLuminosity: true } }, { type: 'vibrance', params: { vibrance: 0.35, saturation: 0.1 } }, { type: 'brightness-contrast', params: { contrast: 0.15 } }] },
  { id: 'teal-orange', label: 'Teal & Orange', nodes: [{ type: 'split-toning', opacity: 0.45, params: { shadowColor: '#0e3b4a', highlightColor: '#ffb066', balance: 0, amount: 0.6 } }, { type: 'vibrance', params: { vibrance: 0.2 } }, { type: 'clarity', params: { amount: 0.25, radius: 40 } }, { type: 'vignette', params: { amount: -0.3, feather: 0.5 } }] },
  { id: 'bleach-bypass', label: 'Bleach Bypass', nodes: [{ type: 'vibrance', params: { saturation: -0.55 } }, { type: 'brightness-contrast', params: { contrast: 0.3 } }, { type: 'clarity', params: { amount: 0.4, radius: 30 } }] },
  { id: 'clarity-pop', label: 'Clarity Pop', nodes: [{ type: 'brightness-contrast', params: { contrast: 0.12 } }, { type: 'clarity', params: { amount: 0.6, radius: 50 } }, { type: 'vibrance', params: { vibrance: 0.25 } }] },
  { id: 'pencil-sketch', label: 'Pencil Sketch', nodes: [{ type: 'brightness-contrast', params: { contrast: 0.1 } }, { type: 'sketch', params: { strength: 2.2 } }] },
  { id: 'comic-book', label: 'Comic Book', nodes: [{ type: 'vibrance', params: { vibrance: 0.35, saturation: 0.12 } }, { type: 'comic', params: { levels: 5, edge: 2.4 } }] },
  { id: 'oil-painting', label: 'Oil Painting', nodes: [{ type: 'brightness-contrast', params: { contrast: 0.1 } }, { type: 'vibrance', params: { vibrance: 0.25 } }, { type: 'oil-paint', params: { radius: 6 } }, { type: 'clarity', params: { amount: 0.2, radius: 30 } }] },
  { id: 'lomo', label: 'Lomo', nodes: [{ type: 'vibrance', params: { vibrance: 0.4, saturation: 0.12 } }, { type: 'brightness-contrast', params: { contrast: 0.18 } }, { type: 'light-leak', params: { angle: 35, intensity: 1, coverage: 0.5, color: '#ff7a3c' }, opacity: 0.8 }, { type: 'vignette', params: { amount: -0.6, midpoint: 0.5, feather: 0.55 } }] },
  { id: 'tilt-shift-mini', label: 'Tilt-Shift Mini', nodes: [{ type: 'vibrance', params: { vibrance: 0.45, saturation: 0.25 } }, { type: 'brightness-contrast', params: { contrast: 0.16 } }, { type: 'tilt-shift', params: { blur: 16, center: 0.5, width: 0.24, orientation: 'horizontal' } }] },
  { id: 'cinematic-flare', label: 'Cinematic Flare', nodes: [{ type: 'split-toning', opacity: 0.45, params: { shadowColor: '#0e3b4a', highlightColor: '#ffb066', balance: 0, amount: 0.55 } }, { type: 'lens-flare', params: { posX: 0.76, posY: 0.24, intensity: 0.55, size: 1.1, color: '#fff0cc', posYFromTop: 1 }, opacity: 0.4 }, { type: 'vignette', params: { amount: -0.32, feather: 0.5 } }] },
  { id: 'retro-dither', label: 'Retro Dither', nodes: [{ type: 'brightness-contrast', params: { contrast: 0.12 } }, { type: 'vibrance', params: { vibrance: 0.2 } }, { type: 'dither', params: { levels: 4 } }] },
].map((preset): [string, OpPreset] => [preset.id, preset]));

/** One of the app's Looks (at the revision it was recorded with), or a saved one. */
export function resolveRecordedLookPreset(presetId: string, revision?: number): OpPreset | undefined {
  const builtIn = revision !== undefined && revision >= BUILTIN_LOOK_REVISION
    ? getPreset(presetId)
    : (LEGACY_BUILTIN_LOOKS.get(presetId) ?? getPreset(presetId));
  return builtIn ?? loadCustomPresets().find((entry) => entry.id === presetId);
}

/** Whether the step's Look was deleted, or was saved on another device. Opening the photo would not help then. */
export function isRecordedLookMissing(step: RecordedEffectStepV1): boolean {
  return step.type === 'apply-look-preset' && !resolveRecordedLookPreset(step.presetId);
}

/** The step's adjustments as the editor puts them on a photo; a Look is fitted to the photo it lands on. */
async function nodesOf(step: RecordedEffectStepV1, gl: Compositor, photo: Document, look: RecordedLookLeftV1 | undefined): Promise<AdjustmentNode[]> {
  if (step.type === 'apply-look-preset') {
    const preset = resolveRecordedLookPreset(step.presetId, look?.revision);
    if (!preset) return [];
    const { lookPhotoAdaptation } = await loadLookPhotoAdaptation();
    // One key for every photo, so grain and other chance patterns are the same each time a photo is drawn.
    const nodes = instantiateOpPresetNodes(preset, opPresetInstanceKey('recorded', 0, 'photo', preset.id),
      lookPhotoAdaptation(gl.captureCompositeSample(photo, 256)), look?.strength);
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
