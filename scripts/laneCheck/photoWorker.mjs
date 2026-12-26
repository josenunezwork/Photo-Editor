// One process of a photo check. It gets photos or scenes from photo.mjs, runs base and branch on each, and answers a verdict per case.
import fs from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { LIN, change, drawScene, loadPhoto, saveJpeg, shrink, toSrgb } from './photoScenes.mjs';
import { hash, judge, keepGap, measure, resultKey, unknownInputs } from './photoMeasure.mjs';

const setup = JSON.parse(process.env.PHOTO_CHECK_SETUP), { sides, work, checkerKey, fresh } = setup;
globalThis.fetch = async () => { throw new Error('A photo check never uses the network.'); };
const rgb = hex => [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
const pack = bytes => zlib.deflateRawSync(bytes, { level: 1 }), unpack = bytes => new Uint8Array(zlib.inflateRawSync(bytes));
const code = {}, stored = key => path.join(work, 'results', key.slice(0, 2), key);
async function load(side, part) {
  globalThis.__photoCheckUrl = pathToFileURL(path.join(sides[side].root, 'scripts/marketplaceBatch/liteRtNode.ts')).href;
  return (code[`${side} ${part}`] ??= await import(pathToFileURL(sides[side].file[part]).href));
}

/** Product preparation's shared-logo evidence for one batch of photos, learnt once per side. */
const marksFile = (side, batch) => stored(resultKey(checkerKey, sides[side].key.product, hash(...setup.batches[batch]), `marks ${batch}`));
async function learn({ side, batch }) {
  const file = marksFile(side, batch); if (!fresh && fs.existsSync(file)) return;
  const B = await load(side, 'product'), learner = B.createBrandMarkLearner();
  for (const photo of setup.batches[batch]) { const im = loadPhoto(photo), small = B.downsamplePixelBuffer({ width: im.w, height: im.h, data: im.d }, B.BRAND_MARK_LEARN_MAX_EDGE); learner.add({ width: small.width, height: small.height, rgba: small.data }); }
  store(file, learner.finish());
}
function store(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); const part = `${file}.${process.pid}`; fs.writeFileSync(part, v8.serialize(value)); fs.renameSync(part, file); }

/** Lays a result back over the photo: for each point of a w x h grid over the photo, the result's colour there. */
function overPhoto(picture, transform, im, w, h) {
  const out = new Uint8Array(w * h * 3), k = im.w / w, { scale, translateX, translateY } = transform;
  for (let y = 0; y < h; y++) { const Y = Math.max(0, Math.min(picture.height - 1, Math.floor((y + .5) * k * scale + translateY))); for (let x = 0; x < w; x++) { const X = Math.max(0, Math.min(picture.width - 1, Math.floor((x + .5) * k * scale + translateX))), o = (Y * picture.width + X) * 4; out.set(picture.rgba.subarray(o, o + 3), (y * w + x) * 3); } }
  return out;
}
const pick = (data, step, im, w, h) => { const out = new Uint8Array(w * h * step), k = im.w / w; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = Math.min(im.h - 1, Math.floor((y + .5) * k)) * im.w + Math.min(im.w - 1, Math.floor((x + .5) * k)); for (let c = 0; c < step; c++) out[(y * w + x) * step + c] = data[i * step + c]; } return out; };

