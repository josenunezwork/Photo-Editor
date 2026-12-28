/** Makes the pictures of `folderCheckCases.ts`. Every fault is arithmetic in linear light on the good photo at its own size. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeSourceSrgb } from '../marketplaceBatch/decode';
import { encodeOutput } from '../marketplaceBatch/exportImage';
import { dealIntoFolders, folderCheckCases, type Case, type Fault, type Half } from './folderCheckCases';

/** Linear light, three numbers a pixel. */
interface Light { readonly width: number; readonly height: number; readonly rgb: Float32Array }
const LINEAR = Float32Array.from({ length: 256 }, (_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const byte = (v: number) => { const c = Math.max(0, Math.min(1, v)); return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)); };

function lightOf({ width, height, rgba }: { width: number; height: number; rgba: Uint8Array }): Light {
  const rgb = new Float32Array(width * height * 3);
  for (let i = 0; i < width * height; i += 1) for (let c = 0; c < 3; c += 1) rgb[i * 3 + c] = LINEAR[rgba[i * 4 + c]!]!;
  return { width, height, rgb };
}
function bytesOf({ width, height, rgb }: Light, quality = 92): Uint8Array {
  const rgba = new Uint8Array(width * height * 4).fill(255);
  for (let i = 0; i < width * height; i += 1) for (let c = 0; c < 3; c += 1) rgba[i * 4 + c] = byte(rgb[i * 3 + c]!);
  return encodeOutput(rgba, width, height, 'jpeg', quality).bytes;
}

/** Mean over the places `spots` round each pixel; row runs keep a wide disk quick. */
function smear({ width, height, rgb }: Light, spots: readonly (readonly [dx: number, dy: number, weight: number])[]): Light {
  const out = new Float32Array(rgb.length), all = spots.reduce((sum, [, , weight]) => sum + weight, 0);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    let r = 0, g = 0, b = 0;
    for (const [dx, dy, weight] of spots) {
      const at = (Math.max(0, Math.min(height - 1, y + dy)) * width + Math.max(0, Math.min(width - 1, x + dx))) * 3;
      r += rgb[at]! * weight; g += rgb[at + 1]! * weight; b += rgb[at + 2]! * weight;
    }
    const to = (y * width + x) * 3;
    out[to] = r / all; out[to + 1] = g / all; out[to + 2] = b / all;
  }
  return { width, height, rgb: out };
}
/** How much of each pixel a disk of this radius, or a line of this length at 20 degrees, covers: 8 by 8 places in a pixel. */
function spotsOf(radius: number, length: number): (readonly [number, number, number])[] {
  const found = new Map<string, [number, number, number]>(), add = (x: number, y: number) => {
    const dx = Math.round(x), dy = Math.round(y), key = `${String(dx)} ${String(dy)}`, spot = found.get(key) ?? [dx, dy, 0];
    spot[2] += 1; found.set(key, spot);
  };
  if (length) { const turn = 20 * Math.PI / 180; for (let t = -400; t <= 400; t += 1) add(t / 800 * length * Math.cos(turn), t / 800 * length * Math.sin(turn)); }
  else for (let y = -Math.ceil(radius) - 0.4375; y <= radius + 0.5; y += 0.125) for (let x = -Math.ceil(radius) - 0.4375; x <= radius + 0.5; x += 0.125) if (x * x + y * y <= radius * radius) add(x, y);
  return [...found.values()];
}

