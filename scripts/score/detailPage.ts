/** The half of `detail.ts` that runs in the page: it damages a photo, opens it, and compares what was kept at full size. */
import type { Case } from './detailCases';
import { damagePixels } from './detailDamage';
import { compare, know, type Known, type Reading } from './detailMeasure';

interface Kept { readonly known: Known; readonly left: number; readonly top: number; readonly w: number; readonly h: number; readonly was: ImageData; readonly damaged: ImageData; now?: ImageData }
let kept: Kept | null = null;
const open = (): Kept => { if (!kept) throw new Error('No photo was damaged yet.'); return kept; };

export interface Opened { readonly before: Reading; readonly width: number; readonly height: number }

function sheet(width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height), pen = canvas.getContext('2d', { willReadFrequently: true })!;
  pen.imageSmoothingQuality = 'high';
  return { canvas, pen };
}

/** Damages the photo, opens it, and keeps in the window what the comparison needs. */
export async function openDamaged({ photo, one, seed }: { photo: string; one: Case; seed: number }): Promise<Opened> {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(photo), (letter) => letter.charCodeAt(0))]));
  const tileWidth = bitmap.width & ~7, tileHeight = bitmap.height & ~7, tile = sheet(tileWidth, tileHeight);
  tile.pen.drawImage(bitmap, 0, 0);
  bitmap.close();
  // At most this much is compared: the middle of the first tile, the same pixels in every version.
  const w = Math.min(1600, tileWidth), h = Math.min(1600, tileHeight), left = (tileWidth - w) >> 1, top = (tileHeight - h) >> 1;
  const was = tile.pen.getImageData(left, top, w, h);
  const plain = tile.pen.getImageData(0, 0, tileWidth, tileHeight), { smear } = one.damage;
  const damagedTile = (damage: Case['damage']) => {
    const hurt = damagePixels(plain, damage, seed), copy = sheet(tileWidth, tileHeight);
    copy.pen.putImageData(new ImageData(hurt.data as Uint8ClampedArray<ArrayBuffer>, tileWidth, tileHeight), 0, 0);
    return copy.canvas;
  };
  // A hand moves the whole photo one way. A mirrored tile turns its smear around, so it is smeared the other way before.
  const upright = damagedTile(one.damage), mirrored = smear && one.large ? damagedTile({ ...one.damage, smear: { ...smear, degrees: -smear.degrees } }) : upright;
  const [width, height] = !one.large ? [tileWidth, tileHeight] : tileWidth >= tileHeight ? [6000, 4000] : [4000, 6000];
  let full = sheet(width, height);
  for (let y = 0; y * tileHeight < height; y += 1) {
    for (let x = 0; x * tileWidth < width; x += 1) {
      full.pen.setTransform(x % 2 ? -1 : 1, 0, 0, y % 2 ? -1 : 1, (x + x % 2) * tileWidth, (y + y % 2) * tileHeight);
      full.pen.drawImage((x + y) % 2 ? mirrored : upright, 0, 0);
    }
  }
  full.pen.resetTransform();
  const { smaller, saves } = one.damage;
  for (let by = smaller ?? 1; by > 1; by /= 2) {
    const next = sheet(full.canvas.width / 2, full.canvas.height / 2);
    next.pen.drawImage(full.canvas, 0, 0, next.canvas.width, next.canvas.height);
    full = next;
  }
  let file = new Blob();
  for (const quality of saves?.map((value) => value / 100) ?? [smaller ? 0.92 : 0.95]) {
    file = await full.canvas.convertToBlob({ type: 'image/jpeg', quality });
    const saved = await createImageBitmap(file);
    full.pen.drawImage(saved, 0, 0);
    saved.close();
  }
  // Not mended means shown as large as the photo was, the way every program does it.
  const view = sheet(w, h);
  view.pen.drawImage(full.canvas, -left, -top, width, height);
  const damaged = view.pen.getImageData(0, 0, w, h), known = know(was);
  kept = { known, left, top, w, h, was, damaged };
  const driver = window.__gimpshopDriver!;
  await driver.seed!.openImage({ name: `${one.photo.split('/').pop()!}.jpg`, type: 'image/jpeg', bytes: new Uint8Array(await file.arrayBuffer()) });
  await driver.goto!('editor', { ask: 'open', workspace: 'simple' });
  return { before: compare(known, damaged), width, height };
}

/** Reads the photo as it is now at full size and compares it. */
export function readNow(): Reading {
  const { known, left, top, w, h } = open(), doc = window.__gimpshopDriver!.openDocument!()!;
  const all = window.__gimpshopDriver!.photoPixels!(Math.max(doc.width, doc.height));
  if (all?.width !== doc.width) throw new Error(`The photo was read ${String(all?.width)} wide instead of ${String(doc.width)}.`);
  const now = new ImageData(w, h);
  // Three bytes are four letters, so a row that starts at a multiple of three bytes can be read on its own.
  for (let row = 0; row < h; row += 1) {
    const at = ((top + row) * all.width + left) * 4, from = at - at % 3, bytes = atob(all.rgba.slice(from / 3 * 4, Math.ceil((at + w * 4) / 3) * 4));
    for (let i = 0; i < w * 4; i += 1) now.data[row * w * 4 + i] = bytes.charCodeAt(at - from + i);
  }
  open().now = now;
  return compare(known, now);
}

/** The liveliest 400 by 400 of each version, as JPEG. */
export function pictures(): Record<string, string> {
  const { known, w, h, was, damaged, now } = open(), edge = 400;
  let best = -1, at = { x: 0, y: 0 };
  for (let y = 0; y + edge <= h; y += 200) {
    for (let x = 0; x + edge <= w; x += 200) {
      const counts = [0, 0, 0, 0, 0];
      for (let row = 0; row < edge; row += 4) for (let col = 0; col < edge; col += 4) counts[known.place[(y + row) * w + x + col]!]! += 1;
      const worth = Math.min(counts[1]!, 2500) + Math.min(counts[2]!, 3500) + 4 * Math.min(counts[3]!, 800);
      if (worth > best) { best = worth; at = { x, y }; }
    }
  }
  const result: Record<string, string> = {};
  for (const [name, image] of Object.entries({ was, damaged, now })) {
    if (!image) continue;
    const canvas = Object.assign(document.createElement('canvas'), { width: edge, height: edge });
    canvas.getContext('2d')!.putImageData(image, -at.x, -at.y);
    result[name] = canvas.toDataURL('image/jpeg', 0.95).split(',')[1]!;
  }
  return result;
}

let watching = 0, longest = 0;
/** Counts from now on how long the window stood still at worst. */
export function watch(): void {
  clearInterval(watching); longest = 0;
  let last = performance.now();
  watching = window.setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last - 16); last = now; }, 16);
}
export function stoodStill(): number { clearInterval(watching); return longest; }
