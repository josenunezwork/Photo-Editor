/**
 * Sample product photos drawn in code, for a first visit without photos of one's own. The set is
 * deliberately uneven (backgrounds, exposure, colour cast, placement and size differ), so "Make These
 * Consistent" has something visible to fix. Nothing is bundled: every pixel is painted here.
 */
export const SAMPLE_PRODUCT_FOLDER_NAME = 'Sample products';

export type SampleProductKind = 'mug' | 'bottle' | 'box' | 'jar' | 'tube' | 'can';

export interface SampleProductSpec {
  readonly file: string;
  readonly kind: SampleProductKind;
  /** Product body colour. */
  readonly color: string;
  /** Label or lid colour. */
  readonly accent: string;
  readonly background: string;
  /** 1 is neutral; below darkens, above brightens the whole frame. */
  readonly exposure: number;
  /** Colour cast laid over the frame, or null. */
  readonly cast: string | null;
  /** Product centre as a fraction of the frame. */
  readonly x: number;
  readonly y: number;
  /** Product height as a fraction of the frame. */
  readonly scale: number;
}

export const SAMPLE_PRODUCT_SPECS: readonly SampleProductSpec[] = Object.freeze([
  { file: 'Ceramic mug.jpg', kind: 'mug', color: '#3f6f8f', accent: '#e9e4da', background: '#d9d4cb', exposure: 0.82, cast: 'rgba(255,170,90,0.16)', x: 0.42, y: 0.56, scale: 0.42 },
  { file: 'Water bottle.jpg', kind: 'bottle', color: '#2f8f6a', accent: '#1f2a2e', background: '#f3f4f6', exposure: 1.12, cast: null, x: 0.5, y: 0.5, scale: 0.7 },
  { file: 'Gift box.jpg', kind: 'box', color: '#c2453c', accent: '#f1c75b', background: '#c9d3dc', exposure: 0.95, cast: 'rgba(90,140,255,0.14)', x: 0.58, y: 0.6, scale: 0.4 },
  { file: 'Honey jar.jpg', kind: 'jar', color: '#d99a2b', accent: '#5b3a1e', background: '#ece3d3', exposure: 1.04, cast: 'rgba(255,200,120,0.1)', x: 0.47, y: 0.48, scale: 0.5 },
  { file: 'Hand cream.jpg', kind: 'tube', color: '#e8dfe8', accent: '#7b4f8f', background: '#b8b2a8', exposure: 0.74, cast: null, x: 0.55, y: 0.52, scale: 0.62 },
  { file: 'Sparkling can.jpg', kind: 'can', color: '#e2e5e8', accent: '#1f7fbf', background: '#fbfaf7', exposure: 1.18, cast: 'rgba(120,255,170,0.08)', x: 0.38, y: 0.5, scale: 0.5 },
]);

const SAMPLE_SIZE = 1000;

/** Product width over its height, shared by the drawn photo and Start's small picture of it. */
export function sampleProductAspect(kind: SampleProductKind): number {
  return kind === 'bottle' || kind === 'tube' ? 0.34 : kind === 'box' ? 1.25 : kind === 'can' ? 0.52 : 0.78;
}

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
  // Soft backdrop falloff so it reads as a photo, not a flat swatch.
  const falloff = ctx.createRadialGradient(width / 2, height * 0.35, width * 0.1, width / 2, height / 2, width * 0.8);
  falloff.addColorStop(0, 'rgba(255,255,255,0.18)');
  falloff.addColorStop(1, 'rgba(0,0,0,0.16)');
  ctx.fillStyle = falloff;
  ctx.fillRect(0, 0, width, height);

  const h = spec.scale * height;
  const cx = spec.x * width;
  const cy = spec.y * height;
  const top = cy - h / 2;
  const bottom = cy + h / 2;

  const w = h * sampleProductAspect(spec.kind);
  const shadow = ctx.createRadialGradient(cx, bottom, 1, cx, bottom, w * 0.9);
  shadow.addColorStop(0, 'rgba(0,0,0,0.35)');
  shadow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.ellipse(cx, bottom, w * 0.9, h * 0.06, 0, 0, Math.PI * 2);
  ctx.fill();

  const left = cx - w / 2;
  switch (spec.kind) {
    case 'mug': {
      ctx.strokeStyle = spec.color;
      ctx.lineWidth = w * 0.11;
      ctx.beginPath();
      ctx.ellipse(left + w, top + h * 0.45, w * 0.2, h * 0.2, 0, -Math.PI / 2, Math.PI / 2);
      ctx.stroke();
      body(ctx, spec.color, left, top, w, h, w * 0.08);
      ctx.fillStyle = spec.accent;
      ctx.beginPath();
      ctx.ellipse(cx, top + h * 0.02, w / 2, h * 0.05, 0, 0, Math.PI * 2);
      ctx.fill();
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
    return { context, toBlob: () => canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 }) };
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas unavailable');
  return {
    context,
    toBlob: () => new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Encode failed'))), 'image/jpeg', 0.9)),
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