/** Picture of `width` by `height` whose pixel comes from `from`, four by four neighbors (Catmull-Rom). */
function redraw(photo: Light, width: number, height: number, from: (x: number, y: number) => readonly [number, number]): Light {
  const rgb = new Float32Array(width * height * 3), weights = (t: number) => [((2 - t) * t - 1) * t / 2, ((3 * t - 5) * t * t + 2) / 2, ((4 - 3 * t) * t + 1) * t / 2, (t - 1) * t * t / 2];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const [sx, sy] = from(x + 0.5, y + 0.5), left = Math.floor(sx - 0.5), top = Math.floor(sy - 0.5), wx = weights(sx - 0.5 - left), wy = weights(sy - 0.5 - top);
    for (let j = 0; j < 4; j += 1) for (let i = 0; i < 4; i += 1) {
      const at = (Math.max(0, Math.min(photo.height - 1, top - 1 + j)) * photo.width + Math.max(0, Math.min(photo.width - 1, left - 1 + i))) * 3, weight = wx[i]! * wy[j]!;
      for (let c = 0; c < 3; c += 1) rgb[(y * width + x) * 3 + c]! += photo.rgb[at + c]! * weight;
    }
  }
  return { width, height, rgb };
}
function turned(photo: Light, degrees: number): Light {
  const turn = degrees * Math.PI / 180, c = Math.cos(turn), s = Math.sin(turn), { width, height } = photo;
  const scale = Math.min(width / (Math.abs(c) * width + Math.abs(s) * height), height / (Math.abs(s) * width + Math.abs(c) * height));
  const w = Math.floor(width * scale), h = Math.floor(height * scale);
  return redraw(photo, w, h, (x, y) => { const dx = x - w / 2, dy = y - h / 2; return [width / 2 + c * dx + s * dy, height / 2 - s * dx + c * dy]; });
}
/** Each new pixel is the mean of the old ones under it. */
function shrunk(photo: Light, long: number): Light {
  const by = Math.max(photo.width, photo.height) / long, width = Math.round(photo.width / by), height = Math.round(photo.height / by), rgb = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const x0 = x * photo.width / width, x1 = (x + 1) * photo.width / width, y0 = y * photo.height / height, y1 = (y + 1) * photo.height / height;
    let all = 0;
    for (let sy = Math.floor(y0); sy < Math.min(photo.height, y1); sy += 1) for (let sx = Math.floor(x0); sx < Math.min(photo.width, x1); sx += 1) {
      const weight = (Math.min(sx + 1, x1) - Math.max(sx, x0)) * (Math.min(sy + 1, y1) - Math.max(sy, y0));
      all += weight;
      for (let c = 0; c < 3; c += 1) rgb[(y * width + x) * 3 + c]! += photo.rgb[(sy * photo.width + sx) * 3 + c]! * weight;
    }
    for (let c = 0; c < 3; c += 1) rgb[(y * width + x) * 3 + c]! /= all;
  }
  return { width, height, rgb };
}
function spoil(photo: Light, { disk, gain, keep, long, shake, turn }: Fault): Light {
  let light = photo;
  if (keep) {
    const [left, top, right, bottom] = keep.map((share, i) => Math.round(share * (i % 2 ? light.height : light.width))) as [number, number, number, number], width = right - left, height = bottom - top, rgb = new Float32Array(width * height * 3);
    for (let y = 0; y < height; y += 1) rgb.set(light.rgb.subarray(((top + y) * light.width + left) * 3, ((top + y) * light.width + right) * 3), y * width * 3);
    light = { width, height, rgb };
  }
  if (gain) light = { ...light, rgb: light.rgb.map((v, i) => v * gain[i % 3]!) };
  if (disk || shake) { const side = Math.max(light.width, light.height); light = smear(light, spotsOf((disk ?? 0) * side, (shake ?? 0) * side)); }
  if (turn) light = turned(light, turn);
  return long ? shrunk(light, long) : light;
}

