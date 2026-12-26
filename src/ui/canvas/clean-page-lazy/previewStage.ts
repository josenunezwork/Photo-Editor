import { useEffect, useState, type RefObject } from 'react';

import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

/** The room a stage has. Its layout size: the window grows as it opens, and what is on the screen then is still smaller. */
export function useStageSize(stage: RefObject<HTMLElement>): { readonly width: number; readonly height: number } {
  const [size, setSize] = useState({ width: 460, height: 420 });
  useEffect(() => {
    const element = stage.current;
    if (!element) return undefined;
    const watcher = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }));
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [stage]);
  return size;
}

function blankCanvas(width: number, height: number, paint: (context: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { colorSpace: 'srgb' });
  if (context) paint(context);
  return canvas;
}

/** The picture on a canvas nobody sees, to draw from. */
export const canvasOf = ({ data, height, width }: RgbaImage): HTMLCanvasElement =>
  blankCanvas(width, height, (context) => context.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0));

/** Draws it with as many pixels as it takes on the screen, by halves: shrunk in one step, small writing breaks into dots. */
export function drawShown(canvas: HTMLCanvasElement | null, picture: HTMLCanvasElement | null, shownWidth: number): void {
  const context = canvas?.getContext('2d', { colorSpace: 'srgb' });
  if (!canvas || !context || !picture) return;
  const width = Math.max(1, Math.round(Math.min(picture.width, shownWidth * window.devicePixelRatio)));
  let from = picture;
  while (from.width >= width * 2) {
    const larger = from, half = [Math.ceil(from.width / 2), Math.ceil(from.height / 2)] as const;
    from = blankCanvas(...half, (small) => small.drawImage(larger, 0, 0, ...half));
  }
  canvas.width = width;
  canvas.height = Math.max(1, Math.round((picture.height * width) / picture.width));
  context.drawImage(from, 0, 0, canvas.width, canvas.height);
}

/** A page's small picture in the list of pages, 40 pixels high there. */
export function thumbnailOf(page: RgbaImage): string {
  const small = document.createElement('canvas');
  drawShown(small, canvasOf(page), (40 * page.width) / Math.max(page.width, page.height));
  return small.toDataURL('image/png');
}
