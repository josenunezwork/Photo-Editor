/** What the checks of the exam measure on the open document and on its pixels. Nothing here knows the program under test. */

/** What the driver of a test build says of the open document (`src/driver/parts/openDocument.part.ts`). */
type DriverDocument = NonNullable<ReturnType<NonNullable<NonNullable<Window['__gimpshopDriver']>['openDocument']>>>;
export type Pixels = Readonly<{ width: number; height: number; data: Uint8Array }>;
/** The document and the photo as it looks, read from the app itself. */
export type Seen = Readonly<{ doc: DriverDocument; px: Pixels }>;
/** Left, top, right, bottom as fractions of the picture. */
export type Box = readonly [number, number, number, number];
export const WHOLE: Box = [0, 0, 1, 1];

export type Look = Readonly<{ r: number; g: number; b: number; alpha: number; light: number; linear: number; spread: number; color: number }>;

const linearOf = (byte: number): number => { const v = byte / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const lightAt = (data: Uint8Array, at: number): number => 0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]!;

function eachPixel(px: Pixels, box: Box, visit: (at: number, x: number, y: number) => void): void {
  for (let y = Math.floor(box[1] * px.height); y < Math.min(px.height, Math.ceil(box[3] * px.height)); y += 1) {
    for (let x = Math.floor(box[0] * px.width); x < Math.min(px.width, Math.ceil(box[2] * px.width)); x += 1) visit((y * px.width + x) * 4, x, y);
  }
}

/** Mean color, how light (0 to 255), how light in linear light (0 to 1), how far light and dark lie apart, and how colorful an area is. */
export function look(px: Pixels, box: Box = WHOLE): Look {
  let n = 0, r = 0, g = 0, b = 0, alpha = 0, light = 0, squares = 0, linear = 0, color = 0;
  eachPixel(px, box, (at) => {
    const [red, green, blue] = [px.data[at]!, px.data[at + 1]!, px.data[at + 2]!], l = lightAt(px.data, at);
    n += 1; r += red; g += green; b += blue; alpha += px.data[at + 3]!; light += l; squares += l * l;
    linear += 0.2126 * linearOf(red) + 0.7152 * linearOf(green) + 0.0722 * linearOf(blue);
    color += Math.max(red, green, blue) - Math.min(red, green, blue);
  });
  const mean = light / n;
  return { r: r / n, g: g / n, b: b / n, alpha: alpha / n, light: mean, linear: linear / n, spread: Math.sqrt(Math.max(0, squares / n - mean * mean)), color: color / n };
}

/** How much fine detail an area has: the mean step from one pixel to the next. Falls with blur. */
export function detail(px: Pixels, box: Box = WHOLE): number {
  let sum = 0, n = 0;
  eachPixel(px, box, (at, x, y) => {
    if (x + 1 >= px.width || y + 1 >= px.height) return;
    const l = lightAt(px.data, at);
    sum += Math.abs(l - lightAt(px.data, at + 4)) + Math.abs(l - lightAt(px.data, at + px.width * 4)); n += 1;
  });
  return sum / Math.max(1, n);
}

/** The pixel at a place given in fractions, color premultiplied by nothing. */
function at(px: Pixels, fx: number, fy: number): readonly [number, number, number, number] {
  const x = Math.min(px.width - 1, Math.max(0, Math.floor(fx * px.width))), y = Math.min(px.height - 1, Math.max(0, Math.floor(fy * px.height)));
  const i = (y * px.width + x) * 4;
  return [px.data[i]!, px.data[i + 1]!, px.data[i + 2]!, px.data[i + 3]!];
}

/**
 * Mean difference (0 to 255) between `after` and `before`, where `from` says which place of `before` each place of `after`
 * shows. Places outside `before` are left out. Also the whole test of a turn, a mirror or a crop.
 */
export function apart(after: Pixels, before: Pixels, from: (fx: number, fy: number) => readonly [number, number] = (x, y) => [x, y], box: Box = WHOLE): number {
  let sum = 0, n = 0;
  for (let y = 0; y < 160; y += 1) {
    for (let x = 0; x < 160; x += 1) {
      const fx = box[0] + ((x + 0.5) / 160) * (box[2] - box[0]), fy = box[1] + ((y + 0.5) / 160) * (box[3] - box[1]);
      const [bx, by] = from(fx, fy);
      if (bx < 0 || by < 0 || bx >= 1 || by >= 1) continue;
      const a = at(after, fx, fy), b = at(before, bx, by);
      sum += (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) + Math.abs(a[3] - b[3])) / 3; n += 1;
    }
  }
  return n === 0 ? 255 : sum / n;
}

