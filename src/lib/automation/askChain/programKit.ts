/** What a program in a job in steps finds beside the box's own kit: things cut out before, and what one does with them. */

/** For the page of whoever steers. */
export const PROGRAM_PAGE = `- {"do": "program", "of": picture, "as": "…"} and after the JSON object the program in a \`\`\`js block: for everything that is arranging, measuring, turning, coloring to a value you know (#rrggbb) or lettering. It cannot invent what is not there. "of": the picture it goes on from; leave it out when it makes a new one. The body of an async function; these are there, places in REAL pixels, not in those of the pictures you see (real sizes stand in the list of states; what you take with \`thing\` has its real place already):
  \`await photo('table')\` a picture of the state · \`await thing('jar')\` what lies under a mask, cut out clean, at its place in its picture · \`await readText('prices.csv')\`
  A picture is {width, height, left, top, data}. \`fill(width, height, '#rrggbb')\` an even ground · \`words('Text', {size, color, bold})\` lettering, size in pixels · \`resize(p, {width} or {height})\` · \`cut(p, {left, top, right, bottom})\` · \`tilt(p, degrees)\` clockwise, about its middle · \`straight(await photo('table'), [[x, y], [x, y], [x, y], [x, y]], {width, height})\` for anything flat with four corners (a card, a book, a sheet, a frame, a box front, a screen): takes it out by its corners (top left, top right, bottom right, bottom left, in real pixels, as well as you can tell; it finds the exact edges itself) and gives it back upright, level and clean, as if seen from the front. No mask is needed for that · \`recolor(p, '#rrggbb')\` another color, light and shade stay, for a thing of one color and nothing else (a thing with a label, a band or a print that keeps its color, or with fibers that reach over it: "draw" it in the new color); to lay it over the very picture it was cut from, \`await recolored('table', 'jar', '#rrggbb')\`, which leaves no old color at the edge · \`change(p, (r, g, b, a, x, y) => [r, g, b, a])\` · \`measure(p).color\` its average color. The color or the material of a thing in another photo is not to be had here: "draw" with "see" does that
  \`stand(p, {height or width, centerX, foot})\` as large as you say, its lowest point at y = foot; refuses to enlarge more than 1.3 times · \`arrange([a, b, c], {left, top, right, bottom, columns: 3, same: true})\` for things side by side or in rows: gives them back in that order with their places, as large as the space allows, on one line in each row, with the same distance between them, none touching; \`same: true\` makes all equally tall, \`heights: [24, 9, 30]\` as tall as they really are to each other (reckon that from what they are), \`gap\` in pixels when you want it. Use it instead of reckoning places yourself, and lay \`[...all.map((one) => shadow(one)), ...all]\` · \`shadow(p, {strength: 0.5, toRight: 0.3})\` a soft shadow on the ground for a thing that stands there, to be laid below it
  \`done({width, height, layers: [ … ]})\` once, at the end: the layers from the bottom up, each \`{...picture, name: 'Jar'}\` with its left and top. Each thing, each shadow, each line of text is a layer of its own. When it goes on from "of", the first layer is \`await photo(…)\` unchanged.
  \`console.log(…)\` without \`done\`: you read what it printed. Reckon sizes and places from what the things measure, and leave air: nothing cut off, nothing touching that should not.
  To make a picture wider: a larger frame, over an even ground in the color of the floor the photo at its place; then "draw" with that frame: "the empty sides become the same floor, going on without a seam"; lay the things and the lettering on it afterwards. A program only for looking is not needed: "look" does that.
`;

