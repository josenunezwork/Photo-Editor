import { createDocument, type Document } from '@/model/Document';
import {
  createAdjustmentLayer,
  createGroupLayer,
  createLayerStyle,
  createRasterLayer,
  layerSourceSize,
  type Layer,
  type LayerStyle,
  type LayerStyleType,
} from '@/model/Layer';
import type { AdjustmentNode, AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { renderTextToContext } from '@/lib/text/text';

import type { ResourceManager } from '@/engine/ResourceManager';
import type { LayerUploader } from './open';

export const SAMPLE_WIDTH = 1600;
export const SAMPLE_HEIGHT = 1000;

export type SampleRasterRole = 'background' | 'blooms' | 'hero-card' | 'headline-text' | 'markers';
export type SampleMaskRole = 'bloom-spotlight';

export interface SampleRasterLayer {
  layer: Layer;
  role: SampleRasterRole;
}

export interface SampleMaskLayer {
  layer: Layer;
  role: SampleMaskRole;
}

export interface SampleDocumentModel {
  document: Document;
  maskLayers: SampleMaskLayer[];
  rasterLayers: SampleRasterLayer[];
}

export function uploadSampleLayer(
  resources: ResourceManager,
  uploadToLayer: LayerUploader,
  raster: SampleRasterLayer,
): void {
  resources.createLayerSourceTexture(raster.layer);
  uploadToLayer(raster.layer.id, createSampleBitmap(raster.role, raster.layer));
}

export function uploadSampleMask(
  resources: ResourceManager,
  mask: SampleMaskLayer,
): void {
  const sourceSize = layerSourceSize(mask.layer);
  resources.uploadMaskData(
    mask.layer.id,
    sourceSize.w,
    sourceSize.h,
    createSampleMask(mask.role, sourceSize.w, sourceSize.h),
  );
}

export async function createSampleDocument(resources: ResourceManager, uploadToLayer: LayerUploader) {
  const sample = createSampleDocumentModel();

  for (const raster of sample.rasterLayers) {
    uploadSampleLayer(resources, uploadToLayer, raster);
  }

  for (const mask of sample.maskLayers) {
    uploadSampleMask(resources, mask);
  }

  return sample.document;
}

export function createSampleDocumentModel(): SampleDocumentModel {
  const background = createRasterLayer({
    name: 'Base gradient plate',
    width: SAMPLE_WIDTH,
    height: SAMPLE_HEIGHT,
    colorLabel: 'blue',
  });
  background.effects = [
    sampleNode('brightness-contrast', { brightness: 0.03, contrast: 0.12 }),
    sampleNode('vignette', { amount: -0.28, midpoint: 0.56, roundness: 0.48, feather: 0.62 }, 0.82),
  ];

  const group = createGroupLayer({
    name: 'Live design stack',
    width: SAMPLE_WIDTH,
    height: SAMPLE_HEIGHT,
    colorLabel: 'purple',
  });
  group.effects = [
    sampleNode('clarity', { amount: 0.24, radius: 34 }, 0.7),
  ];

  const blooms = createRasterLayer({
    name: 'Screen light blooms',
    width: SAMPLE_WIDTH,
    height: SAMPLE_HEIGHT,
    blendMode: 'screen',
    hasMask: true,
    maskEnabled: true,
    maskLinked: true,
    opacity: 0.72,
    parentId: group.id,
    colorLabel: 'orange',
  });
  blooms.effects = [
    sampleNode('gaussian-blur', { radius: 5 }, 0.65),
  ];

  const heroCard = createRasterLayer({
    name: 'Hero glass card',
    width: 640,
    height: 360,
    offset: { x: 170, y: 150 },
    parentId: group.id,
    colorLabel: 'green',
  });
  heroCard.styles = [
    sampleStyle('drop-shadow', { color: '#06111f', opacity: 0.55, distance: 22, angle: 135, size: 28 }),
    sampleStyle('stroke', { color: '#ffffff', opacity: 0.65, width: 2, placement: 'inside' }),
    sampleStyle('inner-glow', { color: '#dbeafe', opacity: 0.38, size: 24 }),
  ];

  const headlineText = createRasterLayer({
    name: 'Editable headline text',
    width: SAMPLE_WIDTH,
    height: SAMPLE_HEIGHT,
    parentId: group.id,
    colorLabel: 'gray',
  });
  headlineText.text = {
    content: 'GIMPshop Web\nEditable text layer',
    fontFamily: 'Inter, system-ui, sans-serif',
    fontSize: 54,
    color: '#ffffff',
    align: 'left',
    bold: true,
    italic: false,
    letterSpacing: -0.5,
    lineHeight: 1.12,
    x: 226,
    y: 220,
  };
  headlineText.styles = [
    sampleStyle('drop-shadow', { color: '#020617', opacity: 0.5, distance: 5, angle: 135, size: 10 }),
    sampleStyle('outer-glow', { color: '#60a5fa', opacity: 0.42, size: 18 }),
  ];

  const markers = createRasterLayer({
    name: 'Annotation dots',
    width: SAMPLE_WIDTH,
    height: SAMPLE_HEIGHT,
    blendMode: 'soft-light',
    opacity: 0.86,
    parentId: group.id,
    colorLabel: 'yellow',
  });

  const grade = createAdjustmentLayer({
    name: 'Cinematic grade',
    width: SAMPLE_WIDTH,
    height: SAMPLE_HEIGHT,
    opacity: 0.84,
    colorLabel: 'red',
    effects: [
      sampleNode('vibrance', { vibrance: 0.34, saturation: 0.08 }),
      sampleNode('split-toning', { shadowColor: '#10233f', highlightColor: '#f7b267', balance: -0.08, amount: 0.42 }, 0.78),
      sampleNode('film-grain', { intensity: 0.08, size: 1.4, monochrome: true, seed: 4172 }, 0.55),
    ],
  });

  const rasterLayers = [
    { layer: background, role: 'background' },
    { layer: blooms, role: 'blooms' },
    { layer: heroCard, role: 'hero-card' },
    { layer: headlineText, role: 'headline-text' },
    { layer: markers, role: 'markers' },
  ] satisfies SampleRasterLayer[];

  return {
    document: createDocument({
      name: 'Layered sample project',
      width: SAMPLE_WIDTH,
      height: SAMPLE_HEIGHT,
      layers: [background, group, blooms, heroCard, headlineText, markers, grade],
      activeLayerId: headlineText.id,
    }),
    maskLayers: [{ layer: blooms, role: 'bloom-spotlight' }],
    rasterLayers,
  };
}

export function createSampleMask(role: SampleMaskRole, width: number, height: number): Float32Array {
  const safeWidth = Math.max(0, Math.floor(width));
  const safeHeight = Math.max(0, Math.floor(height));
  const mask = new Float32Array(safeWidth * safeHeight);

  if (role !== 'bloom-spotlight' || safeWidth === 0 || safeHeight === 0) {
    return mask;
  }

  for (let y = 0; y < safeHeight; y += 1) {
    const ny = safeHeight <= 1 ? 0 : y / (safeHeight - 1);
    const verticalFade = smoothStep(0.02, 0.18, ny) * (1 - smoothStep(0.82, 0.98, ny));
    if (verticalFade === 0) continue;

    const rowOffset = y * safeWidth;
    for (let x = 0; x < safeWidth; x += 1) {
      const nx = safeWidth <= 1 ? 0 : x / (safeWidth - 1);
      const leftBloom = radialFalloff(nx, ny, 0.24, 0.29, 0.32, 0.16);
      const topBloom = radialFalloff(nx, ny, 0.71, 0.26, 0.25, 0.18);
      const lowerBloom = radialFalloff(nx, ny, 0.57, 0.72, 0.34, 0.2);
      const coverage = Math.max(leftBloom, topBloom, lowerBloom) * verticalFade;
      mask[rowOffset + x] = Math.min(1, Math.max(0, coverage));
    }
  }

  return mask;
}

function sampleNode(
  type: AdjustmentOpType,
  params: Record<string, AdjustmentParamValue> = {},
  opacity = 1,
): AdjustmentNode {
  const node = createAdjustmentNode(type);
  return { ...node, opacity, params: { ...node.params, ...params } };
}

function sampleStyle(type: LayerStyleType, params: Record<string, number | string | boolean>): LayerStyle {
  const style = createLayerStyle(type);
  return { ...style, params: { ...style.params, ...params } };
}

function radialFalloff(x: number, y: number, centerX: number, centerY: number, radiusX: number, radiusY: number): number {
  const dx = (x - centerX) / radiusX;
  const dy = (y - centerY) / radiusY;
  const distSq = dx * dx + dy * dy;
  if (distSq >= 1) return 0;
  if (distSq <= 0.2025) return 1;
  return 1 - smoothStep(0.45, 1, Math.sqrt(distSq));
}

function smoothStep(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function createSampleBitmap(role: SampleRasterRole, layer: Layer): HTMLCanvasElement {
  if (role === 'background') {
    return createBackgroundBitmap();
  }

  if (role === 'blooms') {
    return createBloomsBitmap();
  }

  if (role === 'hero-card') {
    return createHeroCardBitmap();
  }

  if (role === 'headline-text') {
    return createTextBitmap(layer);
  }

  return createMarkersBitmap();
}

function sampleCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: true });

  if (!context) {
    throw new Error('Canvas 2D is unavailable for procedural sample generation.');
  }

  return [canvas, context];
}

