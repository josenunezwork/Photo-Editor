import type { PhotoPixels } from './otherPhoto.worker';

/** The line round what is chosen: white with a fine dark edge, in screen pixels; and how much the rest of the photo is dimmed. */
const WHITE = 1.75, DARK = 2.75, DIM = 0.45;
const WAYS = 16;

function sheet(width: number, height: number) {
  const context = new OffscreenCanvas(width, height).getContext('2d')!;
  context.imageSmoothingQuality = 'high';
  return context;
}

export function photoPicture({ data, height, width }: PhotoPixels): OffscreenCanvas {
  const context = sheet(width, height);
  context.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return context.canvas;
}

/** What is chosen as a white shape, its edge where the cut will be. */
export function chosenShape(chosen: Float32Array, width: number, height: number): OffscreenCanvas {
  const context = sheet(width, height), picture = new ImageData(width, height), { data } = picture;
  for (let at = 0; at < chosen.length; at += 1) {
    const share = chosen[at]!;
    if (share <= 0.375) continue;
    data[at * 4] = data[at * 4 + 1] = data[at * 4 + 2] = 255;
    data[at * 4 + 3] = Math.min(1, (share - 0.5) * 4 + 0.5) * 255;
  }
  context.putImageData(picture, 0, 0);
  return context.canvas;
}

/** Draws the photo, and what is chosen in it in its own light with a line round it. `density` is canvas pixels to one screen pixel. */
export function drawPick(canvas: HTMLCanvasElement, photo: OffscreenCanvas, shape: OffscreenCanvas | null, density: number): void {
  const context = canvas.getContext('2d')!, { height, width } = canvas;
  context.imageSmoothingQuality = 'high';
  context.drawImage(photo, 0, 0, width, height);
  if (!shape) return;
  const inside = sheet(width, height), dim = sheet(width, height);
  inside.drawImage(shape, 0, 0, width, height);
  dim.fillStyle = `rgb(0 0 0 / ${DIM})`;
  dim.fillRect(0, 0, width, height);
  dim.globalCompositeOperation = 'destination-out';
  dim.drawImage(inside.canvas, 0, 0);
  context.drawImage(dim.canvas, 0, 0);
  for (const [reach, color] of [[DARK, 'rgb(18 18 24 / 0.75)'], [WHITE, 'white']] as const) {
    const line = sheet(width, height);
    for (let way = 0; way < WAYS; way += 1) {
      const angle = (way / WAYS) * 2 * Math.PI;
      line.drawImage(inside.canvas, Math.cos(angle) * reach * density, Math.sin(angle) * reach * density);
    }
    line.globalCompositeOperation = 'source-in';
    line.fillStyle = color;
    line.fillRect(0, 0, width, height);
    line.globalCompositeOperation = 'destination-out';
    line.drawImage(inside.canvas, 0, 0);
    context.drawImage(line.canvas, 0, 0);
  }
}
