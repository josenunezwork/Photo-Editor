// The README's opening: the app's name, then its own icons, each one turning into what it does and then into the next icon.
//   node scripts/readme-film/intro/make.mjs <intro folder> <work folder> <out.svg> [light]
// The intro folder holds brand.json (name, tagline); the work folder the pictures pictures.mjs made. ../intro.ts runs both.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [intro, work, out, scheme] = process.argv.slice(2);
if (!out) throw new Error('Give the intro folder, the work folder and the .svg to write.');
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const here = dirname(fileURLToPath(import.meta.url));
const icons = json(join(here, '../icons.json')), shapes = json(join(here, 'shapes.json')), brand = json(join(intro, 'brand.json'));
/** The name as it is drawn, not typed. Its letters take the color around them; its one coral door stays. */
const drawnName = readFileSync(join(here, 'name.svg'), 'utf8');
if (!drawnName.includes(`aria-label="${brand.name}"`)) throw new Error(`intro/name.svg does not say ${brand.name}: it has to be drawn anew.`);
/** Two grounds, for a page in the dark and a light one. */
const LOOK = scheme === 'light' ? { ground: '#f5f5f7', ink: '#0b0b0c', quiet: '#5c5c61' } : { ground: '#0b0b0c', ink: '#fff', quiet: '#a1a1a6' };
const CORAL = '#ff6a5c';

// ---- The story, in seconds. Each link: its icon, the words beside it, the picture it works on, when it holds the stage.
const LOOP = 17;
const STORY = [
  { icon: 'tools/Brush', words: 'Brush', picture: 'lake', start: 1.0, end: 3.25 },
  { icon: 'glyphs/CropToSelection', words: 'Crop', picture: 'lake', start: 3.25, end: 4.95 },
  { icon: 'glyphs/Adjustment', words: 'Adjustments', picture: 'dusk', start: 4.95, end: 6.6 },
  { icon: 'glyphs/NewText', words: 'Text', picture: 'dusk', start: 6.6, end: 8.05 },
  { icon: 'glyphs/PutBehind', words: 'Put Behind', picture: 'dusk', start: 8.05, end: 9.55 },
  { icon: 'glyphs/LassoFree', words: 'Lasso', picture: 'shoe', start: 9.55, end: 11.6 },
  { icon: 'start/Sparkles', words: 'Ask', picture: 'blue', start: 11.6, end: 14.1 },
  { icon: 'glyphs/ShopReady', words: 'Shop Ready', picture: 'products', start: 14.1, end: 16.2 },
];
const BRUSH = STORY[0], SHOP = STORY.at(-1);
const SENTENCE = 'make it blue';
const PRODUCTS = ['backpack', 'bottle', 'mug', 'runner', 'headphones', 'candle', 'sneaker'];

// ---- The stage
const W = 1280, H = 640, MID = W / 2;
const FRAME = { x: 190, y: 40, w: 900, h: 560, r: 16 };
const PHOTO = { x: 190, y: 20, w: 1000 }; // where the lake lies behind the frame
const SHOE = { x: 190, y: 20, w: 900 };
const K = PHOTO.w / 1648;
const onLake = ([x, y]) => [PHOTO.x + x * K, PHOTO.y + y * K];
const onShoe = ([x, y]) => [SHOE.x + (x * SHOE.w) / 1648, SHOE.y + (y * SHOE.w) / 1648];
const ROW = { y: 498, size: 84, pitch: 102 };
const rowX = (i) => MID + (i - (STORY.length - 1) / 2) * ROW.pitch;
const CELL = { size: 218, pitch: 238 };
const cell = (i) => [MID + ((i % 4) - 1.5) * CELL.pitch, H / 2 + (i < 4 ? -0.5 : 0.5) * CELL.pitch];

