type DriverDocument = NonNullable<ReturnType<NonNullable<NonNullable<Window['__gimpshopDriver']>['openDocument']>>>;
export type Pixels = Readonly<{ width: number; height: number; data: Uint8Array }>;
export type Seen = Readonly<{ doc: DriverDocument; px: Pixels }>;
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

export function detail(px: Pixels, box: Box = WHOLE): number {
  let sum = 0, n = 0;
  eachPixel(px, box, (at, x, y) => {
    if (x + 1 >= px.width || y + 1 >= px.height) return;
    const l = lightAt(px.data, at);
    sum += Math.abs(l - lightAt(px.data, at + 4)) + Math.abs(l - lightAt(px.data, at + px.width * 4)); n += 1;
  });
  return sum / Math.max(1, n);
}

function at(px: Pixels, fx: number, fy: number): readonly [number, number, number, number] {
  const x = Math.min(px.width - 1, Math.max(0, Math.floor(fx * px.width))), y = Math.min(px.height - 1, Math.max(0, Math.floor(fy * px.height)));
  const i = (y * px.width + x) * 4;
  return [px.data[i]!, px.data[i + 1]!, px.data[i + 2]!, px.data[i + 3]!];
}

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

export function turnedFrom(degrees: number, width: number, height: number, zoom = 1) {
  const angle = (-degrees * Math.PI) / 180;
  return (fx: number, fy: number): readonly [number, number] => {
    const x = ((fx - 0.5) * width) / zoom, y = ((fy - 0.5) * height) / zoom;
    return [(x * Math.cos(angle) - y * Math.sin(angle)) / width + 0.5, (x * Math.sin(angle) + y * Math.cos(angle)) / height + 0.5];
  };
}

export function shareOfTopColors(px: Pixels, count: number): number {
  const seen = new Map<number, number>();
  let n = 0;
  eachPixel(px, WHOLE, (i) => { const key = ((px.data[i]! >> 4) << 8) | ((px.data[i + 1]! >> 4) << 4) | (px.data[i + 2]! >> 4); seen.set(key, (seen.get(key) ?? 0) + 1); n += 1; });
  return [...seen.values()].sort((a, b) => b - a).slice(0, count).reduce((sum, value) => sum + value, 0) / n;
}

const numbersIn = (value: unknown): number[] => typeof value === 'number' ? [value]
  : Array.isArray(value) ? value.flatMap(numbersIn) : value !== null && typeof value === 'object' ? Object.values(value).flatMap(numbersIn) : [];

export const adjustments = (doc: DriverDocument, kind: RegExp) => doc.layers.flatMap((layer) => layer.effects.filter((effect) => kind.test(effect.type)));
export const hasSetting = (doc: DriverDocument, kind: RegExp, value: number): boolean =>
  adjustments(doc, kind).some((effect) => numbersIn(effect.params).some((number) => Math.abs(number - value) <= Math.max(0.01, Math.abs(value) * 0.03)));

export function saying(doc: DriverDocument, words: string) {
  const plain = (text: string) => text.toLowerCase().replace(/\s+/gu, ' ').trim();
  return doc.layers.filter((layer) => layer.text && plain(layer.text.content) === plain(words));
}
export function changedBox(after: Pixels, before: Pixels, least = 40): Box | null {
  let left = 1, top = 1, right = 0, bottom = 0;
  if (after.width !== before.width || after.height !== before.height) return null;
  eachPixel(after, WHOLE, (i, x, y) => {
    if (Math.abs(after.data[i]! - before.data[i]!) + Math.abs(after.data[i + 1]! - before.data[i + 1]!) + Math.abs(after.data[i + 2]! - before.data[i + 2]!) < least) return;
    left = Math.min(left, x / after.width); right = Math.max(right, (x + 1) / after.width); top = Math.min(top, y / after.height); bottom = Math.max(bottom, (y + 1) / after.height);
  });
  return right > left ? [left, top, right, bottom] : null;
}
export function isUntouched(before: Seen, after: Seen): boolean {
  const plain = ({ doc }: Seen) => JSON.stringify([doc.width, doc.height, doc.guides, doc.layers]);
  return plain(before) === plain(after) && apart(after.px, before.px) < 0.5;
}
export const cropFrom = (box: Box) => (fx: number, fy: number): readonly [number, number] => [box[0] + fx * (box[2] - box[0]), box[1] + fy * (box[3] - box[1])];