/** How far the visible product's middle is from the canvas middle, as a share of the canvas. Pale specks and faint pixels do not move it. */
function offCentre(candidate) {
  const { width: w, height: h } = candidate.source, d = candidate.deferredRaster?.cleanedRgba ?? candidate.source.rgba, mask = candidate.mask, side = [[], [], []], on = new Uint8Array(w * h); let area = 0;
  const frame = i => { for (let c = 0; c < 3; c++) side[c].push(d[i * 4 + c]); }; for (let x = 0; x < w; x++) { frame(x); frame((h - 1) * w + x); } for (let y = 0; y < h; y++) { frame(y * w); frame(y * w + w - 1); }
  const bg = side.map(v => v.sort((a, b) => a - b)[v.length >> 1]);
  for (let i = 0; i < on.length; i++) if (mask[i] >= 128) { area++; if (Math.max(...bg.map((v, c) => Math.abs(d[i * 4 + c] - v))) >= 40) on[i] = 1; }
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let s = 0; s < on.length; s++) if (on[s] === 1) { const got = [s]; on[s] = 2; let a = w, b = -1, c = h, e = -1;
    for (let k = 0; k < got.length; k++) { const i = got[k], x = i % w, y = (i - x) / w; a = Math.min(a, x); b = Math.max(b, x); c = Math.min(c, y); e = Math.max(e, y);
      for (let Y = Math.max(0, y - 1); Y <= Math.min(h - 1, y + 1); Y++) for (let X = Math.max(0, x - 1); X <= Math.min(w - 1, x + 1); X++) if (on[Y * w + X] === 1) { on[Y * w + X] = 2; got.push(Y * w + X); } }
    if (got.length >= Math.max(6, area * .0002)) { x0 = Math.min(x0, a); x1 = Math.max(x1, b); y0 = Math.min(y0, c); y1 = Math.max(y1, e); } }
  if (x1 < 0) return 0;
  const { scale, translateX, translateY } = candidate.transform;
  return Math.max(Math.abs(((x0 + x1 + 1) / 2 * scale + translateX) / candidate.width - .5), Math.abs(((y0 + y1 + 1) / 2 * scale + translateY) / candidate.height - .5));
}

/** Draws what Keep writes from the full-size product pixels, at the preview's size, to compare with the preview. */
function keptPicture(B, candidate, background, route) {
  const native = B.prepareProjectMethodNativePixels(candidate, route === 'plain-background-glass', route === 'local-object-model'), { width: W, height: H, source: { width: w, height: h } } = candidate, { scale, translateX, translateY } = candidate.transform, bg = background.map(v => LIN[v]), out = new Uint8Array(W * H * 3), sum = new Float64Array(4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { sum.fill(0); const u = (x + .5 - translateX) / scale - .5, v = (y + .5 - translateY) / scale - .5, x0 = Math.floor(u), y0 = Math.floor(v);
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const X = x0 + i, Y = y0 + j; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const s = Y * w + X, a = native.alpha[s] * (i ? u - x0 : 1 - u + x0) * (j ? v - y0 : 1 - v + y0); sum[3] += a; for (let c = 0; c < 3; c++) sum[c] += LIN[native.foreground[s * 4 + c]] * a; }
    for (let c = 0; c < 3; c++) out[(y * W + x) * 3 + c] = toSrgb(sum[c] + (1 - sum[3]) * bg[c]) + .5; }
  return out;
}