const GOODS = ['Clay mug, 300 ml', 'Linen lamp', 'Oak tray, large', 'Wool blanket', 'Glass bottle', 'Basket, seagrass', 'Candle, amber', 'Tea towel, set of 3', 'Serving bowl', 'Desk lamp, brass', 'Cushion, ochre', 'Vase, ribbed'];
const PAGES = {
  prices: `<body style="margin:0;padding:70px 90px;width:1220px;height:1660px;font:30px Georgia;color:#222;background:#fdfcf8"><h1 style="font-size:58px">Prices, spring</h1>${GOODS.map((name, i) => `<p style="display:flex;justify-content:space-between;border-bottom:1px solid #bbb;padding-bottom:16px"><span>${name}</span><span>$${String(12 + i * 7)}.50</span></p>`).join('')}<p style="font-size:22px">All prices with tax. Orders over $80 are sent free of charge.</p></body>`,
  window: `<body style="margin:0;width:1500px;height:1000px;font:20px Arial;color:#1d1d1f;background:#fff"><div style="background:#ececef;height:56px;padding:14px;box-sizing:border-box">Orders - June.xlsx</div><div style="display:flex"><nav style="width:240px;height:944px;background:#f6f6f8;padding:16px;line-height:2.4">Inbox<br>Orders<br>Customers<br>Stock<br>Reports<br>Settings</nav><table cellpadding="13" style="flex:1;border-collapse:collapse" border="1" bordercolor="#ddd">${GOODS.concat(GOODS.slice(0, 4)).map((name, i) => `<tr><td>${String(4100 + i * 3)}</td><td>${name}</td><td>${String((i * 5) % 9 + 1)}</td><td>$${String(12 + i * 7)}.50</td><td>${i % 3 ? 'Sent' : 'Open'}</td></tr>`).join('')}</table></div></body>`,
} as const;
async function pageOf(kind: 'prices' | 'window'): Promise<Uint8Array> {
  const { chromium } = await import('@playwright/test'), browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ offline: true, viewport: kind === 'prices' ? { width: 1400, height: 1800 } : { width: 1500, height: 1000 } })).newPage();
    await page.setContent(PAGES[kind]);
    return new Uint8Array(await page.screenshot({ type: 'jpeg', quality: 92 }));
  } finally { await browser.close(); }
}

/** The work photos are up to 24 megapixels, on which a wide blur takes minutes: those are spoiled at this long side. */
const WORK_LONG = 2400;

export interface Made { readonly folder: string; readonly file: string; readonly case: Case }
/** Writes the folders of one half under `out`; a picture that is there already is kept. `part` of `parts`: every so many only, to make them side by side. */
export async function makeFolders(half: Half, photos: string, out: string, [part, parts]: readonly [number, number] = [0, 1]): Promise<Made[]> {
  const made: Made[] = [];
  let number = 0;
  for (const [index, cases] of dealIntoFolders(folderCheckCases(half)).entries()) {
    const folder = join(out, half, String(index + 1));
    mkdirSync(folder, { recursive: true });
    for (const one of cases) {
      const file = `IMG_${String(number += 1).padStart(4, '0')}.jpg`, path = join(folder, file);
      made.push({ folder, file, case: one });
      if (existsSync(path) || number % parts !== part) continue;
      if (one.fault.page) { writeFileSync(path, await pageOf(one.fault.page)); continue; }
      const source = ['.jpg', '.png'].map((end) => join(photos, one.photo + end)).find((name) => existsSync(name));
      if (!source) throw new Error(`There is no ${one.photo} in ${photos}.`);
      const bytes = new Uint8Array(readFileSync(source));
      if (one.word === 'good' || one.fault.again === 'bytes' || Object.keys(one.fault).length === 0) { writeFileSync(path, bytes); continue; }
      const decoded = await decodeSourceSrgb(bytes);
      if (!decoded.ok) throw new Error(`${one.photo}: ${decoded.reason}`);
      const whole = lightOf(decoded.source), light = half === 'work' && Math.max(whole.width, whole.height) > WORK_LONG ? shrunk(whole, WORK_LONG) : whole;
      writeFileSync(path, typeof one.fault.again === 'number' ? bytesOf(shrunk(light, one.fault.again), 70) : bytesOf(spoil(light, one.fault)));
    }
  }
  return made;
}