/** Where a place of a picture turned clockwise by `degrees` around its middle stood before; `zoom` above 1 when the corners were cut away. */
export function turnedFrom(degrees: number, width: number, height: number, zoom = 1) {
  const angle = (-degrees * Math.PI) / 180;
  return (fx: number, fy: number): readonly [number, number] => {
    const x = ((fx - 0.5) * width) / zoom, y = ((fy - 0.5) * height) / zoom;
    return [(x * Math.cos(angle) - y * Math.sin(angle)) / width + 0.5, (x * Math.sin(angle) + y * Math.cos(angle)) / height + 0.5];
  };
}

/** The share of the picture that its `count` most frequent colors cover, colors told apart in steps of 16. */
export function shareOfTopColors(px: Pixels, count: number): number {
  const seen = new Map<number, number>();
  let n = 0;
  eachPixel(px, WHOLE, (i) => { const key = ((px.data[i]! >> 4) << 8) | ((px.data[i + 1]! >> 4) << 4) | (px.data[i + 2]! >> 4); seen.set(key, (seen.get(key) ?? 0) + 1); n += 1; });
  return [...seen.values()].sort((a, b) => b - a).slice(0, count).reduce((sum, value) => sum + value, 0) / n;
}

const numbersIn = (value: unknown): number[] => typeof value === 'number' ? [value]
  : Array.isArray(value) ? value.flatMap(numbersIn) : value !== null && typeof value === 'object' ? Object.values(value).flatMap(numbersIn) : [];

/** Every adjustment of the document whose kind fits, on any layer. */
export const adjustments = (doc: DriverDocument, kind: RegExp) => doc.layers.flatMap((layer) => layer.effects.filter((effect) => kind.test(effect.type)));
/** Whether an adjustment of that kind carries that number. */
export const hasSetting = (doc: DriverDocument, kind: RegExp, value: number): boolean =>
  adjustments(doc, kind).some((effect) => numbersIn(effect.params).some((number) => Math.abs(number - value) <= Math.max(0.01, Math.abs(value) * 0.03)));

/** Text layers that say something, compared without regard to case and spaces. */
export function saying(doc: DriverDocument, words: string) {
  const plain = (text: string) => text.toLowerCase().replace(/\s+/gu, ' ').trim();
  return doc.layers.filter((layer) => layer.text && plain(layer.text.content) === plain(words));
}
/** Where what differs between two pictures of the same size lies, as fractions; null when nothing does. */
export function changedBox(after: Pixels, before: Pixels, least = 40): Box | null {
  let left = 1, top = 1, right = 0, bottom = 0;
  if (after.width !== before.width || after.height !== before.height) return null;
  eachPixel(after, WHOLE, (i, x, y) => {
    if (Math.abs(after.data[i]! - before.data[i]!) + Math.abs(after.data[i + 1]! - before.data[i + 1]!) + Math.abs(after.data[i + 2]! - before.data[i + 2]!) < least) return;
    left = Math.min(left, x / after.width); right = Math.max(right, (x + 1) / after.width); top = Math.min(top, y / after.height); bottom = Math.max(bottom, (y + 1) / after.height);
  });
  return right > left ? [left, top, right, bottom] : null;
}
/** The same picture, layers and size; what is selected and which tool is out do not count. */
export function isUntouched(before: Seen, after: Seen): boolean {
  const plain = ({ doc }: Seen) => JSON.stringify([doc.width, doc.height, doc.guides, doc.layers]);
  return plain(before) === plain(after) && apart(after.px, before.px) < 0.5;
}
/** What of a photo another picture shows when the photo was only cut: the best fitting crop of `width` by `height` around `fx`. */
export const cropFrom = (box: Box) => (fx: number, fy: number): readonly [number, number] => [box[0] + fx * (box[2] - box[0]), box[1] + fy * (box[3] - box[1])];