const FRAMES = { own: { margin: .21, enlarge: 1 }, shop: { margin: .05, enlarge: 1.25 } };
async function runProduct(side, im, unit, cases) {
  const B = await load(side, 'product'), source = { width: im.w, height: im.h, rgba: im.d, identity: unit.name, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
  let marks; if (unit.batch) marks = v8.deserialize(fs.readFileSync(marksFile(side, unit.batch)));
  else { const learner = B.createBrandMarkLearner(), small = B.downsamplePixelBuffer({ width: im.w, height: im.h, data: im.d }, B.BRAND_MARK_LEARN_MAX_EDGE); learner.add({ width: small.width, height: small.height, rgba: small.data }); marks = learner.finish(); }
  const markEvidence = await B.buildLocalMethodMarkEvidence(source, marks), answers = []; let evidence;
  for (const one of cases) {
    const frame = FRAMES[one.frame], fit = Math.min(1, 2000 / Math.max(im.w, im.h)), width = one.frame === 'own' ? Math.round(im.w * fit) : 1000, height = one.frame === 'own' ? Math.round(im.h * fit) : 1000;
    const look = await B.buildLook({ width, height, margin: frame.margin, maxEnlargement: frame.enlarge, ...(unit.batch ? { logos: { policy: 'remove' } } : {}) });
    look.artifact.targetProfile.background = `#${one.colour}`;
    // The model is loaded only by a photo that needs it. Without a stored copy such a photo runs as it does offline.
    evidence ??= (await B.resolveMethodSubject(look.artifact, { ...source, markEvidence }, { getObjectModel: async () => (code[`${side} model`] ??= B.openLocalObjectModel()) })).evidence;
    const input = { ...source, markEvidence, evidence }, full = await B.runLocalMethod(look, input), review = await B.runLocalMethod(look, input, {}, undefined, undefined, 'review');
    const kept = review.status === 'review-draft' ? await B.finishLocalMethodReview(review.candidate, review.receipt, look.artifact.checks, {}) : null;
    const done = full.status === 'checks-passed', candidate = full.candidate ?? full.draft ?? null, shown = review.status === 'review-draft' || review.status === 'checks-passed';
    const answer = { state: done ? 'done' : 'held', why: full.receipt.failures.join(', '), w: 0, h: 0 };
    if (shown && (!done || kept && kept.status !== 'checks-passed')) answer.refusedAtKeep = (kept && kept.status !== 'checks-passed' ? kept : full).receipt.failures.join(', ') || 'no reason given';
    if (candidate) {
      const k = Math.min(1, Math.max(width, height) / Math.max(im.w, im.h)), w = Math.round(im.w * k), h = Math.round(im.h * k), mask = pick(candidate.mask, 1, im, w, h);
      if (done) answer.centre = offCentre(candidate);
      if (done && one.frame === 'own') { const preview = new Uint8Array(width * height * 3); for (let i = 0; i < width * height; i++) preview.set(candidate.preview.rgba.subarray(i * 4, i * 4 + 3), i * 3);
        answer.keepGap = keepGap(preview, keptPicture(B, candidate, rgb(one.colour), full.receipt.subject?.route), width, height, mask.reduce((n, v) => n + (v >= 128), 0) * (candidate.transform.scale / k) ** 2); }
      Object.assign(answer, { w, h, out: pack(overPhoto(candidate.preview, candidate.transform, im, w, h)), mask: pack(mask) });
    }
    answers.push(answer);
  }
  return answers;
}

let page = null;
/** A commit whose fill takes something this checker does not know would be judged on a picture the app never shows. */
class Unknown extends Error {}
function refuseUnknown(side, inputs) {
  const unknown = unknownInputs(inputs); if (unknown) throw new Unknown(`${sides[side].label}: ${unknown}`);
}
async function shader(side, w, h, photo, mask, colour, found = {}) {
  if (!page) { const browser = await chromium.connect(setup.browser); page = await browser.newPage(); }
  if (!code[`${side} shader`]) { await page.addScriptTag({ content: `${fs.readFileSync(sides[side].file.shader, 'utf8')};window.side_${side}=__shader` }); code[`${side} shader`] = true; }
  const base64 = d => Buffer.from(d.buffer, d.byteOffset, d.length).toString('base64');
  const { out, settings, uniforms } = await page.evaluate(a => window[`side_${a[0]}`].draw(...a.slice(1)), [side, w, h, base64(photo), base64(mask), colour, found]);
  refuseUnknown(side, { settings, uniforms }); return new Uint8Array(Buffer.from(out, 'base64'));
}
/** Ask's outline and fill. Above 3 MP Ask previews on a smaller copy and Keep redraws at full size, so both are drawn. */
async function runAsk(side, im, unit, cases) {
  if (unit.outline) { // only the shader, given the scene's true outline: a cut-out fault cannot hide or cause a colour fault
    const cover = Uint8Array.from(im.truth.cover, v => Math.round(255 * v)), drawn = [];
    for (const one of cases) drawn.push({ state: 'done', why: '', w: im.w, h: im.h, mask: pack(cover), out: pack(await shader(side, im.w, im.h, im.d, cover.map(v => 255 - v), rgb(one.colour))) });
    return drawn;
  }
  const B = await load(side, 'ask'), large = im.w * im.h > 3e6, small = large ? shrink(im, 1500) : null, signal = new AbortController().signal;
  const source = { identity: {}, width: im.w, height: im.h, revision: 1, sourceTier: large ? 'S1' : 'S0' };
  const preparation = B.createSubjectBackgroundPreparation({ read: () => source, capture: () => im.d.slice(), ...(large ? { capturePreview: () => ({ width: small.w, height: small.h, data: small.d.slice() }) } : {}),
    cutout: (held, pixels, stop) => B.computeSubjectCutout({ ...held, rgba: pixels, documentId: 'photo' }, stop, undefined, {}) });
  const draft = await preparation.getReplacementBackgroundDraft(signal), keep = await preparation.getReplacementBackground(signal), answers = [];
  const { width: _w, height: _h, alpha: _a, ...found } = draft ?? {}; refuseUnknown(side, { outline: Object.keys(found) });
  const why = preparation.replacementNeedsSubjectConfirmation() ? 'asks the person to confirm the product' : preparation.getStatus();
  for (const one of cases) {
    if (!keep) { answers.push({ state: 'held', why, w: 0, h: 0, ...(draft ? { refusedAtKeep: why } : {}) }); continue; }
    const colour = rgb(one.colour), out = await shader(side, im.w, im.h, im.d, keep, colour, found), mask = keep.map(v => 255 - v), answer = { state: 'done', why: '', w: im.w, h: im.h };
    if (large && draft) { const preview = await shader(side, draft.width, draft.height, small.d, draft.alpha, colour, found), wide = new Uint8Array(im.w * im.h * 4).fill(255); for (let i = 0; i < im.w * im.h; i++) wide.set(out.subarray(i * 3, i * 3 + 3), i * 4);
      const low = shrink({ w: im.w, h: im.h, d: wide }, 1500).d, kept = new Uint8Array(draft.width * draft.height * 3); for (let i = 0; i < draft.width * draft.height; i++) kept.set(low.subarray(i * 4, i * 4 + 3), i * 3);
      answer.keepGap = keepGap(preview, kept, draft.width, draft.height, draft.alpha.reduce((n, v) => n + (v < 128), 0)); }
    answers.push({ ...answer, out: pack(out), mask: pack(mask) });
  }
  return answers;
}

/** Original, base, branch, then the same close-up of each. */
function strip(file, im, w, h, base, branch, at) {
  const T = 230, tiles = [], d = new Uint8Array(T * 6 * T * 4).fill(255), asPicture = out => { if (!out) return null; const p = new Uint8Array(w * h * 4).fill(255); for (let i = 0; i < w * h; i++) p.set(out.subarray(i * 3, i * 3 + 3), i * 4); return { w, h, d: p }; };
  const three = [im, asPicture(base), asPicture(branch)];
  if (!at && base && branch) { const S = 24; let most = -1; for (let y = 0; y + S <= h; y += S) for (let x = 0; x + S <= w; x += S) { let sum = 0; for (let j = 0; j < S; j += 2) for (let i = 0; i < S; i += 2) sum += Math.abs(base[((y + j) * w + x + i) * 3 + 1] - branch[((y + j) * w + x + i) * 3 + 1]); if (sum > most) { most = sum; at = [x + S / 2, y + S / 2]; } } }
  const R = Math.round(Math.max(40, Math.min(w, h) * .08)), [cx, cy] = at ?? [w / 2, h / 2];
  for (const p of three) tiles.push(p && shrink(p, T));
  for (const p of three) { if (!p) { tiles.push(null); continue; } const c = { w: T, h: T, d: new Uint8Array(T * T * 4).fill(255) }; for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) { const X = Math.round(cx + (x / T * 2 - 1) * R), Y = Math.round(cy + (y / T * 2 - 1) * R); if (X >= 0 && Y >= 0 && X < w && Y < h) c.d.set(p.d.subarray((Y * w + X) * 4, (Y * w + X) * 4 + 4), (y * T + x) * 4); } tiles.push(c); }
  tiles.forEach((t, k) => { if (t) for (let y = 0; y < Math.min(T, t.h); y++) d.set(t.d.subarray(y * t.w * 4, (y * t.w + Math.min(T, t.w)) * 4), (y * T * 6 + k * T) * 4); });
  saveJpeg(file, { w: T * 6, h: T, d });
}