/** Runs in the box in front of the program, with the kit's own names in scope. */
export const PRELUDE = `const photo = async (name) => ({...await readPicture(name + '.png'), name});
const places__ = JSON.parse(await readText('things.json'));
const thing = async (name) => { if (!places__[name]) throw new Error('There is no thing “' + name + '”. There are: ' + (Object.keys(places__).join(', ') || 'none; cut one out first') + '.'); return {...await readPicture(name + '.cut.png'), left: places__[name].left, top: places__[name].top, name, cut__: places__[name].cut}; };
const recolored = async (of, name, color) => {
  if (!places__[name]) await thing(name);
  const own = {...await readPicture(name + '.own.png'), name}, {left, top} = places__[name], under = await photo(of), fresh = recolor(own, color), out = blank__(own.width, own.height, left, top);
  for (let p = 0; p < own.width * own.height; p += 1) { const a = own.data[p * 4 + 3] / 255, x = p % own.width + left, y = Math.floor(p / own.width) + top; if (!a || x >= under.width || y >= under.height) continue; const at = (y * under.width + x) * 4; for (let c = 0; c < 3; c += 1) out.data[p * 4 + c] = under.data[at + c] + a * (fresh.data[p * 4 + c] - own.data[p * 4 + c]); out.data[p * 4 + 3] = 255; }
  return {...out, name, cut__: places__[name].cut};
};
// Where the straight edge from a to b really runs: along it the strongest step within reach is looked for, and a line is laid through most of them.
const edge__ = (p, a, b, reach) => {
  const long = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / long, dy = (b[1] - a[1]) / long, nx = -dy, ny = dx, all = [];
  const at = (x, y) => { const i = (Math.min(p.height - 1, Math.max(0, Math.round(y))) * p.width + Math.min(p.width - 1, Math.max(0, Math.round(x)))) * 4; return [p.data[i], p.data[i + 1], p.data[i + 2]]; };
  const side = (x, y, s, from) => { const sum = [0, 0, 0]; for (let k = 1; k <= 3; k += 1) for (let m = -2; m <= 2; m += 1) at(x + nx * (from + s * k) + dx * m * 2, y + ny * (from + s * k) + dy * m * 2).forEach((v, c) => { sum[c] += v / 15; }); return sum; };
  for (let n = 0; n <= 60; n += 1) {
    const t = 0.06 + 0.88 * n / 60, x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
    let best = 0, where = 0;
    for (let off = -reach; off <= reach; off += 1) { const one = side(x, y, -1, off), other = side(x, y, 1, off), step = Math.max(...one.map((v, c) => Math.abs(v - other[c]))) * (1 - 0.35 * Math.abs(off) / reach); if (step > best) { best = step; where = off; } }
    if (best > 14) all.push([t * long, where]);
  }
  let line = [0, 0], most = 0;
  for (let i = 0; i < all.length; i += 1) for (let j = i + 8; j < all.length; j += 1) { const k = (all[j][1] - all[i][1]) / (all[j][0] - all[i][0]), m = all[i][1] - k * all[i][0], near = all.filter(([t, off]) => Math.abs(k * t + m - off) <= 1.5).length; if (near > most) { most = near; line = [k, m]; } }
  if (most < 20) line = [0, 0];
  const point = (t) => { const off = line[0] * t + line[1]; return [a[0] + dx * t + nx * off, a[1] + dy * t + ny * off]; };
  return [point(0), point(long)];
};
const straight = (p, corners, {width, height}) => {
  if (!Array.isArray(corners) || corners.length !== 4) throw new Error('straight() needs four corners: top left, top right, bottom right, bottom left of the thing itself.');
  const reach = Math.max(6, Math.round(Math.max(p.width, p.height) * 0.018)), sides = corners.map((one, n) => edge__(p, one, corners[(n + 1) % 4], reach));
  const meet = ([a, b], [c, d]) => { const den = (a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0]), one = a[0] * b[1] - a[1] * b[0], other = c[0] * d[1] - c[1] * d[0]; return [(one * (c[0] - d[0]) - (a[0] - b[0]) * other) / den, (one * (c[1] - d[1]) - (a[1] - b[1]) * other) / den]; };
  const q = corners.map((one, n) => { const found = meet(sides[(n + 3) % 4], sides[n]); return found.every(Number.isFinite) && Math.hypot(found[0] - one[0], found[1] - one[1]) < reach * 2.5 ? found : one; });
  // A pixel inside, so that nothing of the ground comes with it.
  const mid = [0, 1].map((k) => q.reduce((sum, one) => sum + one[k] / 4, 0)), [a, b, c, d] = q.map((one) => { const far = Math.hypot(one[0] - mid[0], one[1] - mid[1]); return one.map((v, k) => v + (mid[k] - v) * 2 / far); });
  const sx = a[0] - b[0] + c[0] - d[0], sy = a[1] - b[1] + c[1] - d[1], x1 = b[0] - c[0], y1 = b[1] - c[1], x2 = d[0] - c[0], y2 = d[1] - c[1], den = x1 * y2 - x2 * y1, g = (sx * y2 - x2 * sy) / den, h = (x1 * sy - sx * y1) / den;
  const m = [b[0] - a[0] + g * b[0], d[0] - a[0] + h * d[0], a[0], b[1] - a[1] + g * b[1], d[1] - a[1] + h * d[1], a[1]], out = blank__(Math.round(width), Math.round(height), 0, 0), many = Math.max(1, Math.min(3, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / width)));
  for (let y = 0; y < out.height; y += 1) for (let x = 0; x < out.width; x += 1) {
    const sum = [0, 0, 0];
    for (let j = 0; j < many; j += 1) for (let i = 0; i < many; i += 1) {
      const u = (x + (i + 0.5) / many) / out.width, v = (y + (j + 0.5) / many) / out.height, w = g * u + h * v + 1, px = Math.min(p.width - 1.001, Math.max(0, (m[0] * u + m[1] * v + m[2]) / w - 0.5)), py = Math.min(p.height - 1.001, Math.max(0, (m[3] * u + m[4] * v + m[5]) / w - 0.5)), x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0, at = (y0 * p.width + x0) * 4, row = p.width * 4;
      for (let k = 0; k < 3; k += 1) sum[k] += (p.data[at + k] * (1 - fx) + p.data[at + 4 + k] * fx) * (1 - fy) + (p.data[at + row + k] * (1 - fx) + p.data[at + row + 4 + k] * fx) * fy;
    }
    const to = (y * out.width + x) * 4;
    for (let k = 0; k < 3; k += 1) out.data[to + k] = sum[k] / many / many;
    out.data[to + 3] = 255;
  }
  return {...out, name: p.name};
};
const foot__ = (p) => { for (let y = p.height - 1; y >= 0; y -= 1) for (let x = 0; x < p.width; x += 1) if (p.data[(y * p.width + x) * 4 + 3] >= 128) return y + 1; return p.height; };
const blank__ = (width, height, left, top) => ({width, height, left, top, data: new Uint8ClampedArray(width * height * 4)});
const tilt = (p, degrees) => {
  const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), w = Math.ceil(Math.abs(p.width * c) + Math.abs(p.height * s)) + 2, h = Math.ceil(Math.abs(p.width * s) + Math.abs(p.height * c)) + 2, out = blank__(w, h, Math.round((p.left || 0) + (p.width - w) / 2), Math.round((p.top || 0) + (p.height - h) / 2));
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const dx = x + 0.5 - w / 2, dy = y + 0.5 - h / 2, u = dx * c + dy * s + p.width / 2 - 0.5, v = -dx * s + dy * c + p.height / 2 - 0.5, x0 = Math.floor(u), y0 = Math.floor(v), sum = [0, 0, 0, 0];
    if (x0 < -1 || y0 < -1 || x0 >= p.width || y0 >= p.height) continue;
    for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const px = x0 + i, py = y0 + j; if (px < 0 || py < 0 || px >= p.width || py >= p.height) continue; const by = (i ? u - x0 : 1 - u + x0) * (j ? v - y0 : 1 - v + y0), at = (py * p.width + px) * 4, al = p.data[at + 3] * by; sum[3] += al; for (let k = 0; k < 3; k += 1) sum[k] += p.data[at + k] * al; }
    if (sum[3] > 0) { const at = (y * w + x) * 4; for (let k = 0; k < 3; k += 1) out.data[at + k] = sum[k] / sum[3]; out.data[at + 3] = sum[3]; }
  }
  return {...out, name: p.name, cut__: p.cut__};
};
const stand = (p, {width, height, centerX, foot}) => {
  const all = cut(p), by = height ? height / all.height : width ? width / all.width : 1;
  if (by > 1.3) throw new Error('“' + (p.name || 'It') + '” is ' + all.width + 'x' + all.height + ' and would be enlarged ' + by.toFixed(1) + ' times: it gets soft. Make everything smaller.');
  const now = by === 1 ? all : resize(all, {width: Math.max(1, Math.round(all.width * by)), height: Math.max(1, Math.round(all.height * by)), fit: 'stretch'});
  return {...now, left: Math.round(centerX - now.width / 2), top: Math.round(foot - foot__(now)), name: p.name, cut__: p.cut__};
};
const blur__ = (a, w, h, r) => { for (let n = 0; n < 3; n += 1) for (const [len, lines, step, next] of [[w, h, 1, w], [h, w, w, 1]]) { const line = new Float32Array(len); for (let l = 0; l < lines; l += 1) { let sum = 0; for (let i = -r; i <= r; i += 1) sum += i >= 0 && i < len ? a[l * next + i * step] : 0; for (let i = 0; i < len; i += 1) { line[i] = sum / (2 * r + 1); sum += (i + r + 1 < len ? a[l * next + (i + r + 1) * step] : 0) - (i - r >= 0 ? a[l * next + (i - r) * step] : 0); } for (let i = 0; i < len; i += 1) a[l * next + i * step] = line[i]; } } return a; };
const shadow = (p, {strength = 0.5, toRight = 0.3} = {}) => {
  const f = foot__(p), flat = 0.16, soft = Math.max(3, Math.round(Math.max(p.width, p.height) * 0.025)), room = soft * 4, lean = Math.round(Math.abs(toRight) * p.height * 0.5), w = p.width + lean + room * 2, up = Math.round(p.height * flat) + room, h = up + room, ox = room + (toRight < 0 ? lean : 0), wide = new Float32Array(w * h), near = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const back = (up - y - 0.5) / flat;
    if (back < 0) continue;
    const sy = Math.round(f - 1 - back), sx = Math.round(x - ox - toRight * back * 0.5);
    if (sy < 0 || sx < 0 || sx >= p.width) continue;
    const al = p.data[(sy * p.width + sx) * 4 + 3] / 255;
    wide[y * w + x] = al * (1 - 0.75 * back / p.height);
    if (back < p.height * 0.05) near[y * w + x] = al;
  }
  blur__(wide, w, h, soft); blur__(near, w, h, Math.max(1, Math.round(soft / 3)));
  const out = {...blank__(w, h, (p.left || 0) - ox, (p.top || 0) + f - up), below__: p.data, by__: [-ox, f - up]};
  for (let i = 0; i < w * h; i += 1) out.data[i * 4 + 3] = Math.round(255 * Math.min(0.85, strength * wide[i] + strength * 0.9 * near[i]));
  return {...out, name: 'Shadow of ' + (p.name || 'it')};
};
const lab__ = (r, g, b) => { const l = [r, g, b].map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }), m = [0.4122214708 * l[0] + 0.5363325363 * l[1] + 0.0514459929 * l[2], 0.2119034982 * l[0] + 0.6806995451 * l[1] + 0.1073969566 * l[2], 0.0883024619 * l[0] + 0.2817188376 * l[1] + 0.6299787005 * l[2]].map(Math.cbrt); return [0.2104542553 * m[0] + 0.793617785 * m[1] - 0.0040720468 * m[2], 1.9779984951 * m[0] - 2.428592205 * m[1] + 0.4505937099 * m[2], 0.0259040371 * m[0] + 0.7827717662 * m[1] - 0.808675766 * m[2]]; };
const rgb__ = (L, a, b) => { const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3; return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((v) => 255 * (v <= 0.0031308 ? 12.92 * Math.max(0, v) : 1.055 * v ** (1 / 2.4) - 0.055)); };
const recolor = (p, color) => {
  const [L, A, B] = lab__(...[1, 3, 5].map((n) => parseInt(color.slice(n, n + 2), 16))), mean = [0, 0, 0];
  let all = 0;
  for (let i = 0; i < p.data.length; i += 16) { const al = p.data[i + 3]; if (al < 200) continue; lab__(p.data[i], p.data[i + 1], p.data[i + 2]).forEach((v, k) => { mean[k] += v; }); all += 1; }
  const [l, a, b] = mean.map((v) => v / Math.max(1, all));
  return {...change(p, (r, g, bl, al) => { const [x, y, z] = lab__(r, g, bl), light = x < l ? x * L / l : L + (x - l) * (1 - L) / (1 - l), full = Math.min(1.25, Math.max(0.25, x > l ? 1 - (x - l) / (1 - l) * 0.8 : light / L)); return [...rgb__(light, A * full + (y - a) * 0.25, B * full + (z - b) * 0.25), al]; }), left: p.left, top: p.top, name: p.name, cut__: p.cut__};
};
const arrange = (list, {left, top, right, bottom, columns = list.length, gap, heights, same}) => {
  if (!(right > left) || !(bottom > top)) throw new Error('arrange() needs left, top, right and bottom: the place all of them have together.');
  const all = list.map((one) => cut(one)), tall = all.map((one, n) => (heights ? heights[n] : same ? 1000 : one.height)), wide = all.map((one, n) => tall[n] * one.width / one.height), rows = [];
  for (let n = 0; n < all.length; n += columns) rows.push(all.slice(n, n + columns).map((_, k) => n + k));
  const air = gap ?? Math.round((right - left) * (rows.length > 1 ? 0.04 : 0.03)), most = (of) => Math.max(...of), high = rows.map((row) => most(row.map((n) => tall[n]))), sum = (of) => of.reduce((a, b) => a + b, 0), column = rows[0].map((_, k) => most(rows.flatMap((row) => (row[k] === undefined ? [] : [wide[row[k]]]))));
  const by = Math.min((right - left - air * (column.length - 1)) / sum(column), (bottom - top - air * (rows.length - 1)) / sum(high), ...all.map((one, n) => 1.29 * one.height / tall[n])), out = [];
  if (!(by > 0)) throw new Error('There is no room for so many with that gap.');
  // What is left of the width goes between them, up to a point: the same everywhere.
  const between = column.length > 1 ? Math.min(gap ?? air * 2.5, (right - left - sum(column) * by) / (column.length - 1)) : 0, down = rows.length > 1 ? Math.min(Math.max(air, between), (bottom - top - sum(high) * by) / (rows.length - 1)) : 0, start = (left + right - sum(column) * by - between * (column.length - 1)) / 2;
  let foot = (top + bottom - sum(high) * by - down * (rows.length - 1)) / 2;
  rows.forEach((row, r) => { let x = start; foot += high[r] * by; row.forEach((n, k) => { out.push(stand({...all[n], name: list[n].name, cut__: list[n].cut__}, {height: tall[n] * by, centerX: x + column[k] * by / 2, foot})); x += column[k] * by + between; }); foot += down; });
  return out;
};
// Where a picture really ends: [left, top, right, bottom] of what is there.
const ends__ = (p) => { const e = [p.width, p.height, 0, 0]; for (let y = 0; y < p.height; y += 1) for (let x = 0; x < p.width; x += 1) if (p.data[(y * p.width + x) * 4 + 3] >= 128) { e[0] = Math.min(e[0], x); e[1] = Math.min(e[1], y); e[2] = Math.max(e[2], x + 1); e[3] = Math.max(e[3], y + 1); } return e.map((v, n) => v + ((n % 2 ? p.top : p.left) || 0)); };
// Where another thing stood that this one comes for: the same foot, the same place, as tall unless said otherwise.
const instead = async (p, name, {width, height} = {}) => {
  const old = await thing(name), [, top, , foot] = ends__(old), from = Math.floor(foot - (foot - top) * 0.04) - old.top, on = [];
  for (let x = 0; x < old.width; x += 1) for (let y = Math.max(0, from); y < foot - old.top; y += 1) if (old.data[(y * old.width + x) * 4 + 3] >= 128) { on.push(x); break; }
  return stand(p, {...(width ? {width} : {height: height || Math.min(foot - top, Math.floor(cut(p).height * 1.3))}), centerX: old.left + (on[0] + on[on.length - 1] + 1) / 2, foot});
};
// The photo ends in the middle of some things. Such a side lies on the edge of the picture, or on that of a photo below it; else one sees the flat cut.
const whole__ = (width, height, layers) => layers.forEach((one, n) => {
  if (!one.cut__ || !one.cut__.length) return;
  const at = ends__(one), sides = ['left', 'top', 'right', 'bottom'], frames = [[0, 0, width, height], ...layers.slice(0, n).filter((p) => p.width > one.width * 0.9 && p.height > one.height * 0.9 && !p.below__).map((p) => [p.left || 0, p.top || 0, (p.left || 0) + p.width, (p.top || 0) + p.height])];
  const open = one.cut__.filter((side) => { const k = sides.indexOf(side); return !frames.some((f, m) => (m ? Math.abs(at[k] - f[k]) <= 2 : k < 2 ? at[k] <= f[k] + 2 : at[k] >= f[k] - 2)); });
  if (open.length) throw new Error('“' + (one.name || 'A thing') + '” is cut off flat at the ' + open.join(' and ') + ': the given photo ends there, and here one would see the cut. Either lay it so that this side is on the ' + open.join(' and ') + ' edge of the picture, or have the missing rest drawn first: a program that lays the given photo on a larger ground with room at that side, then "draw" of that with words like "the thing goes on to its whole end, what is there stays as it is", then cut it out of that.');
});
let isDone__ = false;
const done = ({width, height, layers}) => {
  if (isDone__) throw new Error('done() comes once, at the end.');
  if (!(width > 0) || !(height > 0) || !Array.isArray(layers) || !layers.length) throw new Error('done() needs width, height and layers from the bottom up.');
  layers.forEach((one, n) => { if (!one || !one.data || one.data.length !== one.width * one.height * 4) throw new Error('Layer ' + (n + 1) + ' is no picture. Did you forget await?'); });
  // A shadow lies where its thing lies, whatever place it was given.
  layers = layers.map((one) => { const thing = one.below__ && layers.find((other) => other.data === one.below__); return thing ? {...one, left: (thing.left || 0) + one.by__[0], top: (thing.top || 0) + one.by__[1]} : one; });
  whole__(width, height, layers);
  layers.forEach((one, n) => savePicture({width: one.width, height: one.height, left: 0, top: 0, data: one.data}, 'layer-' + n + '.png'));
  saveFile(JSON.stringify({width: Math.round(width), height: Math.round(height), layers: layers.map((one, n) => ({name: String(one.name || 'Layer ' + (n + 1)), left: Math.round(one.left || 0), top: Math.round(one.top || 0)}))}), 'layers.json');
  isDone__ = true;
  answer({say: 'done'});
};
`;