export type SavedFile = Readonly<{ name: string; bytes: number; type: 'jpeg' | 'png' | 'webp' | 'other'; width: number; height: number; hasPlace: boolean; profile: string | null }>;
export function savedFile(name: string, file: Buffer): SavedFile {
  const plain = file.toString('latin1'), profile = /desc\0{4}[\s\S]{4}([\x20-\x7e]{3,60})/u.exec(plain)?.[1] ?? (/mluc[\s\S]{24}((?:\0[\x20-\x7e]){3,60})/u.exec(plain)?.[1]?.replace(/\0/gu, '') ?? (/sRGB/u.test(plain.slice(0, 4000)) ? 'sRGB' : null));
  const rest = { name, bytes: file.length, profile, hasPlace: hasPlace(file) };
  if (plain.startsWith('\x89PNG')) return { ...rest, type: 'png', width: file.readUInt32BE(16), height: file.readUInt32BE(20) };
  if (plain.startsWith('RIFF') && plain.slice(8, 12) === 'WEBP') {
    const kind = plain.slice(12, 16), bits = kind === 'VP8L' ? file.readUInt32LE(21) : 0;
    const [width, height] = kind === 'VP8X' ? [file.readUIntLE(24, 3) + 1, file.readUIntLE(27, 3) + 1] : kind === 'VP8L' ? [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1] : [file.readUInt16LE(26) & 0x3fff, file.readUInt16LE(28) & 0x3fff];
    return { ...rest, type: 'webp', width, height };
  }
  if (file[0] !== 0xff || file[1] !== 0xd8) return { ...rest, type: 'other', width: 0, height: 0 };
  let at = 2;
  while (at + 9 < file.length && !(file[at + 1]! >= 0xc0 && file[at + 1]! <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(file[at + 1]!))) at += 2 + file.readUInt16BE(at + 2);
  return { ...rest, type: 'jpeg', width: file.readUInt16BE(at + 7), height: file.readUInt16BE(at + 5) };
}
function hasPlace(file: Buffer): boolean {
  const at = file.indexOf('II*\0', 0, 'latin1'), big = file.indexOf('MM\0*', 0, 'latin1');
  const start = at >= 0 && at < 70_000 ? at : big >= 0 && big < 70_000 ? big : -1;
  if (start < 0) return false;
  const two = (where: number) => (start === at ? file.readUInt16LE(where) : file.readUInt16BE(where)), four = (where: number) => (start === at ? file.readUInt32LE(where) : file.readUInt32BE(where));
  const list = start + four(start + 4);
  return list + 2 < file.length && Array.from({ length: Math.min(200, two(list)) }, (_, i) => list + 2 + i * 12).some((entry) => entry + 2 < file.length && two(entry) === 0x8825);
}
export function withPlace(jpeg: Buffer): Buffer {
  const note = Buffer.alloc(6 + 8 + 2 + 12 + 4 + 2 + 24 + 4 + 0);
  note.write('Exif\0\0II*\0', 0, 'latin1'); note.writeUInt32LE(8, 10); note.writeUInt16LE(1, 14);
  note.writeUInt16LE(0x8825, 16); note.writeUInt16LE(4, 18); note.writeUInt32LE(1, 20); note.writeUInt32LE(26, 24);
  note.writeUInt16LE(2, 32);
  [[1, 'N'], [3, 'E']].forEach(([tag, side], i) => { const e = 34 + i * 12; note.writeUInt16LE(tag as number, e); note.writeUInt16LE(2, e + 2); note.writeUInt32LE(2, e + 4); note.write(`${side as string}\0\0\0`, e + 8, 'latin1'); });
  const head = Buffer.from([0xff, 0xe1, 0, 0]); head.writeUInt16BE(note.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, note, jpeg.subarray(2)]);
}