// ---- Small helpers
const n = (v, d = 1) => String(Number(v.toFixed(d)));
const lerp = (a, b, k) => a + (b - a) * k;
const mix = (a, b, k) => a.map((p, i) => [lerp(p[0], b[i][0], k), lerp(p[1], b[i][1], k)]);
const span = (t, a, b) => Math.min(1, Math.max(0, (t - a) / (b - a)));
const easeOut = (k) => 1 - (1 - k) ** 3;
const easeIn = (k) => k ** 2.4;
const easeBoth = (k) => (k < 0.5 ? 4 * k ** 3 : 1 - (2 - 2 * k) ** 3 / 2);
const overshoot = (k, s = 1.5) => 1 + (s + 1) * (k - 1) ** 3 + s * (k - 1) ** 2;
const OUT = 'cubic-bezier(.16,.84,.3,1)', IN = 'cubic-bezier(.6,0,.9,.4)', BOTH = 'cubic-bezier(.65,0,.3,1)', BACK = 'cubic-bezier(.3,1.5,.55,1)', LINE = 'linear';
const line = (points, close = '') => `M${points.map((p) => `${n(p[0])} ${n(p[1])}`).join('L')}${close}`;
/** A closed curve through the middles of its sides: round everywhere, few points. */
const curve = (points) => {
  const middle = (i) => { const a = points[i % points.length], b = points[(i + 1) % points.length]; return `${n((a[0] + b[0]) / 2)} ${n((a[1] + b[1]) / 2)}`; };
  return `M${middle(0)}${points.map((_, i) => { const p = points[(i + 1) % points.length]; return `Q${n(p[0])} ${n(p[1])} ${middle(i + 1)}`; }).join('')}Z`;
};
/** `count` points at even steps along a line; closed shapes come back to their start. */
function resample(points, count, closed = true) {
  const p = closed ? [...points, points[0]] : points, at = [0];
  for (let i = 1; i < p.length; i += 1) at.push(at[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  return Array.from({ length: count }, (_, i) => {
    const d = (at.at(-1) * i) / (closed ? count : count - 1);
    let j = 0; while (j < p.length - 2 && at[j + 1] < d) j += 1;
    const k = (d - at[j]) / (at[j + 1] - at[j] || 1);
    return [lerp(p[j][0], p[j + 1][0], k), lerp(p[j][1], p[j + 1][1], k)];
  });
}
const cubic = (a, b, c, d, k) => [0, 1].map((i) => (1 - k) ** 3 * a[i] + 3 * k * (1 - k) ** 2 * b[i] + 3 * k * k * (1 - k) * c[i] + k ** 3 * d[i]);
/** Points along a path of M and C only. */
const alongCubics = (start, parts, steps = 24) => {
  const points = [start]; let from = start;
  for (const [b, c, d] of parts) { for (let i = 1; i <= steps; i += 1) points.push(cubic(from, b, c, d, i / steps)); from = d; }
  return points;
};
/** Turns a closed outline so that it starts at the point nearest its top middle and runs to the left from there. */
function fromTop(points) {
  const turn = points.reduce((sum, p, i) => { const q = points[(i + 1) % points.length]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0);
  const p = turn > 0 ? [...points].reverse() : points;
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]), middle = (Math.min(...xs) + Math.max(...xs)) / 2, top = Math.min(...ys);
  let best = 0;
  p.forEach((q, i) => { if (Math.abs(q[0] - middle) + 3 * (q[1] - top) < Math.abs(p[best][0] - middle) + 3 * (p[best][1] - top)) best = i; });
  return [...p.slice(best), ...p.slice(0, best)];
}
const boxPoints = (x, y, w, h, r, count) => {
  const corner = (cx, cy, from) => Array.from({ length: 9 }, (_, i) => { const a = from + (i / 8) * (Math.PI / 2); return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
  return fromTop(resample([...corner(x + w - r, y + r, -Math.PI / 2), ...corner(x + w - r, y + h - r, 0), ...corner(x + r, y + h - r, Math.PI / 2), ...corner(x + r, y + r, Math.PI)], count));
};

// ---- Animation. Everything runs on the picture's one SMIL clock, one LOOP long. CSS keyframes would be shorter, but
// Safari stops SMIL and not CSS while the picture is scrolled out of sight, and SMIL alone can change a path there: with
// both in use the lines come back seconds behind the pictures they belong to.
const moves = new Map();
const bezier = (ease) => /cubic-bezier\(([^)]+)\)/.exec(ease)[1].split(',').map(Number);
function easedAt([x1, y1, x2, y2], x) {
  const on = (a, b, u) => 3 * a * u * (1 - u) ** 2 + 3 * b * u * u * (1 - u) + u ** 3;
  let low = 0, high = 1;
  for (let i = 0; i < 30; i += 1) { const u = (low + high) / 2; if (on(x1, x2, u) < x) low = u; else high = u; }
  return on(y1, y2, low);
}
/** "translate(1px,2px) scale(3)" as numbers for the three kinds SMIL lays over one another, in this order. */
const pose = (value) => {
  const kinds = { translate: [0, 0], rotate: [0], scale: [1, 1] };
  for (const [, name, inside] of String(value).matchAll(/(\w+)\(([^)]+)\)/g)) {
    const v = inside.split(',').map(parseFloat);
    if (name === 'scaleX') kinds.scale = [v[0], 1]; else kinds[name] = name === 'scale' ? [v[0], v[1] ?? v[0]] : v;
  }
  return kinds;
};
function track(open, keys, digits) {
  const all = [];
  keys.forEach(([t, v, ease], i) => {
    if (i && t < keys[i - 1][0]) throw new Error(`Times run backwards: ${keys[i - 1][0]} then ${t}`);
    const curve = ease && ease !== LINE ? bezier(ease) : null, next = keys[i + 1];
    if (!curve || !next || curve.every((c) => c >= 0 && c <= 1)) { all.push([t, v, curve]); return; }
    for (let k = 0; k < 12; k += 1) { const e = easedAt(curve, k / 12); all.push([lerp(t, next[0], k / 12), v.map((c, m) => lerp(c, next[1][m], e)), null]); }
  });
  const splines = all.some(([, , curve]) => curve) ? ` calcMode="spline" keySplines="${all.slice(0, -1).map(([, , c]) => (c ?? [0, 0, 1, 1]).join(' ')).join(';')}"` : '';
  return `${open} dur="${LOOP}s" repeatCount="indefinite"${splines} keyTimes="${all.map(([t]) => n(t / LOOP, 5)).join(';')}" values="${all.map(([, v]) => v.map((c) => n(c, digits)).join(' ')).join(';')}"/>`;
}
/** Animates properties of one element: { transform: [[seconds, value, ease to the next], ...] }. Gives its id. */
function move(tracks) {
  const id = `a${moves.size + 1}`; let inside = '';
  for (const [property, keys] of Object.entries(tracks)) {
    const all = [...keys];
    if (all[0][0] > 0) all.unshift([0, all[0][1], LINE]);
    if (all.at(-1)[0] < LOOP) all.push([LOOP, all.at(-1)[1]]);
    if (property === 'visibility') {
      const steps = all.filter(([, v], i) => !i || v !== all[i - 1][1]);
      inside += `<animate attributeName="visibility" calcMode="discrete" dur="${LOOP}s" repeatCount="indefinite" keyTimes="${steps.map(([t]) => n(t / LOOP, 5)).join(';')}" values="${steps.map(([, v]) => v).join(';')}"/>`;
    } else if (property === 'transform') {
      const poses = all.map(([t, value, ease]) => [t, pose(value), ease]);
      // The first kind takes the place of the element's own transform, so it is always written, even when it rests.
      inside += ['translate', 'rotate', 'scale'].map((kind, i) => {
        const line = poses.map(([t, value, ease]) => [t, value[kind], ease]), rests = line.every(([, v]) => v.join() === line[0][1].join());
        const open = `<animateTransform attributeName="transform" type="${kind}"${i ? ' additive="sum"' : ''}`;
        if (!rests) return track(open, line, kind === 'scale' ? 3 : 1);
        return i && line[0][1].every((v) => v === (kind === 'scale' ? 1 : 0)) ? '' : `${open} dur="${LOOP}s" repeatCount="indefinite" values="${line[0][1].join(' ')};${line[0][1].join(' ')}"/>`;
      }).join('');
    } else {
      inside += track(`<animate attributeName="${property}"`, all.map(([t, value, ease]) => [t, [parseFloat(value)], ease]), property === 'opacity' ? 3 : 1);
    }
  }
  moves.set(id, inside);
  return `id="${id}"`;
}
/** Puts each element's animations inside it. */
const withMoves = (markup) => markup.replace(/<(\w+)([^<>]*?) ?id="(a\d+)"([^<>]*?)(\/?)>/g, (_, tag, before, id, after, closed) => `<${tag}${before}${after}>${moves.get(id)}${closed ? `</${tag}>` : ''}`);
/** Shown only within these spans of time. Off means not drawn at all, so it costs nothing. */
const during = (...spans) => {
  const keys = [[0, spans[0][0] <= 0 ? 'visible' : 'hidden']];
  for (const [a, b] of spans) { if (a > 0) keys.push([a, 'hidden'], [a + 0.002, 'visible']); if (b < LOOP) keys.push([b, 'visible'], [b + 0.002, 'hidden']); }
  return keys;
};
/** A function of time as keys, `rate` to the second. */
const sampled = (a, b, value, rate = 30) => Array.from({ length: Math.ceil((b - a) * rate) + 1 }, (_, i) => { const t = Math.min(b, a + i / rate); return [t, value(t), LINE]; });
function smil(attribute, a, b, value, rate = 30) {
  const keys = sampled(a, b, value, rate).map(([t, v]) => [t, v]);
  if (keys[0][0] > 0) keys.unshift([0, keys[0][1]]);
  if (keys.at(-1)[0] < LOOP) keys.push([LOOP, keys.at(-1)[1]]);
  return `<animate attributeName="${attribute}" dur="${LOOP}s" repeatCount="indefinite" keyTimes="${keys.map(([t]) => n(t / LOOP, 5)).join(';')}" values="${keys.map(([, v]) => v).join(';')}"/>`;
}
const at = (x, y, scale = 1, turn = 0) => `translate(${n(x)}px,${n(y)}px) rotate(${n(turn)}deg) scale(${n(scale, 3)})`;

// ---- Pieces
const drawing = (name) => icons[name].replace(/^<svg[^>]*>/, '').replace('</svg>', '').replaceAll('></path>', '/>').replaceAll('></circle>', '/>');
const STROKE = 'fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"';
/** An icon exactly as the app draws it, `size` wide, standing on its own middle. */
const icon = (name, size, color) => `<g transform="scale(${n(size / 16, 4)}) translate(-8 -8)" color="${color}" ${STROKE}>${drawing(name)}</g>`;
const picture = (name, id, x, y, w, h) => `<image id="${id}" x="${x}" y="${y}" width="${w}" height="${n(h)}" preserveAspectRatio="none" href="data:image/webp;base64,${readFileSync(join(work, `${name}.webp`)).toString('base64')}"/>`;
const tile = (size, fill = '#1c1c1e', rim = 0.1) => { const r = (size * 13) / 54; return `<rect x="${-size / 2}" y="${-size / 2}" width="${size}" height="${size}" rx="${n(r)}" fill="${fill}"/><rect x="${-size / 2 + 0.75}" y="${-size / 2 + 0.75}" width="${size - 1.5}" height="${size - 1.5}" rx="${n(r - 0.75)}" fill="none" stroke="#fff" stroke-opacity="${rim}" stroke-width="1.5"/>`; };
/** A soft shadow without a filter: a few faint rounded boxes inside one another. */
const shadow = (x, y, w, h, r, reach, strength) => Array.from({ length: 7 }, (_, i) => { const d = reach * (1 - i / 3.5); return `<rect x="${n(x - d)}" y="${n(y - d + reach * 0.75)}" width="${n(w + 2 * d)}" height="${n(h + 2 * d)}" rx="${n(Math.max(4, r + d))}" fill-opacity="${strength}"/>`; }).join('');
const FONT = `font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"`;
const WIDTHS = { i: 0.25, l: 0.25, j: 0.26, t: 0.35, f: 0.34, r: 0.38, ' ': 0.27, m: 0.87, w: 0.77, M: 0.86, W: 0.96, I: 0.27, '.': 0.27, '-': 0.4 };
const wide = (text, size) => [...text].reduce((sum, c) => sum + (WIDTHS[c] ?? (/[A-Z]/.test(c) ? 0.69 : 0.56)) * size, 0);
const text = (words, x, y, size, weight, fill, anchor = 'start', tight = 1) => `<text x="${n(x)}" y="${n(y)}" ${FONT} font-size="${n(size)}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" textLength="${n(wide(words, size) * tight)}">${words}</text>`;

const defs = [], film = [], still = [], fixed = [];

// ==== The first picture, which is also the last: name, line, the eight icons
const [, nameBox, nameShapes] = /viewBox="([^"]+)"[^>]*>(.*)<\/svg>/s.exec(drawnName);
const NAME = { w: 900, y: 150 }; NAME.h = (NAME.w * nameBox.split(' ')[3]) / nameBox.split(' ')[2];
const TITLE = { out: BRUSH.end, back: 16.47 };
const shown = during([0, TITLE.out], [TITLE.back, LOOP]);
// The drawing stands in the file once; the moving picture and the still one for people without motion both show it.
defs.push(`<g id="name">${nameShapes}</g><clipPath id="nameline"><rect x="0" y="${NAME.y - 6}" width="${W}" height="${n(NAME.h + 12)}"/></clipPath><clipPath id="tagline"><rect x="0" y="286" width="${W}" height="60"/></clipPath>`);
still.push(`<g ${move({ visibility: shown })}>
<g clip-path="url(#nameline)"><g ${move({ transform: [[0, at(0, 0)], [TITLE.out, at(0, 0)], [TITLE.back, at(0, 130)], [TITLE.back + 0.02, at(0, 130), 'cubic-bezier(.2,1.25,.4,1)'], [16.9, at(0, 0)]] })}><svg x="${MID - NAME.w / 2}" y="${NAME.y}" width="${NAME.w}" height="${n(NAME.h)}" viewBox="${nameBox}" color="${LOOK.ink}"><use href="#name"/></svg></g></g>
<g clip-path="url(#tagline)"><g ${move({ transform: [[0, at(0, 0)], [TITLE.out, at(0, 0)], [TITLE.back, at(0, 60)], [TITLE.back + 0.18, at(0, 60), OUT], [16.98, at(0, 0)]] })}>${text(brand.tagline, MID, 322, 33, 400, LOOK.quiet, 'middle', 0.93)}</g></g></g>`);

