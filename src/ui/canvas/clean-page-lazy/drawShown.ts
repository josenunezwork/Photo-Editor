import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

/** The picture on a canvas nobody sees, to draw from. */
export function canvasOf({ data, height, width }: RgbaImage): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d', { colorSpace: 'srgb' })?.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return canvas;
}

/** Draws it with as many pixels as it takes on the screen. A canvas that the browser shrinks loses thin lines and small writing. */
export function drawShown(canvas: HTMLCanvasElement | null, picture: HTMLCanvasElement | null, shownWidth: number): void {
  const context = canvas?.getContext('2d', { colorSpace: 'srgb' });
  if (!canvas || !context || !picture) return;
  const share = Math.min(1, (shownWidth * window.devicePixelRatio) / picture.width);
  canvas.width = Math.max(1, Math.round(picture.width * share));
  canvas.height = Math.max(1, Math.round(picture.height * share));
  context.imageSmoothingQuality = 'high';
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
}
