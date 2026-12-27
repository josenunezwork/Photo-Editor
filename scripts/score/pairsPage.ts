/** The half of `pairs.ts` that runs in a page of the app: it edits the photo by the known steps, and hands back both small. */
import { applyAdjustmentNodeToRaster } from '@/lib/automation/generalImage/layerProgramAdjustments';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { readPairPicture } from '@/lib/automation/generalImage/learnFromPair/readPairPicture';
import type { Case } from './pairsCases';

export interface Picture { readonly width: number; readonly height: number; readonly rgba: string }
export interface MadePair { readonly before: Picture; readonly after: Picture; /** The before with the true steps, nothing cut or replaced, small. */ readonly truth: Picture; readonly was: Picture; /** 255 where the after shows another thing. */ readonly other: string }
interface Asked { readonly photo: string; readonly by: string | null; readonly one: Case; readonly outline: { readonly size: readonly [number, number]; readonly loops: readonly (readonly (readonly [number, number, ...unknown[]])[])[] } | null }

const SMALL = 512;
const bitmapOf = (base64: string) => createImageBitmap(new Blob([Uint8Array.from(atob(base64), letter => letter.charCodeAt(0))]));
function sheet(width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height), pen = canvas.getContext('2d', { willReadFrequently: true })!;
  pen.imageSmoothingQuality = 'high';
  return { canvas, pen };
}
function text(bytes: Uint8Array | Uint8ClampedArray): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 32768) out += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(out);
}
function small(source: CanvasImageSource, width: number, height: number): Picture {
  const { pen } = sheet(width, height);
  pen.drawImage(source, 0, 0, width, height);
  return { width, height, rgba: text(pen.getImageData(0, 0, width, height).data) };
}

/** Lets what surrounds a hole grow into it, small and then large, as a careful retoucher would leave a calm ground. */
function closeHole(photo: OffscreenCanvas, hole: OffscreenCanvas): void {
  const { width, height } = photo;
  const { canvas, pen } = sheet(width, height);
  let filled = canvas;
  pen.drawImage(photo, 0, 0);
  pen.globalCompositeOperation = 'destination-out'; pen.drawImage(hole, 0, 0);
  const result = sheet(width, height);
  for (let w = width, h = height; w > 2 && h > 2;) {
    result.pen.globalCompositeOperation = 'destination-over'; result.pen.drawImage(filled, 0, 0, width, height);
    w = Math.max(2, w >> 1); h = Math.max(2, h >> 1);
    const next = sheet(w, h);
    next.pen.drawImage(filled, 0, 0, w, h); filled = next.canvas;
  }
  const { data } = result.pen.getImageData(0, 0, width, height);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  photo.getContext('2d')!.putImageData(new ImageData(data, width, height), 0, 0);
}

export async function makePair({ photo, by, one, outline }: Asked): Promise<MadePair> {
  const bitmap = await bitmapOf(photo), wide = bitmap.width >= bitmap.height, long = Math.max(bitmap.width, bitmap.height);
  const scale = one.large ? 6000 / long : 1, width = Math.round(bitmap.width * scale), height = Math.round(bitmap.height * scale);
  const full = sheet(width, height);
  full.pen.drawImage(bitmap, 0, 0, width, height);
  const smallWidth = wide ? SMALL : Math.round(SMALL * width / height), smallHeight = wide ? Math.round(SMALL * height / width) : SMALL;
  const beforeFile = await full.canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
  const was = small(full.canvas, smallWidth, smallHeight);
  const pixels = full.pen.getImageData(0, 0, width, height), roi = { x: 0, y: 0, width, height };
  let raster: Raster = { width, height, data: new Uint8Array(pixels.data.buffer) };
  for (const [index, step] of one.steps.entries()) raster = applyAdjustmentNodeToRaster(raster, roi, null, step, 'editor', 1, { last: index === one.steps.length - 1, reuseSource: true });
  full.pen.putImageData(new ImageData(new Uint8ClampedArray(raster.data), width, height), 0, 0);
  const truth = small(full.canvas, smallWidth, smallHeight);
  const mask = sheet(width, height);
  if (outline) {
    mask.pen.setTransform(width / outline.size[0], 0, 0, height / outline.size[1], 0, 0);
    mask.pen.beginPath();
    for (const loop of outline.loops) { loop.forEach(([x, y], i) => { if (i) mask.pen.lineTo(x, y); else mask.pen.moveTo(x, y); }); mask.pen.closePath(); }
    mask.pen.fill('evenodd'); mask.pen.resetTransform();
    if (one.replaced!.how === 'gone') {
      // A hand that takes a thing away marks a little more than the thing.
      mask.pen.lineWidth = Math.max(width, height) * 0.012; mask.pen.lineJoin = 'round'; mask.pen.stroke();
      const grown = sheet(width, height), reach = Math.max(width, height) * 0.006;
      for (let a = 0; a < 16; a += 1) grown.pen.drawImage(mask.canvas, Math.cos(a * Math.PI / 8) * reach, Math.sin(a * Math.PI / 8) * reach);
      mask.pen.clearRect(0, 0, width, height); mask.pen.drawImage(grown.canvas, 0, 0);
      closeHole(full.canvas, mask.canvas);
    } else {
      const cut = sheet(width, height);
      cut.pen.drawImage(full.canvas, 0, 0); cut.pen.globalCompositeOperation = 'destination-in'; cut.pen.drawImage(mask.canvas, 0, 0);
      if (by) {
        const other = await bitmapOf(by), fits = Math.max(width / other.width, height / other.height);
        full.pen.drawImage(other, (width - other.width * fits) / 2, (height - other.height * fits) / 2, other.width * fits, other.height * fits);
      } else { full.pen.fillStyle = one.replaced!.by; full.pen.fillRect(0, 0, width, height); }
      full.pen.drawImage(cut.canvas, 0, 0);
      mask.pen.globalCompositeOperation = 'source-out'; mask.pen.fillRect(0, 0, width, height);
    }
  }
  const shown = small(mask.canvas, smallWidth, smallHeight), alpha = Uint8Array.from(atob(shown.rgba), letter => letter.charCodeAt(0)).filter((_, i) => i % 4 === 3);
  // The after goes out as most programs save it: half the size, a JPEG of 80.
  const { left, top, right, bottom, turn } = one.crop ?? { left: 0, top: 0, right: 0, bottom: 0, turn: 0 };
  // Cut so far in that no empty corner shows.
  const a = Math.abs(turn) * Math.PI / 180, inner = 1 / (Math.cos(a) + Math.sin(a) * Math.max(width / height, height / width));
  const w = width * (1 - left - right) * inner, h = height * (1 - top - bottom) * inner, cx = width * (left + (1 - left - right) / 2), cy = height * (top + (1 - top - bottom) / 2);
  const out = sheet(Math.round(w / 2), Math.round(h / 2));
  out.pen.setTransform(0.5, 0, 0, 0.5, w / 4, h / 4); out.pen.rotate(turn * Math.PI / 180); out.pen.drawImage(full.canvas, -cx, -cy);
  const afterFile = await out.canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  const read = async (file: Blob): Promise<Picture> => {
    const picture = readPairPicture(await createImageBitmap(file));
    return { width: picture.width, height: picture.height, rgba: text(picture.data as Uint8ClampedArray) };
  };
  return { before: await read(beforeFile), after: await read(afterFile), truth, was, other: text(alpha) };
}