fixed.push(still[0].replaceAll(/ id="a\d+"/g, ''));

// The eight tiles. As products they lie in a grid; each turns over once on its way to its place in the row.
const SHRINK = ROW.size / CELL.size, BAG = STORY.length - 1;
defs.push(`<clipPath id="tileclip"><rect x="${-CELL.size / 2}" y="${-CELL.size / 2}" width="${CELL.size}" height="${CELL.size}" rx="${n((CELL.size * 13) / 54)}"/></clipPath>`);
STORY.forEach(({ icon: name }, i) => {
  const [cx, cy] = cell(i), x = rowX(i), leave = 16.25 + [0, 1, 2, 3, 0.5, 1.5, 2.5, 3.5][i] * 0.045, land = leave + 0.5;
  const path = (t) => { const k = easeBoth(span(t, leave, land)); return at(lerp(cx, x, k), lerp(cy, ROW.y, k) - Math.sin(k * Math.PI) * (i < 4 ? -30 : 16), lerp(1, SHRINK, overshoot(k, 0.9))); };
  const birth = 14.83 + [0, 1, 2, 3, 0.5, 1.5, 2.5, 0][i] * 0.06, down = birth + 0.42;
  const fly = (t) => { const k = overshoot(easeOut(span(t, birth, down)), 0.8); return at(lerp(MID, cx, k), lerp(300, cy, k) - Math.sin(Math.min(1, k) * Math.PI) * 70, lerp(0.2, 1, k), (1 - k) * (i % 4 - 1.5) * 16); };
  const flip = leave + 0.24, rest = `translate(${n(x)}px,${ROW.y}px) scale(${n(SHRINK, 3)})`;
  const isBag = i === BAG, bagHome = 15.13;
  const under = shadow(-CELL.size / 2, -CELL.size / 2, CELL.size, CELL.size, 52, 20, 0.026);
  const face = `${tile(CELL.size)}${icon(name, 122, '#e5e5ea')}`;
  const pressed = i ? '' : `<g ${move({ opacity: [[0, 0], [0.7, 0, OUT], [0.86, 1], [2.2, 1], [2.3, 0]] })} opacity="0">${tile(CELL.size, '#fff', 0.35)}<g ${move({ visibility: during([0, BRUSH.start + 0.1]) })}>${icon(name, 122, '#0b0b0c')}</g></g>`;
  const front = isBag ? '' : (() => {
    const product = PRODUCTS[i], before = ['headphones', 'sneaker'].includes(product) ? '' : product, side = CELL.size, h = side / 2, wipe = 15.26 + ((i % 4) + (i > 3 ? 0.5 : 0)) * 0.06;
    const white = `<rect x="${-h}" y="${-h}" width="${side}" height="${side}" fill="#fff"/>${picture(`${product}-white`, `w${i}`, -h, -h, side, side)}`;
    if (!before) return `<g clip-path="url(#tileclip)">${white}</g>`;
    defs.push(`<clipPath id="wipe${i}"><path d="M0 0">${smil('d', wipe, wipe + 0.34, (t) => { const k = easeBoth(span(t, wipe, wipe + 0.34)), e = lerp(-h - 60, h + 60, k); return line([[-h - 90, -h], [e + 50, -h], [e - 50, h], [-h - 90, h]], 'Z'); })}</path></clipPath>`);
    return `<g clip-path="url(#tileclip)">${picture(before, `b${i}`, -h, -h, side, side)}<g clip-path="url(#wipe${i})">${white}</g></g>`;
  })();
  const turn = (a, b) => [[0, `scaleX(${a})`], [flip - 0.13, `scaleX(${a})`, IN], [flip, 'scaleX(.02)', OUT], [flip + 0.17, `scaleX(${b})`]];
  fixed.push(`<g transform="translate(${n(x)} ${ROW.y}) scale(${n(SHRINK, 3)})">${under}${face}</g>`);
  still.push(`<g ${move({ transform: [[0, rest], [0.7, rest, OUT], ...(i ? [] : [[0.86, `translate(${n(x)}px,${ROW.y}px) scale(${n(SHRINK * 0.9, 3)})`, BACK], [1.1, `translate(${n(x)}px,${ROW.y}px) scale(${n(SHRINK * 1.04, 3)})`]]), [BRUSH.end, rest], [BRUSH.end + 0.01, isBag ? at(cx, cy) : fly(birth)],
    ...(isBag ? [] : sampled(birth, down, fly)), ...sampled(leave, land, path), [LOOP, rest]], visibility: during([0, BRUSH.end], [isBag ? bagHome : birth, LOOP]) })} transform="translate(${n(x)} ${ROW.y}) scale(${n(SHRINK, 3)})">${isBag ? under : ''}`
    + (isBag ? `${face}<g ${move({ opacity: [[0, 0], [bagHome + 0.05, 0, OUT], [bagHome + 0.3, 1], [leave, 1, IN], [leave + 0.12, 0]], visibility: during([bagHome, 16.62]) })} class="film">${text(SHOP.words, 0, 88, 25, 600, '#f5f5f7', 'middle')}</g>`
      : `<g ${move({ transform: [[0, 'scaleX(1)'], [BRUSH.end, 'scaleX(1)'], [BRUSH.end + 0.01, 'scaleX(.02)'], [flip, 'scaleX(.02)', OUT], [flip + 0.17, 'scaleX(1)']], visibility: during([0, BRUSH.end], [flip, LOOP]) })}>${under}${face}${pressed}</g><g class="film" ${move({ transform: turn(1, 0.02), visibility: during([birth, flip]) })}>${under}${front}</g>`)
    + '</g>');
});