async function run(unit) {
  const im = unit.scene ? drawScene(unit.scene, unit.backdrop, unit.scale, unit.change) : change(unit.longest ? shrink(loadPhoto(unit.file), unit.longest) : loadPhoto(unit.file), unit.change);
  if (unit.part === 'ask' && !unit.scene) for (let i = 0; i < im.d.length; i += 4) if (im.d[i + 3] < 255) { for (let c = 0; c < 3; c++) im.d[i + c] = im.d[i + c] * im.d[i + 3] / 255 + 255 - im.d[i + 3]; im.d[i + 3] = 255; }
  const photoKey = unit.scene ? 'scene' : (s => `${unit.file} ${s.size} ${s.mtimeMs}`)(fs.statSync(unit.file)), results = {};
  for (const side of ['base', 'branch']) {
    process.send({ doing: side });
    const files = unit.cases.map(one => stored(resultKey(checkerKey, sides[side].key[unit.part], photoKey, one.id))), missing = unit.cases.filter((_, i) => fresh || !fs.existsSync(files[i]));
    let made = [];
    if (missing.length) try { made = await (unit.part === 'product' ? runProduct : runAsk)(side, im, unit, missing); }
    catch (error) { if (error instanceof Unknown) throw error; made = missing.map(() => ({ state: 'failed', why: String(error?.message ?? error).split('\n')[0].slice(0, 160), w: 0, h: 0 })); }
    results[side] = unit.cases.map((one, i) => { const k = missing.indexOf(one); if (k < 0) return v8.deserialize(fs.readFileSync(files[i])); if (made[k].state !== 'failed') store(files[i], made[k]); return made[k]; });
  }
  return unit.cases.map((one, i) => {
    const base = results.base[i], branch = results.branch[i], same = base.out && branch.out && Buffer.compare(base.out, branch.out) === 0 && Buffer.compare(base.mask, branch.mask) === 0;
    const open = r => r.out && { out: unpack(r.out), mask: unpack(r.mask) }, a = open(base), b = open(branch), { w, h } = branch.out ? branch : base;
    const src = !w || w === im.w ? im : { w, h, d: pick(im.d, 4, im, w, h) };
    const m = a && b && branch.state === 'done' && (!same || setup.noise) ? measure({ src: src.d, w, h, truth: im.truth, background: rgb(one.colour), base: a, branch: b }) : null;
    const v = judge(base, branch, m), facts = side => ({ state: side.state, why: side.why, refusedAtKeep: side.refusedAtKeep, centre: side.centre, keepGap: side.keepGap }), file = path.join(setup.out, 'strips', `${hash(one.id)}.jpg`);
    if (v.verdict !== 'SAME') strip(file, src, w || im.w, h || im.h, a?.out, b?.out, v.at);
    return { id: one.id, ...v, m, base: facts(base), branch: facts(branch), same, strip: v.verdict === 'SAME' ? null : file };
  });
}

process.on('message', async job => {
  if (job.end) process.exit(0);
  try { process.send({ done: job.learn ? (await learn(job.learn), []) : await run(job.unit) }); }
  catch (error) { process.send(error instanceof Unknown ? { stop: error.message } : { failed: String(error?.stack ?? error).slice(0, 600) }); }
});
process.send({ ready: true });
