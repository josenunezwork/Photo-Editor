// Pictures for the photo check: loading, the small changes every fix must survive, and generated scenes whose true
// product outline, colours and shadow are known.
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), jpeg = require('jpeg-js'), { PNG } = require('pngjs');

export const REFUSED = /hold[-_ ]?out|held[-_ ]?out/i;
const refuse = file => { if (REFUSED.test(file)) throw new Error('A photo check may not open this path.'); };
export function loadPhoto(file) {
  refuse(file); refuse(fs.realpathSync(file));
  const raw = fs.readFileSync(file), png = raw[0] === 0x89, p = png ? PNG.sync.read(raw) : jpeg.decode(raw, { maxMemoryUsageInMB: 4096, maxResolutionInMP: 200 });
  return { w: p.width, h: p.height, d: new Uint8Array(p.data) };
}
export const saveJpeg = (file, im) => fs.writeFileSync(file, jpeg.encode({ width: im.w, height: im.h, data: Buffer.from(im.d) }, 90).data);

export const LIN = Float32Array.from({ length: 256 }, (_, c) => { c /= 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
export const toSrgb = v => 255 * (v <= .0031308 ? Math.max(0, v) * 12.92 : 1.055 * Math.min(1, v) ** (1 / 2.4) - .055);

function remap(im, w, h, at) { // bilinear; `at(x, y)` answers the source point
  const d = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let [u, v] = at(x, y); u = Math.max(0, Math.min(im.w - 1, u)); v = Math.max(0, Math.min(im.h - 1, v));
    const a = Math.min(im.w - 2, u | 0), b = Math.min(im.h - 2, v | 0), p = u - a, q = v - b, i = (b * im.w + a) * 4, o = (y * w + x) * 4;
    for (let c = 0; c < 4; c++) d[o + c] = (im.d[i + c] * (1 - p) + im.d[i + 4 + c] * p) * (1 - q) + (im.d[i + im.w * 4 + c] * (1 - p) + im.d[i + im.w * 4 + 4 + c] * p) * q + .5;
  }
  return { w, h, d };
}
export function shrink(im, longest) { // area average
  const s = longest / Math.max(im.w, im.h);
  if (s >= 1) return im;
  const w = Math.max(1, Math.round(im.w * s)), h = Math.max(1, Math.round(im.h * s)), sum = new Float32Array(w * h * 4), n = new Float32Array(w * h), d = new Uint8Array(w * h * 4);
  for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) { const o = Math.min(h - 1, y * s | 0) * w + Math.min(w - 1, x * s | 0), i = (y * im.w + x) * 4; n[o]++; for (let c = 0; c < 4; c++) sum[o * 4 + c] += im.d[i + c]; }
  for (let i = 0; i < d.length; i++) d[i] = sum[i] / n[i >> 2] + .5;
  return { w, h, d };
}
const resave = (im, quality) => ({ ...im, d: new Uint8Array(jpeg.decode(jpeg.encode({ width: im.w, height: im.h, data: Buffer.from(im.d) }, quality).data, { maxMemoryUsageInMB: 4096, maxResolutionInMP: 200 }).data) });
const TURN = 2 * Math.PI / 180, turn = (x, y, w, h, a) => [(x - w / 2) * Math.cos(a) + (y - h / 2) * Math.sin(a) + w / 2, (y - h / 2) * Math.cos(a) - (x - w / 2) * Math.sin(a) + h / 2];

/** Changes a person would not notice. A photo may hold alpha, which a JPEG drops, so `q85` leaves such a photo as it is. */
export const CHANGES = ['mirror', 'crop1', 'q85', 'x115', 'turn2'];
export function change(im, name) {
  if (name === 'mirror') return remap(im, im.w, im.h, (x, y) => [im.w - 1 - x, y]);
  if (name === 'crop1') return remap(im, im.w - 1, im.h - 1, (x, y) => [x + 1, y + 1]);
  if (name === 'q85') return im.d.some((v, i) => i % 4 === 3 && v < 255) ? im : resave(im, 85);
  if (name === 'x115') return remap(im, Math.round(im.w * 1.15), Math.round(im.h * 1.15), (x, y) => [(x + .5) / 1.15 - .5, (y + .5) / 1.15 - .5]);
  if (name === 'turn2') return remap(im, im.w, im.h, (x, y) => turn(x, y, im.w, im.h, TURN));
  return im;
}