function createBackgroundBitmap(): HTMLCanvasElement {
  const [canvas, context] = sampleCanvas(SAMPLE_WIDTH, SAMPLE_HEIGHT);

  const baseGradient = context.createLinearGradient(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
  baseGradient.addColorStop(0, '#1d4ed8');
  baseGradient.addColorStop(0.24, '#22d3ee');
  baseGradient.addColorStop(0.48, '#a3e635');
  baseGradient.addColorStop(0.72, '#f97316');
  baseGradient.addColorStop(1, '#db2777');
  context.fillStyle = baseGradient;
  context.fillRect(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);

  const verticalGradient = context.createLinearGradient(0, 0, 0, SAMPLE_HEIGHT);
  verticalGradient.addColorStop(0, 'rgba(255,255,255,0.36)');
  verticalGradient.addColorStop(0.42, 'rgba(255,255,255,0.04)');
  verticalGradient.addColorStop(1, 'rgba(0,0,0,0.24)');
  context.fillStyle = verticalGradient;
  context.fillRect(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);

  context.globalCompositeOperation = 'multiply';
  drawSoftShape(context, 250, 790, 310, 'rgba(30,41,59,0.38)');
  drawSoftShape(context, 1370, 780, 280, 'rgba(88,28,135,0.32)');

  context.globalCompositeOperation = 'source-over';
  const vignette = context.createRadialGradient(
    SAMPLE_WIDTH / 2,
    SAMPLE_HEIGHT / 2,
    180,
    SAMPLE_WIDTH / 2,
    SAMPLE_HEIGHT / 2,
    900,
  );
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(0,0,0,0.42)');
  context.fillStyle = vignette;
  context.fillRect(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);

  return canvas;
}

function createBloomsBitmap(): HTMLCanvasElement {
  const [canvas, context] = sampleCanvas(SAMPLE_WIDTH, SAMPLE_HEIGHT);

  context.globalCompositeOperation = 'screen';
  drawSoftShape(context, 380, 290, 260, 'rgba(255,255,255,0.46)');
  drawSoftShape(context, 1140, 260, 190, 'rgba(125,211,252,0.46)');
  drawSoftShape(context, 910, 720, 250, 'rgba(244,114,182,0.4)');
  drawSoftShape(context, 1280, 490, 150, 'rgba(252,211,77,0.34)');

  return canvas;
}

function createHeroCardBitmap(): HTMLCanvasElement {
  const [canvas, context] = sampleCanvas(640, 360);

  const cardGradient = context.createLinearGradient(0, 0, 640, 360);
  cardGradient.addColorStop(0, 'rgba(255,255,255,0.34)');
  cardGradient.addColorStop(1, 'rgba(15,23,42,0.42)');
  context.fillStyle = cardGradient;
  roundedRect(context, 0, 0, 640, 360, 34);
  context.fill();

  context.strokeStyle = 'rgba(255,255,255,0.42)';
  context.lineWidth = 2;
  context.stroke();

  context.fillStyle = 'rgba(59,130,246,0.94)';
  roundedRect(context, 58, 252, 184, 48, 12);
  context.fill();
  context.fillStyle = 'rgba(255,255,255,0.94)';
  context.font = '700 17px Inter, system-ui, sans-serif';
  context.fillText('Layered sample', 78, 283);

  return canvas;
}

function createTextBitmap(layer: Layer | undefined): HTMLCanvasElement {
  const [canvas, context] = sampleCanvas(SAMPLE_WIDTH, SAMPLE_HEIGHT);

  if (!layer?.text) {
    return canvas;
  }

  renderTextToContext(context, layer.text);
  return canvas;
}

function createMarkersBitmap(): HTMLCanvasElement {
  const [canvas, context] = sampleCanvas(SAMPLE_WIDTH, SAMPLE_HEIGHT);

  context.fillStyle = 'rgba(255,255,255,0.34)';
  for (let index = 0; index < 18; index += 1) {
    const x = 220 + index * 66;
    const y = 850 + Math.sin(index * 0.8) * 36;
    context.beginPath();
    context.arc(x, y, 9 + (index % 4) * 4, 0, Math.PI * 2);
    context.fill();
  }

  context.strokeStyle = 'rgba(255,255,255,0.22)';
  context.lineWidth = 4;
  context.beginPath();
  context.moveTo(930, 170);
  context.bezierCurveTo(1160, 120, 1260, 340, 1190, 520);
  context.bezierCurveTo(1130, 680, 940, 675, 835, 560);
  context.stroke();

  return canvas;
}

function drawSoftShape(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
): void {
  const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fill();
}

function roundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const right = x + width;
  const bottom = y + height;
  context.beginPath();
  context.moveTo(x + radius, y);
  context.lineTo(right - radius, y);
  context.quadraticCurveTo(right, y, right, y + radius);
  context.lineTo(right, bottom - radius);
  context.quadraticCurveTo(right, bottom, right - radius, bottom);
  context.lineTo(x + radius, bottom);
  context.quadraticCurveTo(x, bottom, x, bottom - radius);
  context.lineTo(x, y + radius);
  context.quadraticCurveTo(x, y, x + radius, y);
}