// ==== 1 Brush: one broad stroke, and the stroke is a window onto the lake
const stroke = alongCubics([84, 552], [[[420, 512], [820, 588], [1190, 536]], [[1340, 510], [1340, 338], [1190, 326]], [[800, 304], [420, 362], [90, 318]], [[-60, 300], [-60, 130], [90, 112]], [[420, 86], [800, 138], [1186, 92]]], 30);
const PAINT = [1.42, 3.02];
const strokeEven = resample(stroke, 241, false), strokeLength = stroke.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - stroke[i][0], p[1] - stroke[i][1]), 0);
const pace = (t) => { const k = span(t, ...PAINT); return lerp(k, k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) ** 2, 0.75) + 0.012 * Math.sin(k * Math.PI * 6); };
const tip = (t) => { const p = Math.min(1, Math.max(0, pace(t))) * 240, i = Math.min(239, Math.floor(p)); return [lerp(strokeEven[i][0], strokeEven[i + 1][0], p - i), lerp(strokeEven[i][1], strokeEven[i + 1][1], p - i)]; };
const hairs = [-104, -78, -50, -24, 4, 32, 58, 84, 106].map((off, i) => {
  const points = strokeEven.filter((_, k) => k % 3 === 0).map((p, k, all) => { const a = all[Math.max(0, k - 1)], b = all[Math.min(all.length - 1, k + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [p[0] - ((b[1] - a[1]) / l) * off, p[1] + ((b[0] - a[0]) / l) * off]; });
  const lag = [70, 26, 44, 8, 20, 0, 36, 14, 58][i], length = 9000;
  return `<path d="${line(points)}" pathLength="${n(strokeLength)}" stroke-dasharray="${n(strokeLength)} ${length}" ${move({ 'stroke-dashoffset': sampled(PAINT[0], PAINT[1] + 0.12, (t) => `${n(strokeLength * (1 - Math.max(0, pace(t) - (lag * (1 - span(t, PAINT[1] - 0.1, PAINT[1] + 0.12))) / strokeLength)) + 0.5)}px`), 'stroke-width': [[PAINT[1] - 0.3, `${[30, 40, 36, 42, 38, 42, 36, 40, 28][i]}px`, BOTH], [BRUSH.end - 0.05, '190px']] })}/>`;
}).join('');
defs.push(`<mask id="stroke" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><g fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">${hairs}</g></mask>`);
const lakeH = (PHOTO.w * 1099) / 1648;
// The lake first fills the stage, then stands back to its place behind the frame.
const back = [3.62, 4.4], full = [0, -112, 1.28];
const lakeAt = (which) => move({ transform: [[0, `translate(${full[0]}px,${full[1]}px) scale(${full[2]})`], [back[0], `translate(${full[0]}px,${full[1]}px) scale(${full[2]})`, BOTH], [back[1], `translate(${PHOTO.x}px,${PHOTO.y}px) scale(1)`]] , ...which });
film.push(`<g ${move({ visibility: during([PAINT[0], BRUSH.end]) })} mask="url(#stroke)"><g transform="translate(${full[0]} ${full[1]}) scale(${full[2]})">${picture('lake', 'lake', 0, 0, PHOTO.w, lakeH)}</g></g>`);

// ==== 2 Crop: the icon's two corners spring to the picture's corners; what lies outside falls away
const FALL = [4.5, 4.86];
const cropBox = (t) => { const k = overshoot(easeBoth(span(t, back[0], back[1])), 0.4); return [lerp(MID - 26, FRAME.x, k), lerp(H / 2 - 26, FRAME.y, k), lerp(52, FRAME.w, k), lerp(52, FRAME.h, k)]; };
/** The box the two crop marks enclose. */
const enclosed = (t) => { const [a, b] = [mark(0)(t), mark(1)(t)]; return [a[0][0], b[0][1], b[1][0] - a[0][0], a[1][1] - b[0][1]]; };
const rect = ([x, y, w, h]) => line([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], 'Z');
defs.push(`<clipPath id="outer"><path d="M0 0">${smil('d', FALL[0] - 0.034, FALL[1], (t) => { const k = easeIn(span(t, ...FALL)); return t < FALL[0] ? rect([0, 0, W, H]) : rect([FRAME.x, lerp(PHOTO.y, FRAME.y, k), lerp(PHOTO.w, FRAME.w, k), lerp(H - PHOTO.y, FRAME.h, k)]); })}</path></clipPath>
<clipPath id="frame"><rect x="${FRAME.x}" y="${FRAME.y}" width="${FRAME.w}" height="${FRAME.h}" rx="${FRAME.r}"/></clipPath>`);
film.push(`<g ${move({ visibility: during([FALL[0], 14.17]), opacity: [[FALL[1] - 0.1, 0], [FALL[1] + 0.15, 1]] })}>${shadow(FRAME.x, FRAME.y, FRAME.w, FRAME.h, FRAME.r, 26, 0.03)}</g>
<g clip-path="url(#outer)" ${move({ visibility: during([BRUSH.end - 0.03, FALL[1]]) })}><g ${lakeAt({})}><use href="#lake"/><rect width="${PHOTO.w}" height="${n(lakeH)}" fill="#0b0b0c" ${move({ opacity: [[back[0] - 0.1, 0, OUT], [back[0] + 0.3, 0.6]] })}/></g></g>
<g clip-path="url(#inner)" ${move({ visibility: during([back[0] - 0.05, FALL[1]]) })}><g ${lakeAt({})}><use href="#lake"/></g></g>`);

// ==== 3 Adjustments: day turns to dusk with the sliders
const TURN = [5.5, 6.32];
const slide = (t) => easeBoth(span(t, ...TURN));
const ridge = [...shapes.ridge, [1440, 760], [700, 760]].map(onLake);
defs.push(`<clipPath id="ridge"><path d="${line(ridge, 'Z')}"/></clipPath>`);
film.push(`<g clip-path="url(#frame)" ${move({ visibility: during([FALL[1] - 0.002, 10.52]) })}><g transform="translate(${PHOTO.x} ${PHOTO.y})"><g ${move({ visibility: during([FALL[1] - 0.002, TURN[1] + 0.02]) })}><use href="#lake"/></g><g ${move({ visibility: during([TURN[0], 10.52]), opacity: sampled(TURN[0], TURN[1], (t) => n(slide(t), 3), 15) })}>${picture('dusk', 'dusk', 0, 0, PHOTO.w, lakeH)}</g></g>
<g ${move({ opacity: [[5.0, 0, OUT], [5.35, 1], [6.42, 1], [6.7, 0]], visibility: during([5, 6.7]) })}><rect x="400" y="404" width="480" height="142" rx="24" fill="#121212" fill-opacity=".5"/></g>`);

// The headline, letter by letter. It lands before the peak, hops, and comes down behind it.
const letters = Object.entries(shapes.letters).map(([key, outlines], i) => {
  const points = outlines.map((o) => o.map(onLake)), xs = points[0].map((p) => p[0]), ys = points[0].map((p) => p[1]);
  return { key, i, points, cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2 };
});
const T_LAND = 7.36, T_GLYPH = letters[1];
const HOP = 8.32, UP = 74, SWAP = HOP + 6.5 * 0.035 + 0.35;
film.push(letters.map(({ i, points, cx, cy }) => {
  const far = Math.abs(i - 1), from = T_LAND - 0.04 + far * 0.045, hop = HOP + i * 0.035;
  const shape = points.map((p) => line(p.map(([x, y]) => [x - cx, y - cy]), 'Z')).join('');
  return `<g ${move({ transform: [...(i === 1 ? [] : [[from, at(cx - Math.sign(i - 1) * 44, cy + 16, 0.15), 'cubic-bezier(.25,1.35,.45,1)'], [from + 0.42, at(cx, cy)]]), [hop, at(cx, cy), 'cubic-bezier(.2,.8,.35,1)'], [hop + 0.27, at(cx, cy - UP), LINE], [hop + 0.4, at(cx, cy - UP), 'cubic-bezier(.55,0,.8,.6)'], [hop + 0.62, at(cx, cy + 5), OUT], [hop + 0.78, at(cx, cy)]], visibility: during([i === 1 ? T_LAND : from, 10.52]) })}><path d="${shape}" fill="#fff" fill-rule="evenodd"/></g>`;
}).join(''));
film.push(`<g ${move({ visibility: during([SWAP, 10.52]) })} clip-path="url(#ridge)"><g transform="translate(${PHOTO.x} ${PHOTO.y})"><use href="#dusk"/></g></g></g>`);

// ==== The one line that runs through links 2 to 4: brush, crop marks, slider rails, T
const unit = (s, turn = 0) => ([x, y]) => { const a = (turn * Math.PI) / 180, u = (x - 8) * s, v = (y - 8) * s; return [MID + u * Math.cos(a) - v * Math.sin(a), H / 2 + u * Math.sin(a) + v * Math.cos(a)]; };
const BIG = 13.5, NIB = [2.6, 12.2];
const MORPH = [3.16, 3.56], RAILS = [4.84, 5.3], railX = [450, 830], railY = [440, 510];
const handle = [[13.5, 2.5], [10.9, 5.1], [8.25, 7.75]];
const end = tip(PAINT[1] + 0.05);
const brushPose = (t) => ({ k: easeBoth(span(t, MORPH[0], MORPH[1])), fly: easeBoth(span(t, PAINT[1] + 0.06, MORPH[1])) });
const brushAt = (t) => { const { fly } = brushPose(t), s = lerp(11, BIG, fly), turn = lerp(0, -360, fly), a = (turn * Math.PI) / 180;
  const home = [end[0] + (8 - NIB[0]) * 11, end[1] + (8 - NIB[1]) * 11], c = [lerp(home[0], MID, fly), lerp(home[1], H / 2, fly) - Math.sin(fly * Math.PI) * -60];
  return ([x, y]) => { const u = (x - 8) * s, v = (y - 8) * s; return [c[0] + u * Math.cos(a) - v * Math.sin(a), c[1] + u * Math.sin(a) + v * Math.cos(a)]; }; };
const MARKS = [[[4.25, 1.75], [4.25, 11.75], [14.25, 11.75]], [[1.75, 4.25], [11.75, 4.25], [11.75, 14.25]]];
const mark = (which) => (t) => {
  if (t < MORPH[1]) return mix(handle, MARKS[which], brushPose(t).k).map(brushAt(t));
  const small = MARKS[which].map(unit(BIG));
  if (t < RAILS[0]) {
    const [x, y, w, h] = cropBox(t), over = 26 * (1 - easeOut(span(t, back[1], back[1] + 0.3))), k = overshoot(easeBoth(span(t, back[0], back[1])), 0.4);
    const large = which ? [[x - over, y], [x + w, y], [x + w, y + h + over]] : [[x, y - over], [x, y + h], [x + w + over, y + h]];
    return mix(small, large, Math.min(1, Math.max(0, k * 1.6)));
  }
  const k = overshoot(easeBoth(span(t, ...RAILS)), 0.35), { x, y, w, h } = FRAME;
  return which ? mix([[x, y], [x + w, y], [x + w, y + h]], [[railX[0], railY[0]], [railX[1], railY[0]], [railX[1], railY[0]]], k)
    : mix([[x, y], [x, y + h], [x + w, y + h]], [[railX[0], railY[1]], [railX[0], railY[1]], [railX[1], railY[1]]], k);
};
defs.push(`<clipPath id="inner"><path d="M0 0">${smil('d', back[0] - 0.05, back[1], (t) => rect(enclosed(t)))}</path></clipPath>`);
const lineWidth = (t) => (t < back[0] ? lerp(16.5, 1.5 * BIG, brushPose(t).fly) : t < RAILS[0] ? lerp(1.5 * BIG, 7, easeOut(span(t, back[0], back[1]))) : lerp(7, 12, span(t, ...RAILS)));
const LINES = [PAINT[1] + 0.06, 6.52];
const strokes = (plus) => [0, 1].map((w) => `<path d="M0 0" stroke-width="12">${smil('d', LINES[0], RAILS[1], (t) => line(mark(w)(t)))}${smil('stroke-width', LINES[0], RAILS[1], (t) => n(lineWidth(t) + plus), 15)}</path>`).join('');
const blobOutline = fromTop(resample(alongCubics([5.75, 7.5], [[[3.75, 7.5], [2.65, 8.85], [2.65, 10.55]], [[2.65, 11.75], [2.15, 12.55], [1.25, 13.25]], [[4.65, 14.6], [8.75, 13.6], [8.75, 10.45]], [[8.75, 8.8], [7.4, 7.5], [5.75, 7.5]]], 10).slice(0, -1), 32));
const squareOutline = boxPoints(6.25, 6.25, 3.5, 3.5, 0.75, 32);
const blob = (t) => (t < MORPH[1] ? mix(blobOutline, squareOutline, brushPose(t).k).map(brushAt(t)) : (() => { const [x, y, w, h] = enclosed(t), k = easeOut(span(t, back[0], back[0] + 0.3)); return mix(squareOutline.map(unit(BIG)), boxPoints(x, y, w, h, 2, 32), k); })());
const liftOff = (t) => { const k = span(t, BRUSH.start, PAINT[0]), e = easeBoth(k), [x, y] = t < PAINT[0] ? strokeEven[0] : tip(t);
  const ahead = tip(Math.min(PAINT[1], t + 0.05)), behind = tip(Math.max(PAINT[0], t - 0.05)), lean = t < PAINT[0] ? 0 : Math.max(-26, Math.min(26, (ahead[0] - behind[0]) * -0.13)) * (1 - span(t, PAINT[1] - 0.12, PAINT[1]));
  const sx = rowX(0) + (NIB[0] - 8) * 2.94, sy = ROW.y + (NIB[1] - 8) * 2.94;
  return `translate(${n(lerp(sx, x, e))}px,${n(lerp(sy, y, e) - Math.sin(k * Math.PI) * 120)}px) rotate(${n(lean + Math.sin(k * Math.PI) * 24)}deg) scale(${n(lerp(2.94, 11, overshoot(e, 1.2)), 3)})`; };
const brushDrawing = (plus) => `<path d="${line(handle)}" fill="none" stroke-width="${1.5 + plus}"/><path d="${curve(blobOutline)}" fill="FILL" ${plus ? `stroke-width="${plus}"` : 'stroke="none"'}/>`;
const line2 = [];
line2.push(`<g ${move({ transform: sampled(BRUSH.start, PAINT[1] + 0.06, liftOff), visibility: during([BRUSH.start, LINES[0]]) })}><g transform="translate(${-NIB[0]} ${-NIB[1]})" stroke-linecap="round" stroke-linejoin="round"><g opacity=".3" stroke="#0b0b0c">${brushDrawing(0.8).replace('FILL', '#0b0b0c')}</g><g stroke="#fff">${brushDrawing(0).replace('FILL', '#fff')}</g></g></g>`);
line2.push(`<g ${move({ visibility: during(LINES) })} fill="none" stroke-linecap="round" stroke-linejoin="round"><g stroke="#0b0b0c" opacity=".28">${strokes(8)}</g><g stroke="#fff">${strokes(0)}</g></g>
<path d="M0 0" fill="#fff" ${move({ visibility: during([LINES[0], back[1]]), opacity: [[back[0] + 0.02, 1, OUT], [back[0] + 0.5, 0]] })}>${smil('d', LINES[0], back[0] + 0.5, (t) => curve(blob(t)))}</path>`);
// The knobs stand where the app's own Adjustment icon has them, then move.
const knob = (from, first, last, y, start) => `<g ${move({ transform: [[start, at(from, y, 0), BACK], [start + 0.28, at(first, y)], ...sampled(TURN[0], TURN[1], (t) => at(lerp(first, last, overshoot(easeBoth(span(t, ...TURN)), 0.5)), y)), [6.4, at(last, y), IN], [6.56, at(last, y, 0)]], visibility: during([start, 6.57]) })}><circle r="25" fill="#0b0b0c" fill-opacity=".28"/><circle r="21" fill="#fff"/></g>`;
line2.push(knob(railX[1], 740, 560, railY[0], 5.12), knob(railX[0], 540, 730, railY[1], 5.18));
// Two rails are a T: the upper one is its bar, the lower one stands up and becomes its stem.
const slot = { bar: [onLake([231, 218.85]), onLake([357.5, 218.85])], stem: [onLake([294.5, 361.4]), onLake([294.5, 204.5])], bw: 30.3 * K, sw: 37 * K };
const huge = (p) => [MID + (p[0] - T_GLYPH.cx) * 2.7, 232 + (p[1] - T_GLYPH.cy) * 2.7];
const GROW = [6.5, 6.9], FLY = [6.98, T_LAND];
const bar = (which) => (t) => {
  const g = overshoot(easeBoth(span(t, ...GROW)), 0.6), f = easeBoth(span(t, ...FLY)), part = which ? slot.stem : slot.bar;
  const y = which ? railY[1] : railY[0], a = [[railX[0] - 6, y], [railX[1] + 6, y]], b = part.map(huge);
  const pose = ([p, q]) => ({ c: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], l: Math.hypot(q[0] - p[0], q[1] - p[1]) });
  const A = pose(a), B = pose(b), C = pose(part), half = lerp(lerp(A.l, B.l, g), C.l, f) / 2, turn = (which ? -90 * g * Math.PI : 0) / 180;
  const c = [0, 1].map((i) => lerp(lerp(A.c[i], B.c[i], g), C.c[i], f)); c[1] -= Math.sin(f * Math.PI) * 26;
  return { points: [[c[0] - half * Math.cos(turn), c[1] - half * Math.sin(turn)], [c[0] + half * Math.cos(turn), c[1] + half * Math.sin(turn)]], width: lerp(lerp(12, (which ? slot.sw : slot.bw) * 2.7, g), which ? slot.sw : slot.bw, f) };
};
line2.push(`<g ${move({ visibility: during([LINES[1], T_LAND + 0.02]) })} fill="none" stroke="#fff">${[0, 1].map((w) => `<path d="M0 0">${smil('d', GROW[0], FLY[1], (t) => line(bar(w)(t).points))}${smil('stroke-width', GROW[0], FLY[1], (t) => n(bar(w)(t).width))}</path>`).join('')}</g>`);

// ==== 5 Lasso: a thread opens a window onto the next photo, runs out to the frame and snaps back round the shoe
const COUNT = 72, CHIP = { x: 212, y: 532, h: 48 };
const thread = alongCubics([8.5, 2.25], [[[4.5, 1.75], [1.75, 5], [2.5, 8]], [[3.25, 11], [5.5, 10], [6.5, 11.5]], [[7.5, 13.25], [10.25, 14.5], [12.25, 12.5]], [[14.25, 10.5], [14, 6.75], [12.5, 4.75]]], 16);
const lassoIcon = resample(thread, COUNT, false).map(([x, y]) => [MID + (x - 8) * 19, H / 2 - 10 + (y - 8) * 19]);
const dot = resample(Array.from({ length: 40 }, (_, i) => { const a = -Math.PI / 2 - (i / 39) * Math.PI * 1.9; return [CHIP.x + 34 + 7 * Math.cos(a), CHIP.y + 26 + 7 * Math.sin(a)]; }), COUNT, false);
const wideFrame = boxPoints(FRAME.x - 46, FRAME.y - 46, FRAME.w + 92, FRAME.h + 92, 40, COUNT);
const outline = fromTop(resample(shapes.shoe.map(onShoe), COUNT));
const L = [9.5, 9.98, 10.12, 10.5, 10.96];
const loop = (t) => {
  if (t < L[1]) { const k = easeBoth(span(t, L[0], L[1])); return mix(dot, lassoIcon, overshoot(k, 0.7)).map(([x, y]) => [x, y - Math.sin(k * Math.PI) * 70]); }
  if (t < L[3]) return mix(lassoIcon, wideFrame, easeIn(span(t, L[2], L[3])));
  return mix(wideFrame, outline, overshoot(easeOut(span(t, L[3], L[4])), 0.7));
};
const ANTS = [L[4], 11.62];
defs.push(`<clipPath id="loop"><path d="M0 0">${smil('d', L[0], L[3], (t) => line(loop(t), 'Z'), 25)}</path></clipPath><clipPath id="shoeline"><path d="${line(shapes.shoe.map(onShoe), 'Z')}"/></clipPath>`);
const shoeH = (SHOE.w * 1099) / 1648, lift = [[ANTS[0], at(MID, 320), 'cubic-bezier(.3,1.6,.5,1)'], [ANTS[0] + 0.34, at(MID, 311, 1.045)], [ANTS[1] - 0.1, at(MID, 311, 1.045), BOTH], [ANTS[1] + 0.16, at(MID, 320)]];
film.push(`<g clip-path="url(#frame)" ${move({ visibility: during([L[0], 14.17]) })}><g clip-path="url(#loop)" ${move({ visibility: during([L[0], L[3]]) })}>${picture('shoe', 'shoe', SHOE.x, SHOE.y, SHOE.w, shoeH)}</g><g ${move({ visibility: during([L[3] - 0.002, 13.75]) })}><use href="#shoe"/></g>
<g ${move({ transform: lift, visibility: during([ANTS[0], ANTS[1] + 0.2]) })}><g transform="translate(${-MID} -320)"><g clip-path="url(#shoeline)"><use href="#shoe"/></g><g ${move({ visibility: during(ANTS) })}><path d="${line(shapes.shoe.map(onShoe), 'Z')}" fill="none" stroke="#fff" stroke-width="5" stroke-linejoin="round"/><path d="${line(shapes.shoe.map(onShoe), 'Z')}" fill="none" stroke="#1c1c1e" stroke-width="5" stroke-dasharray="13 13" ${move({ 'stroke-dashoffset': [[0, '0px'], [LOOP, `${-26 * 34}px`]], opacity: [[ANTS[0], 0], [ANTS[0] + 0.16, 1], [ANTS[1] - 0.14, 1], [ANTS[1], 0]] })}/></g></g></g>`);

// ==== 6 Ask: the thread drops, becomes the field, and its upper edge washes over the shoe
const PILL = { x: 460, y: 500, w: 360, h: 72 };
const DROP = [ANTS[1], 12.02], WASH = [13.06, 13.72], TYPE = [12.2, 12.86];
const pill = boxPoints(PILL.x, PILL.y, PILL.w, PILL.h, 36, COUNT);
const wash = (t) => {
  const k = span(t, ...WASH), wideK = easeOut(span(k, 0, 0.42)), rise = easeBoth(span(k, 0.08, 1));
  return pill.map(([x, y]) => { const u = (x - MID) / (PILL.w / 2), v = (y - PILL.y) / PILL.h, X = MID + u * lerp(PILL.w / 2, 600, wideK);
    const top = lerp(PILL.y, -40, rise) + Math.sin(X / 95 + t * 9) * 24 * Math.sin(Math.PI * Math.min(1, k * 1.15)), bottom = lerp(PILL.y + PILL.h, 660, wideK); return [X, lerp(top, bottom, v)]; });
};
const press = (t) => Math.sin(span(t, 12.9, 13.06) * Math.PI) * 7;
const field = (t) => (t < DROP[1] + 0.3 ? mix(outline.map(([x, y]) => [MID + (x - MID) * 1.045, 311 + (y - 320) * 1.045]), pill, overshoot(easeBoth(span(t, ...DROP)), 0.8))
  : t < WASH[0] ? pill.map(([x, y]) => [x + ((MID - x) / 180) * press(t), y + ((536 - y) / 36) * press(t) * 0.5]) : wash(t));
const fieldKeys = (value) => [...sampled(...DROP, value, 25), ...sampled(12.88, WASH[1], value, 25)];
const morph = (keys) => `<animate attributeName="d" dur="${LOOP}s" repeatCount="indefinite" keyTimes="0;${keys.map(([t]) => n(t / LOOP, 5)).join(';')};1" values="${[keys[0], ...keys, keys.at(-1)].map(([, v]) => v).join(';')}"/>`;
const fieldShape = morph(fieldKeys((t) => line(field(t), 'Z')));
defs.push(`<clipPath id="wash"><path d="M0 0">${fieldShape}</path></clipPath>`);
let penX = 532; const size = 33, xs = [...SENTENCE].map((c) => { const x = penX; penX += wide(c, size) + 0.6; return x; });
const typed = xs.map((_, i) => lerp(TYPE[0], TYPE[1], i / (xs.length - 1)) + (i % 3 === 1 ? 0.018 : 0));
defs.push(`<clipPath id="typed"><rect x="520" y="500" width="340" height="72" ${move({ transform: [[TYPE[0] - 0.01, 'translate(-340px,0)'], ...typed.flatMap((t, i) => [[t, `translate(${n((i ? xs[i] : 528) - 860)}px,0)`], [t + 0.002, `translate(${n((xs[i + 1] ?? penX + 6) - 860)}px,0)`]])] })}/></clipPath>`);
const caret = [[TYPE[0] - 0.01, 'translate(0,0)'], ...typed.flatMap((t, i) => [[t, `translate(${n((i ? xs[i] : 530) - 530)}px,0)`], [t + 0.002, `translate(${n((xs[i + 1] ?? penX) - 530)}px,0)`]])];
film.push(`<path d="M0 0" fill="#1c1c1e" ${move({ visibility: during([DROP[0] + 0.1, WASH[0] + 0.2]), opacity: [[DROP[0] + 0.12, 0, IN], [DROP[1], 0.96], [WASH[0], 0.96], [WASH[0] + 0.07, 0]] })}>${fieldShape}</path>
<g clip-path="url(#wash)" ${move({ visibility: during([WASH[0], WASH[1]]), opacity: [[WASH[0], 0, OUT], [WASH[0] + 0.07, 1]] })}>${picture('blue', 'blue', SHOE.x, SHOE.y, SHOE.w, shoeH)}</g><g ${move({ visibility: during([WASH[1] - 0.002, 14.17]) })}><use href="#blue"/></g>
<path d="M0 0" fill="none" stroke="#fff" stroke-width="5" stroke-linejoin="round" ${move({ visibility: during([DROP[0], WASH[1]]) })}>${fieldShape}</path>
<g ${move({ visibility: during([DROP[1] - 0.12, WASH[0] + 0.26]), transform: [[WASH[0], 'translate(0,0)', OUT], [WASH[0] + 0.26, 'translate(0,-26px)']], opacity: [[WASH[0] + 0.02, 1], [WASH[0] + 0.24, 0]] })}><g ${move({ transform: [[DROP[1] - 0.12, at(504, 536, 0, -120), BACK], [DROP[1] + 0.2, at(504, 536)], [12.88, at(504, 536), OUT], [13.1, at(504, 536, 1.35, 90)]] })}>${icon('start/Sparkles', 36, CORAL)}</g>
<g clip-path="url(#typed)"><text x="${xs.map((x) => n(x)).join(' ')}" y="547.5" ${FONT} font-size="${size}" font-weight="500" fill="#f5f5f7">${SENTENCE}</text></g><rect x="530" y="517" width="3.5" height="38" rx="1.7" fill="${CORAL}"${move({ transform: caret, visibility: during([DROP[1] + 0.06, 12.96]) })}/></g></g>`);
// The loop as a drawn thread lies over everything, from the label to the shoe. It has the icon's open end until it meets the frame.
film.push(...line2, `<g ${move({ visibility: during([L[0], ANTS[0]]) })} fill="none" stroke-linecap="round" stroke-linejoin="round" clip-path="url(#stagebox)">${[['#0b0b0c', 8, 0.25], ['#fff', 0, 1]].map(([color, plus, opacity]) => `<path d="M0 0" stroke="${color}" opacity="${opacity}">${smil('d', L[0], L[4], (t) => line(loop(t)), 25)}${smil('stroke-width', L[0], L[4], (t) => n((t < L[1] ? lerp(4, 24, easeOut(span(t, L[0], L[1]))) : lerp(24, 5, easeOut(span(t, L[2], L[4])))) + plus), 15)}</path>`).join('')}</g>`);

// ==== 7 Shop Ready: the frame folds into the bag, the bag opens into the shop's pictures
const FOLD = [14.15, 14.57], S = 25, bagPoint = ([x, y]) => [MID + (x - 8) * S, 330 + (y - 9.5) * S];
const bagBody = [[3.25, 5.25], [12.75, 5.25], [13.75, 13.75], [2.25, 13.75]].map(bagPoint);
const frameCorners = [[FRAME.x, FRAME.y], [FRAME.x + FRAME.w, FRAME.y], [FRAME.x + FRAME.w, FRAME.y + FRAME.h], [FRAME.x, FRAME.y + FRAME.h]];
const fold = (t) => { const k = overshoot(easeBoth(span(t, ...FOLD)), 0.7), b = mix(frameCorners, bagBody, k), dip = Math.sin(span(t, FOLD[0], FOLD[1]) * Math.PI) * 8; return b.map(([x, y], i) => [x, y + (i < 2 ? dip : 0)]); };
defs.push(`<clipPath id="bag"><path d="M0 0">${smil('d', ...FOLD, (t) => line(fold(t), 'Z'))}</path></clipPath>`);
const home = cell(BAG), GO = [14.81, 15.17];
film.push(`<g ${move({ visibility: during([14.168, GO[1] + 0.02]), transform: [[14.57, at(MID, 435)], [14.65, `translate(${MID}px,435px) scale(1.07,.9)`, OUT], [14.79, `translate(${MID}px,435px) scale(.95,1.08)`, BOTH], [14.87, at(MID, 435), BOTH], [GO[1], at(home[0], home[1] + 44, 122 / 16 / S)]] })}><g transform="translate(${-MID} -435)">
<path d="${line(alongCubics([5.5, 7.75], [[[5.5, 6.75], [5.5, 5.75], [5.5, 4.75]], [[5.5, 3.37], [6.62, 2.25], [8, 2.25]], [[9.38, 2.25], [10.5, 3.37], [10.5, 4.75]], [[10.5, 5.75], [10.5, 6.75], [10.5, 7.75]]], 8).map(bagPoint))}" fill="none" stroke="${LOOK.ink}" stroke-width="${1.5 * S}" stroke-linecap="round" stroke-linejoin="round" ${move({ transform: [[FOLD[1] - 0.16, 'translate(0,150px)', BACK], [FOLD[1] + 0.14, 'translate(0,0)']], visibility: during([FOLD[1] - 0.16, GO[1] + 0.02]) })}/>
<g clip-path="url(#bag)"><g ${move({ transform: [[FOLD[0], at(MID, 320), BOTH], [FOLD[1], at(MID - 2, 336, 0.46)]] })}><g transform="translate(${-MID} -320)"><use href="#blue"/></g></g><rect width="${W}" height="${H}" fill="#1c1c1e" ${move({ opacity: [[GO[0], 0, IN], [GO[1], 1]] })}/></g>
<path d="M0 0" fill="none" stroke="${LOOK.ink}" stroke-linejoin="round">${smil('d', ...FOLD, (t) => line(fold(t), 'Z'))}${smil('stroke-width', ...FOLD, (t) => n(lerp(2, 1.5 * S, easeIn(span(t, ...FOLD)))))}</path>
</g></g>`);

// ==== The label in the picture's corner: the icon at work and its name
const chipWide = (words) => 62 + wide(words, 25) + 18;
const chips = STORY.slice(0, BAG), chipStart = 1.95, chipEnd = 14.05;
defs.push(`<clipPath id="chip"><rect x="${CHIP.x}" y="${CHIP.y}" width="300" height="${CHIP.h}"/></clipPath>`);
film.push(`<g ${move({ visibility: during([chipStart, chipEnd + 0.16]), transform: [[chipStart, at(0, 130), BACK], [chipStart + 0.36, at(0, 0)], [chipEnd - 0.06, at(0, 0), IN], [chipEnd + 0.16, at(0, 26)]], opacity: [[chipEnd - 0.06, 1], [chipEnd + 0.14, 0]] })}><rect x="${CHIP.x}" y="${CHIP.y}" width="100" height="${CHIP.h}" rx="${CHIP.h / 2}" fill="#1c1c1e" fill-opacity=".92"><animate attributeName="width" dur="${LOOP}s" repeatCount="indefinite" ${(() => { const keys = [[0, chipWide(chips[0].words)]]; chips.slice(1).forEach(({ words, start }, i) => { const a = chipWide(chips[i].words), b = chipWide(words); for (let s = 0; s <= 8; s += 1) keys.push([start - 0.08 + s * 0.04, lerp(a, b, overshoot(s / 8, 1.2))]); }); keys.push([LOOP, chipWide(chips.at(-1).words)]); return `keyTimes="${keys.map(([t]) => n(t / LOOP, 5)).join(';')}" values="${keys.map(([, w]) => n(w)).join(';')}"`; })()}/></rect><g clip-path="url(#chip)">${chips.map(({ icon: name, words, start, end: stop }, i) => {
  const a = i ? start - 0.03 : chipStart, b = i === chips.length - 1 ? LOOP : stop - 0.12;
  return `<g ${move({ visibility: during([a, Math.min(b + 0.12, 14.4)]), transform: [[a, at(0, i ? 50 : 0), OUT], [a + 0.26, at(0, 0)], [b, at(0, 0), IN], [b + 0.12, at(0, -50)]] })}><g transform="translate(${CHIP.x + 34} ${CHIP.y + CHIP.h / 2})">${icon(name, 28, '#fff')}</g>${text(words, CHIP.x + 58, CHIP.y + 32.5, 25, 600, '#f5f5f7')}</g>`;
}).join('')}</g></g>`);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${brand.name}: ${brand.tagline}. Its icons turn, one after another, into what they do.">
<style>.film{visibility:hidden}.fixed{display:none}@media (prefers-reduced-motion:reduce){.moving{display:none}.fixed{display:inline}}</style>
<defs><clipPath id="stagebox"><rect width="${W}" height="${H}" rx="28"/></clipPath>
${defs.join('\n')}</defs>
<g clip-path="url(#stagebox)"><rect id="ground" width="${W}" height="${H}" fill="${LOOK.ground}"/>
<g class="fixed">${fixed.join('')}</g>
<g class="moving">${still.join('\n')}
<g class="film">${film.join('\n')}</g></g>
</g></svg>
`;
const whole = withMoves(svg);
writeFileSync(out, whole);
console.log(out, `${Math.round(whole.length / 1024)} kB`);