// Generated scenes are drawn in a 512 x 512 space. A shape answers true/false, or a 0..1 share for soft edges.
const oval = (cx, cy, rx, ry) => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1;
const box = (x0, y0, x1, y1) => (x, y) => x >= x0 && x < x1 && y >= y0 && y < y1;
const line = (x0, y0, x1, y1, r) => (x, y) => { const t = Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / ((x1 - x0) ** 2 + (y1 - y0) ** 2))); return Math.hypot(x - x0 - t * (x1 - x0), y - y0 - t * (y1 - y0)) < r; };
const any = shapes => (x, y) => shapes.some(shape => shape(x, y));
const round = (rgb, x0, x1) => x => rgb.map(v => v * (1 - .35 * Math.max(0, (x - x0) / (x1 - x0)) ** 1.5));
const pool = (cx, cy, rx, ry, k) => (x, y) => 1 - k * Math.exp(-(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2));
const both = (a, b) => (x, y) => a(x, y) * b(x, y);
const under = pool(250, 389, 140, 11, .65), beside = both(pool(370, 372, 95, 26, .6), pool(256, 389, 120, 8, .6));
const near = (bg, k) => bg.map(v => v * k), GAP = 'gap';
const clay = [176, 96, 66], navy = [40, 52, 84], green = [60, 110, 80], brown = [104, 66, 42], black = [34, 33, 34];

/** Loose hairs around a ball: each is a thin curved line that fades towards its tip. */
function furBall(cx, cy, r, hairs) {
  const N = 1024, map = new Float32Array(N * N); let seed = 5;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  for (let q = 0; q < hairs; q++) { const a = random() * 6.2832, bend = .5 * (random() - .5), length = 12 + random() * 34, width = .5 + random() * .9;
    for (let t = 0; t < length; t += .25) { const A = a + bend * t / 45, x = (cx + (r - 3 + t) * Math.cos(A)) * 2, y = (cy + (r - 3 + t) * Math.sin(A)) * 2, k = width * (1 - t / length * .6);
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const X = Math.round(x) + i, Y = Math.round(y) + j; if (X < 0 || Y < 0 || X >= N || Y >= N) continue; map[Y * N + X] = Math.max(map[Y * N + X], Math.min(1, Math.max(0, k - Math.hypot(X - x, Y - y) + .5)) * .9); } } }
  return (x, y) => Math.hypot(x - cx, y - cy) < r ? 1 : map[Math.min(N - 1, y * 2 | 0) * N + Math.min(N - 1, x * 2 | 0)];
}
const wave = (dy, r) => Array.from({ length: 40 }, (_, i) => { const p = t => [110 + t * 4.7, 250 + dy + 85 * Math.sin(t / 6) + t], a = p(i), b = p(i + 1); return line(...a, ...b, r); });

const SCENES = {
  'handle gap': () => ({ light: under, layers: [[oval(330, 270, 54, 72), clay], [oval(334, 270, 28, 46), GAP], [box(150, 165, 320, 385), round(clay, 150, 320)]] }),
  'pale oval label': bg => ({ light: under, layers: [[box(170, 150, 340, 385), navy], [oval(255, 265, 60, 50), near(bg, .97)]] }),
  'pale side label': bg => ({ light: under, layers: [[box(170, 150, 340, 385), green], [oval(300, 265, 34, 60), near(bg, .985)]] }),
  'pale box label': bg => ({ light: under, layers: [[box(170, 150, 340, 385), round(clay, 170, 340)], [box(190, 220, 310, 300), near(bg, .975)]] }),
  'pale parts': bg => ({ light: under, layers: [[any([oval(160, 172, 50, 54), oval(350, 172, 50, 54)]), brown], [any([oval(158, 170, 36, 40), oval(352, 170, 36, 40)]), near(bg, .97)], [any([oval(256, 200, 95, 80), oval(256, 290, 100, 97)]), brown], [box(150, 372, 362, 389), near(bg, .93)]] }),
  'grey metal': () => ({ light: pool(250, 391, 140, 8, .5), layers: [[box(130, 120, 380, 372), x => { const v = 160 * (1.06 - .08 * Math.sin(x * .05)); return [v, v + 1, v + 2]; }], [box(130, 369, 380, 372), [56, 56, 57]], [box(130, 372, 380, 388), (x, y) => { const v = 160 * (1 + .05 * Math.sin(y * 1.4)); return [v, v + 1, v + 2]; }]] }),
  'thin dark sole': () => ({ light: pool(258, 385, 165, 14, .85), layers: [[any([box(125, 290, 392, 383), box(125, 220, 250, 383)]), brown], [box(120, 383, 400, 389), [40, 30, 24]]] }),
  cables: () => ({ light: under, layers: [[any(wave(0, 2.2)), [120, 122, 126]], [any(wave(-40, 1.8)), [60, 60, 64]], [box(300, 300, 380, 389), [45, 45, 48]]] }),
  'loose hair': () => ({ layers: [[furBall(256, 270, 115, 900), (x, y) => near([140, 100, 66], 1 + .12 * Math.sin(x / 1.5) * Math.sin(y / 2))]] }),
  'pale hair': () => ({ layers: [[furBall(256, 270, 115, 900), (x, y) => near([205, 172, 122], 1 + .08 * Math.sin(x / 1.5) * Math.sin(y / 2))]] }),
  'fur on a shadow': () => ({ light: pool(290, 372, 150, 30, .65), layers: [[furBall(256, 270, 110, 900), (x, y) => near([92, 64, 46], 1 + .12 * Math.sin(x / 1.5) * Math.sin(y / 2))]] }),
  'brushed edge': () => ({ light: pool(256, 392, 120, 10, .5), layers: [[(x, y) => 1 / (1 + Math.exp((Math.hypot(x - 256, (y - 270) * 1.02) - 112) / 2.6)), (x, y) => near([130, 130, 132], 1 + .1 * Math.sin(x * 1.1) * Math.sin(y / 3))]] }),
  'floor shadow': () => ({ light: beside, layers: [[box(150, 170, 330, 390), x => near(navy, 1.3 - .4 * (x - 150) / 180)]] }),
  'clay on a shadow': () => ({ light: beside, layers: [[any([box(170, 150, 330, 380), oval(250, 380, 80, 10)]), round(clay, 170, 330)]] }),
  'white on black feet': bg => ({ light: under, layers: [[box(150, 170, 360, 374), near(bg, .9)], [any([box(160, 374, 190, 390), box(320, 374, 350, 390)]), black]] }),
};
export const SCENE_NAMES = Object.keys(SCENES);
export const BACKDROPS = { white: [254, 254, 254], cream: [228, 220, 207], grey: [200, 202, 205] };

