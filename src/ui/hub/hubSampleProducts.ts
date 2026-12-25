/**
 * Sample product photos drawn in code, for a first visit without photos of one's own. The set is
 * deliberately uneven (backgrounds, exposure, colour cast, placement and size differ), so "Make These
 * Consistent" has something visible to fix. Nothing is bundled: every pixel is painted here.
 */
import { SAMPLE_PRODUCT_SPECS, sampleProductAspect, type SampleProductSpec } from './hubSampleProductSpecs';

const SAMPLE_SIZE = 1000;
/** Full quality keeps colour at full resolution. Below it a JPEG halves that, and the red box and the amber jar bleed
 * two pixels past their edges: the cut-out follows the bleed, and the outline check refuses them. */
const SAMPLE_JPEG_QUALITY = 1;

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function shade(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
  // Cylinder-like light: bright on the left third, falling off to the right edge.
  const gradient = ctx.createLinearGradient(x, 0, x + width, 0);
  gradient.addColorStop(0, 'rgba(0,0,0,0.12)');
  gradient.addColorStop(0.28, 'rgba(255,255,255,0.28)');
  gradient.addColorStop(0.55, 'rgba(255,255,255,0)');
  gradient.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = gradient;
  roundedRect(ctx, x, y, width, height, radius);
  ctx.fill();
}

function body(ctx: CanvasRenderingContext2D, color: string, x: number, y: number, width: number, height: number, radius: number): void {
  ctx.fillStyle = color;
  roundedRect(ctx, x, y, width, height, radius);
  ctx.fill();
  shade(ctx, x, y, width, height, radius);
}

/** Paints one sample photo: background, floor shadow, product, then the frame's exposure and colour cast. */
export function drawSampleProduct(ctx: CanvasRenderingContext2D, spec: SampleProductSpec, width: number, height: number): void {
  ctx.fillStyle = spec.background;
  ctx.fillRect(0, 0, width, height);
  // Soft backdrop falloff so it reads as a photo, not a flat swatch. Kept this gentle so the plain-background step
  // finds every product by itself: a stronger one would make the first look ask for a model download.
  const falloff = ctx.createRadialGradient(width / 2, height * 0.35, width * 0.1, width / 2, height / 2, width * 0.8);
  falloff.addColorStop(0, 'rgba(255,255,255,0.05)');
  falloff.addColorStop(1, 'rgba(0,0,0,0.035)');
  ctx.fillStyle = falloff;
  ctx.fillRect(0, 0, width, height);

  const h = spec.scale * height;
  const cx = spec.x * width;
  const cy = spec.y * height;
  const top = cy - h / 2;
  const bottom = cy + h / 2;

  const w = h * sampleProductAspect(spec.kind);
  // A faint contact shadow: from about 0.08 on, the cut-out takes it for a base of the product, and the outline check
  // rightly refuses the photo.
  ctx.save();
  ctx.translate(cx, bottom - h * 0.01);
  ctx.scale(1, 0.09);
  const shadow = ctx.createRadialGradient(0, 0, w * 0.3, 0, 0, w * 0.6);
  shadow.addColorStop(0, 'rgba(0,0,0,0.05)');
  shadow.addColorStop(0.6, 'rgba(0,0,0,0.017)');
  shadow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = shadow;
  ctx.fillRect(-w, -w, w * 2, w * 2);
  ctx.restore();

  const left = cx - w / 2;
  switch (spec.kind) {
    case 'mug': {
      body(ctx, spec.color, left, top, w, h, w * 0.08);
      ctx.fillStyle = spec.accent;
      ctx.beginPath();
      ctx.ellipse(cx, top + h * 0.02, w / 2, h * 0.05, 0, 0, Math.PI * 2);
      ctx.fill();
      // The handle faces the camera: a loop beside the mug would show the backdrop through it, which stays in a cut-out.
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      roundedRect(ctx, cx + w * 0.06, top + h * 0.27, w * 0.2, h * 0.5, w * 0.1);
      ctx.fill();
      body(ctx, spec.color, cx + w * 0.04, top + h * 0.24, w * 0.17, h * 0.5, w * 0.085);
      break;
    }
    case 'bottle': {
      body(ctx, spec.accent, cx - w * 0.22, top, w * 0.44, h * 0.12, w * 0.05);
      body(ctx, spec.color, cx - w * 0.3, top + h * 0.1, w * 0.6, h * 0.12, w * 0.12);
      body(ctx, spec.color, left, top + h * 0.2, w, h * 0.8, w * 0.22);
      break;
    }
    case 'box': {
      body(ctx, spec.color, left, top, w, h, w * 0.02);
      ctx.fillStyle = spec.accent;
      ctx.fillRect(cx - w * 0.06, top, w * 0.12, h);
      ctx.fillRect(left, top + h * 0.42, w, h * 0.12);
      break;
    }
    case 'jar': {
      body(ctx, spec.accent, left + w * 0.06, top, w * 0.88, h * 0.18, w * 0.05);
      body(ctx, spec.color, left, top + h * 0.16, w, h * 0.84, w * 0.18);
      ctx.fillStyle = '#f6f1e6';
      ctx.fillRect(left + w * 0.12, top + h * 0.45, w * 0.76, h * 0.26);
      break;
    }
    case 'tube': {
      body(ctx, spec.accent, cx - w * 0.36, bottom - h * 0.14, w * 0.72, h * 0.14, w * 0.08);
      body(ctx, spec.color, left, top, w, h * 0.88, w * 0.12);
      ctx.fillStyle = spec.accent;
      ctx.fillRect(left + w * 0.18, top + h * 0.35, w * 0.64, h * 0.05);
      break;
    }
    case 'can': {
      body(ctx, spec.color, left, top, w, h, w * 0.1);
      ctx.fillStyle = spec.accent;
      ctx.fillRect(left, top + h * 0.3, w, h * 0.4);
      shade(ctx, left, top + h * 0.3, w, h * 0.4, 0);
      break;
    }
  }

  if (spec.exposure !== 1) {
    ctx.fillStyle = spec.exposure < 1 ? `rgba(0,0,0,${(1 - spec.exposure).toFixed(3)})` : `rgba(255,255,255,${(spec.exposure - 1).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  }
  if (spec.cast) {
    ctx.fillStyle = spec.cast;
    ctx.fillRect(0, 0, width, height);
  }
}

export interface SampleCanvas {
  readonly context: CanvasRenderingContext2D;
  toBlob(): Promise<Blob>;
}

export type SampleCanvasFactory = (width: number, height: number) => SampleCanvas;

const browserCanvas: SampleCanvasFactory = (width, height) => {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d') as unknown as CanvasRenderingContext2D | null;
    if (!context) throw new Error('2D canvas unavailable');
    return { context, toBlob: () => canvas.convertToBlob({ type: 'image/jpeg', quality: SAMPLE_JPEG_QUALITY }) };
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas unavailable');
  return {
    context,
    toBlob: () => new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Encode failed'))), 'image/jpeg', SAMPLE_JPEG_QUALITY)),
  };
};

/** Draws the whole set as JPEG files, in spec order. */
export async function createSampleProductFiles(factory: SampleCanvasFactory = browserCanvas): Promise<File[]> {
  const files: File[] = [];
  for (const spec of SAMPLE_PRODUCT_SPECS) {
    const canvas = factory(SAMPLE_SIZE, SAMPLE_SIZE);
    drawSampleProduct(canvas.context, spec, SAMPLE_SIZE, SAMPLE_SIZE);
    files.push(new File([await canvas.toBlob()], spec.file, { type: 'image/jpeg' }));
  }
  return files;
}
