/** The half of `export.ts` that runs in the page: it makes a picture, saves it with the app's own encoder, and compares. */
import { encodePixelsToBlob } from '@/lib/export/exportFormats';
import type { Kind, SETTINGS, SIZES } from './exportCases';
import { apart, prepare, type Apart } from './exportMeasure';

type Setting = (typeof SETTINGS)[number];
interface Pixels { readonly width: number; readonly height: number; readonly data: Uint8Array }
export interface File extends Apart { readonly bytes: number; readonly seconds: number }
export interface Row {
  readonly size: (typeof SIZES)[number] | number; readonly width: number; readonly height: number; readonly setting: string;
  /** Null: the app says that it cannot write this. */
  readonly now: File | null;
  /** What a plain writer makes of the same number: the browser's below 90, full color with standard tables from 90 on. */
  readonly plain: File | null;
  /** The bytes of the app's own file that is as close to the picture as the plain one, against the plain one. */
  readonly sameLook: number | null;
}

const sheet = (width: number, height: number) => { const canvas = new OffscreenCanvas(width, height), pen = canvas.getContext('2d', { willReadFrequently: true })!; pen.imageSmoothingQuality = 'high'; return { canvas, pen }; };

/** Even numbers in a fixed order, so every run makes the same picture. */
function dice(seed: number) { let s = seed; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

function make(photo: ImageBitmap, kind: Kind, longest: number, upscale: boolean): Pixels {
  const native = Math.max(photo.width, photo.height);
  const scale = longest === Infinity ? 1 : upscale ? longest / native : Math.min(1, longest / native);
  const width = Math.round(photo.width * scale) - (scale === 1 ? 3 : 0), height = Math.round(photo.height * scale) - (scale === 1 ? 3 : 0);
  const { pen } = sheet(width, height), unit = Math.max(width, height) / 100, random = dice(width);
  // At its own size three pixels off the blocks of its own JPEG, which would else be met again as nobody meets them after an edit.
  const off = scale === 1 ? 3 : 0;
  pen.drawImage(photo, -off, -off, width + off, height + off);
  const write = (text: string, x: number, y: number, size: number, color: string) => { pen.font = `${String(size)}px Helvetica, Arial, sans-serif`; pen.fillStyle = color; pen.fillText(text, x, y); };
  if (kind === 'words on a photo') { write('Made by hand', unit * 6, unit * 16, unit * 9, 'white'); write('Free shipping this week', unit * 6, unit * 22, unit * 3, 'white'); }
  if (kind === 'thin colored words') {
    pen.fillStyle = 'white'; pen.fillRect(0, 0, width, height * 0.35);
    ['#d20014', '#1428d2', '#008c3c'].forEach((color, i) => { for (const [at, size] of [12, 15, 22].entries()) write('Free shipping today only, sizes 36 to 44', 12, 24 + (at * 3 + i) * 26, size, color); });
  }
  if (kind === 'red sign') { pen.fillStyle = 'rgb(200,16,30)'; pen.fillRect(unit * 6, unit * 6, unit * 56, unit * 24); write('SALE 50 %', unit * 9, unit * 19, unit * 11, 'white'); write('Only today', unit * 9, unit * 26, unit * 4, 'rgb(250,220,40)'); }
  const image = pen.getImageData(0, 0, width, height), { data } = image;
  for (let y = 0, at = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 4) {
    if (kind === 'evening sky' && y < height * 0.6) {
      const down = (y / height / 0.6) ** 1.4 * (0.92 + 0.08 * x / width);
      for (const [c, [from, to]] of ([[22, 236], [34, 150], [78, 110]] as const).entries()) data[at + c] = Math.round(from + (to - from) * down + random() - 0.5);
    } else if (kind === 'grain') { const more = (random() + random() + random() - 1.5) * 34; for (let c = 0; c < 3; c += 1) data[at + c] = data[at + c]! + more; }
  }
  if (kind === 'cut-out') {
    // An oval with an edge a few pixels soft, the way a cut-out has one.
    for (let y = 0, at = 3; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 4) {
      const far = Math.hypot((x / width - 0.5) / 0.4, (y / height - 0.5) / 0.42);
      data[at] = Math.round(255 * Math.min(1, Math.max(0, (1 - far) * Math.min(width, height) / 8 + 0.5)));
    }
  }
  return { width, height, data: new Uint8Array(data.buffer) };
}

/** As it is seen on a white page. Reading keeps the numbers of the file: they are sRGB on both sides. */
async function read(blob: Blob): Promise<Uint8ClampedArray> {
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' }), { pen } = sheet(bitmap.width, bitmap.height);
  pen.fillStyle = 'white'; pen.fillRect(0, 0, bitmap.width, bitmap.height); pen.drawImage(bitmap, 0, 0); bitmap.close();
  return pen.getImageData(0, 0, pen.canvas.width, pen.canvas.height).data;
}

async function plainJpeg({ width, height, data }: Pixels, quality: number): Promise<Blob> {
  if (quality >= 0.9) {
    const { default: encode } = await import('jpeg-js/lib/encoder.js');
    return new Blob([encode({ width, height, data }, Math.round(quality * 100)).data as BlobPart], { type: 'image/jpeg' });
  }
  const { canvas, pen } = sheet(width, height);
  pen.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return canvas.convertToBlob({ type: 'image/jpeg', quality });
}

const base64 = async (blob: Blob) => { const bytes = new Uint8Array(await blob.arrayBuffer()); let text = ''; for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(text); };

export async function scoreCase({ photo, kind, sizes, settings, sameLook, keep, upscale = false }: {
  photo: string; kind: Kind; sizes: readonly ((typeof SIZES)[number] | number)[]; settings: readonly Setting[]; sameLook: boolean; keep: boolean; upscale?: boolean;
}): Promise<{ rows: Row[]; files: { name: string; bytes: string }[] }> {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(photo), (letter) => letter.charCodeAt(0))])), rows: Row[] = [], files: { name: string; bytes: string }[] = [];
  for (const size of sizes) {
    const picture = make(bitmap, kind, size === 'full' ? Infinity : size, upscale), { width, height } = picture;
    // JPEG has no transparency; the others are compared on white too, where a soft edge shows a halo first.
    const flat = await read(await encodePixelsToBlob(picture, { format: 'png' })), known = prepare(flat, width, height), solid: Pixels = { width, height, data: new Uint8Array(flat) };
    const weigh = async (write: () => Promise<Blob>): Promise<File & { blob: Blob }> => { const start = performance.now(), blob = await write(), seconds = (performance.now() - start) / 1000; return { blob, bytes: blob.size, seconds, ...apart(known, await read(blob)) }; };
    for (const setting of settings) {
      const { format } = setting, quality = 'quality' in setting ? setting.quality : undefined, name = format + (quality ? ` ${String(Math.round(quality * 100))}` : '');
      const mine = (at?: number) => weigh(() => encodePixelsToBlob(format === 'jpeg' ? solid : picture, { format, quality: at }));
      const now = await mine(quality).catch((error: unknown) => { if (error instanceof Error && error.message.startsWith('This browser cannot save')) return null; throw error; });
      const plain = format === 'jpeg' ? await weigh(() => plainJpeg(solid, quality!)) : null;
      let same: number | null = null;
      if (sameLook && now && plain && quality) {
        // Straight between two of our own files whose distances lie on both sides, in the logarithm of the bytes; within
        // two in a hundred they are as close as each other.
        const step = Math.abs(now.all / plain.all - 1) < 0.02 ? 1 : now.all < plain.all ? -0.05 : 0.02;
        let near: File = now, next: File = now;
        for (let at = quality + step; at > 0.3 && at <= 1 && (next.all - plain.all) * step >= 0; at += step) { near = next; next = await mine(Math.min(1, at)); if (next.all === near.all) break; }
        const part = next.all === near.all ? 0 : Math.min(1, Math.max(0, (plain.all - near.all) / (next.all - near.all)));
        same = Math.exp(Math.log(near.bytes) * (1 - part) + Math.log(next.bytes) * part) / plain.bytes;
      }
      if (keep && now) files.push({ name: `${name} ${String(size)}.${format === 'jpeg' ? 'jpg' : format}`, bytes: await base64(now.blob) });
      if (keep && plain) files.push({ name: `${name} ${String(size)} plain.jpg`, bytes: await base64(plain.blob) });
      const bare = (file: File & { blob: Blob }): File => ({ bytes: file.bytes, seconds: file.seconds, light: file.light, color: file.color, all: file.all, worst: file.worst });
      rows.push({ size, width, height, setting: name, now: now && bare(now), plain: plain && bare(plain), sameLook: same });
    }
    if (keep) files.push({ name: `original ${String(size)}.png`, bytes: await base64(await encodePixelsToBlob(picture, { format: 'png' })) });
  }
  return { rows, files };
}