/**
 * One scene as a photo, with what is true of it: `cover` the product's share of each pixel, `fg` that share's linear
 * light, `light` how much of the backdrop's light a shadow leaves. Light mixes in linear space, as in a camera.
 */
export function drawScene(name, backdrop, scale, changed) {
  const bg = BACKDROPS[backdrop], scene = SCENES[name](bg), k = scale * (changed === 'x115' ? 1.15 : 1), size = Math.round(512 * k) - (changed === 'crop1' ? 1 : 0), shift = changed === 'crop1' ? 1 : 0;
  const n = size * size, d = new Uint8Array(n * 4), cover = new Float32Array(n), fg = new Float32Array(n * 3), light = new Float32Array(n), steps = scale > 2 ? 2 : 3, linear = bg.map(v => LIN[v]);
  const shapes = scene.layers.map(([shape, colour]) => [shape, typeof colour === 'function' ? colour : () => colour, colour === GAP]);
  const lin = v => { v = Math.max(0, Math.min(1, v / 255)); return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
  let seed = 11; const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296 - .5; };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x; let share = 0, lit = 0; const sum = [0, 0, 0];
    for (let q = 0; q < steps * steps; q++) {
      let X = (x + shift + (q % steps + .5) / steps) / k, Y = (y + shift + ((q / steps | 0) + .5) / steps) / k;
      if (changed === 'mirror') X = 512 - X;
      if (changed === 'turn2') [X, Y] = turn(X, Y, 512, 512, TURN);
      let a = 0, c = [0, 0, 0];
      for (const [shape, colour, gap] of shapes) { const s = Number(shape(X, Y)); if (!s) continue; if (gap) { a = 0; c = [0, 0, 0]; continue; } const rgb = colour(X, Y); for (let z = 0; z < 3; z++) c[z] = c[z] * (1 - s) + lin(rgb[z]) * s; a = a * (1 - s) + s; }
      share += a; lit += (scene.light?.(X, Y) ?? 1) * (1 - .06 * Y / 512); for (let z = 0; z < 3; z++) sum[z] += c[z];
    }
    const t = steps * steps, grain = random() * 3; cover[i] = share / t; light[i] = lit / t; d[i * 4 + 3] = 255;
    for (let z = 0; z < 3; z++) { fg[i * 3 + z] = sum[z] / t; d[i * 4 + z] = Math.max(0, Math.min(255, Math.round(toSrgb(sum[z] / t + (1 - cover[i]) * light[i] * linear[z]) + grain))); }
  }
  const im = { w: size, h: size, d };
  return { ...(changed === 'q85' ? resave(im, 85) : im), truth: { cover, fg, light } };
}
