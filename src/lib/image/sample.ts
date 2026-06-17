import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import type { ResourceManager } from '@/engine/ResourceManager';
import type { LayerUploader } from './open';

const SAMPLE_WIDTH = 1600;
const SAMPLE_HEIGHT = 1000;

export async function createSampleDocument(resources: ResourceManager, uploadToLayer: LayerUploader) {
  const bitmap = createSampleBitmap();
  const layer = createRasterLayer({
    name: 'Procedural color study',
    width: SAMPLE_WIDTH,
    height: SAMPLE_HEIGHT,
  });
  const document = createDocument({
    name: 'Sample color study',
    width: SAMPLE_WIDTH,
    height: SAMPLE_HEIGHT,
    layers: [layer],
    activeLayerId: layer.id,
  });

  resources.createLayerTexture(layer.id, SAMPLE_WIDTH, SAMPLE_HEIGHT);
  uploadToLayer(layer.id, bitmap);

  return document;
}

function createSampleBitmap(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = SAMPLE_WIDTH;
  canvas.height = SAMPLE_HEIGHT;
  const context = canvas.getContext('2d', { alpha: true });

  if (!context) {
    throw new Error('Canvas 2D is unavailable for procedural sample generation.');
  }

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

  context.globalCompositeOperation = 'screen';
  drawSoftShape(context, 380, 290, 260, 'rgba(255,255,255,0.42)');
  drawSoftShape(context, 1140, 260, 190, 'rgba(125,211,252,0.42)');
  drawSoftShape(context, 910, 720, 250, 'rgba(244,114,182,0.36)');

  context.globalCompositeOperation = 'multiply';
  drawSoftShape(context, 250, 790, 310, 'rgba(30,41,59,0.38)');
  drawSoftShape(context, 1370, 780, 280, 'rgba(88,28,135,0.32)');

  context.globalCompositeOperation = 'source-over';
  context.fillStyle = 'rgba(255,255,255,0.28)';
  roundedRect(context, 180, 150, 450, 250, 34);
  context.fill();
  context.strokeStyle = 'rgba(255,255,255,0.42)';
  context.lineWidth = 2;
  context.stroke();

  context.fillStyle = 'rgba(15,23,42,0.28)';
  roundedRect(context, 910, 160, 360, 520, 42);
  context.fill();

  context.fillStyle = 'rgba(255,255,255,0.34)';
  for (let index = 0; index < 18; index += 1) {
    const x = 220 + index * 66;
    const y = 850 + Math.sin(index * 0.8) * 36;
    context.beginPath();
    context.arc(x, y, 9 + (index % 4) * 4, 0, Math.PI * 2);
    context.fill();
  }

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
