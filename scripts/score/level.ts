/**
 * How well the app sets a photo straight. A straight photo is turned, tipped, bent or laid at an angle by arithmetic,
 * opened in the running app, mended the way a person finds first (Auto in the Crop bar, Clean Up a Page, words to Ask),
 * kept, and laid over the photo as it was. No model judges, nothing leaves this computer.
 *   npx vite-node scripts/score/level.ts -- --url http://127.0.0.1:5173/     every case, first the table, last one line of JSON
 *   … --half work | count      one half; look at the pictures of the work half only
 *   … --only <pattern>         cases whose photo and kind match
 *   … --out <folder>           each case as a picture: damaged, then the result
 *   … --pages 3                windows side by side
 * Needs a development server and the demo photos (`GIMPSHOP_FILM_PHOTOS`, see scripts/readme-film/photos.ts).
 *
 * Right, written down before the first run: a turned photo stands within 0.3 degrees and in its proportions within 2 %;
 * falling lines stand upright within 0.5 degrees; a straight line bows less than 0.15 % of the long edge; a page fills
 * the picture within 1.5 % at each corner and stands within 0.5 degrees. No empty corner, and at least 85 % of what could
 * stay is still there. A photo without anything level is right when it is left as it was.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { levelCases, type Case, type Fault, type PageCase } from './levelCases';
import { fitThrough, layOver, standOf, wayOf, type Fit, type Picture, type Place, type Stand, type Way } from './levelMeasure';

const option = (name: string): string | undefined => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const url = option('--url') ?? 'http://127.0.0.1:5173/', only = option('--only'), half = option('--half'), out = option('--out');
/** The same folder as `scripts/readme-film/photos.ts`, which would load half the app for this one line. */
const photos = process.env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');
const EDGE = 768, DEGREE = Math.PI / 180;
const fileOf = (photo: string) => [join(photos, `${photo}.jpg`), join(photos, 'skin', `${photo}.jpg`)].find(existsSync)!;

/** From a place in the damaged photo to the place it shows in the straight one, before zooming in. */
function faultWay({ turn = 0, pitch = 0, yaw = 0, bend = 0 }: Fault): Way {
  const c = Math.cos(turn * DEGREE), s = Math.sin(turn * DEGREE), lens = 0.85;
  const cp = Math.cos(pitch * DEGREE), sp = Math.sin(pitch * DEGREE), cy = Math.cos(yaw * DEGREE), sy = Math.sin(yaw * DEGREE);
  return (x0, y0) => {
    const r = 1 + bend * 4 * (x0 * x0 + y0 * y0), x1 = x0 * r, y1 = y0 * r;
    const x = c * x1 + s * y1, y = c * y1 - s * x1;
    const Y = y * cp + lens * sp, Z = lens * cp - y * sp, X = x * cy + Z * sy, W = Z * cy - x * sy;
    // Aimed back at the middle, so that the photo is tipped and not only moved.
    return [lens * (X / W - Math.tan(yaw * DEGREE)), lens * (Y / W - Math.tan(pitch * DEGREE) / cy)];
  };
}

const edgePlaces = (shape: Place): Place[] => Array.from({ length: 41 }, (_, i) => i / 40 - 0.5)
  .flatMap(t => [[t * shape[0], -shape[1] / 2], [t * shape[0], shape[1] / 2], [-shape[0] / 2, t * shape[1]], [shape[0] / 2, t * shape[1]]] as const);
/** The largest share of a picture of `shape` that shows only what lies inside `frame`, seen through `way`. */
function largest(way: Way, shape: Place, frame: Place): number {
  let low = 0.2, high = 2;
  for (let i = 0; i < 30; i += 1) {
    const zoom = (low + high) / 2;
    if (edgePlaces(shape).every(([x, y]) => { const [u, v] = way(x * zoom, y * zoom); return Math.abs(u) <= frame[0] / 2 && Math.abs(v) <= frame[1] / 2; })) low = zoom; else high = zoom;
  }
  return low;
}

/** A page of this shape in space, seen by a camera: from a place on the page to its place in the photo, both in long edges. */
function pageWay({ pitch, yaw, turn, far }: PageCase, long: number): Way {
  const size = (Math.min(1, long) || 1) * 0.95, c = Math.cos(turn * DEGREE), s = Math.sin(turn * DEGREE);
  const cp = Math.cos(pitch * DEGREE), sp = Math.sin(pitch * DEGREE), cy = Math.cos(yaw * DEGREE), sy = Math.sin(yaw * DEGREE);
  return (x0, y0) => {
    const x = c * x0 - s * y0, y = s * x0 + c * y0, X = x * cy, z1 = -x * sy, Y = y * cp - z1 * sp, Z = y * sp + z1 * cp + far;
    return [X / Z * size * 1.2, Y / Z * size * 1.2];
  };
}

/** Runs in the page: makes the damaged photo at full size, and the straight one and the damaged one small. */
async function damage(given: {
  photo: string; print: string | null; longEdge: number | null; edge: number; /** 9 numbers a place, from output to source, in long edges. */ way: number[]; bend: number;
  page: { way: number[]; shape: number } | null;
}) {
  const load = async (base64: string) => createImageBitmap(new Blob([Uint8Array.from(atob(base64), letter => letter.charCodeAt(0))]));
  const pixelsOf = (source: CanvasImageSource, width: number, height: number) => {
    const canvas = new OffscreenCanvas(width, height), pen = canvas.getContext('2d', { willReadFrequently: true })!;
    pen.imageSmoothingQuality = 'high'; pen.drawImage(source, 0, 0, width, height);
    return pen.getImageData(0, 0, width, height);
  };
  const bitmap = await load(given.photo), long = Math.max(bitmap.width, bitmap.height), scale = given.longEdge ? given.longEdge / long : 1;
  const width = Math.round(bitmap.width * scale), height = Math.round(bitmap.height * scale), large = Math.max(width, height);
  const base = pixelsOf(bitmap, width, height), result = new ImageData(width, height);
  const sample = (from: ImageData, x: number, y: number, into: Uint8ClampedArray, at: number, light: number) => {
    const X = Math.max(0, Math.min(from.width - 1.001, x)), Y = Math.max(0, Math.min(from.height - 1.001, y)), l = Math.floor(X), t = Math.floor(Y), fx = X - l, fy = Y - t, i = (t * from.width + l) * 4, d = from.data, w = from.width * 4;
    for (let c = 0; c < 3; c += 1) into[at + c] = ((d[i + c]! * (1 - fx) + d[i + 4 + c]! * fx) * (1 - fy) + (d[i + w + c]! * (1 - fx) + d[i + w + 4 + c]! * fx) * fy) * light;
    into[at + 3] = 255;
  };
  let truth = base;
  const m = given.way;
  if (!given.page) {
    for (let py = 0; py < height; py += 1) for (let px = 0; px < width; px += 1) {
      const x0 = (px + 0.5 - width / 2) / large, y0 = (py + 0.5 - height / 2) / large, r = 1 + given.bend * (x0 * x0 + y0 * y0), x = x0 * r, y = y0 * r, w = m[6]! * x + m[7]! * y + 1;
      sample(base, (m[0]! * x + m[1]! * y + m[2]!) / w * large + width / 2 - 0.5, (m[3]! * x + m[4]! * y + m[5]!) / w * large + height / 2 - 0.5, result.data, (py * width + px) * 4, 1);
    }
  } else {
    // The sheet itself, drawn straight: lines of text, or a photo with a white rim.
    const { shape } = given.page, tall = Math.round(shape > 1 ? 1800 / shape : 1800), broad = Math.round(shape > 1 ? 1800 : 1800 * shape);
    const sheet = new OffscreenCanvas(broad, tall), pen = sheet.getContext('2d', { willReadFrequently: true })!;
    pen.fillStyle = '#f6f4ef'; pen.fillRect(0, 0, broad, tall);
    if (given.print) {
      const rim = 60, print = await load(given.print), fits = Math.max((broad - 2 * rim) / print.width, (tall - 2 * rim) / print.height), w = (broad - 2 * rim) / fits, h = (tall - 2 * rim) / fits;
      pen.drawImage(print, (print.width - w) / 2, (print.height - h) / 2, w, h, rim, rim, broad - 2 * rim, tall - 2 * rim);
    } else {
      const words = 'the harbor opens at six and the first boats leave with ice bread and letters for the islands while the market sets out its tables under the long roof'.split(' ');
      pen.fillStyle = '#262626'; pen.font = 'bold 58px Georgia'; pen.fillText('Notes from the Harbor', 150, 210);
      pen.font = '30px Georgia';
      for (let y = 300, n = 0; y < tall - 160; y += 47) {
        if ((y - 300) / 47 % 9 === 8) continue;
        let line = '';
        while (pen.measureText(line + words[n % words.length]!).width < broad - 320) { line += `${words[n % words.length]!} `; n += 1; }
        pen.fillText(line, 150, y);
      }
      pen.fillRect(150, tall - 130, broad * 0.3, 3);
    }
    truth = pen.getImageData(0, 0, broad, tall);
    const reach = Math.max(broad, tall), way = given.page.way, soft = large * 0.012;
    for (let py = 0; py < height; py += 1) for (let px = 0; px < width; px += 1) {
      const at = (py * width + px) * 4, x = (px + 0.5 - width / 2) / large, y = (py + 0.5 - height / 2) / large, w = way[6]! * x + way[7]! * y + 1;
      const u = (way[0]! * x + way[1]! * y + way[2]!) / w * reach + broad / 2, v = (way[3]! * x + way[4]! * y + way[5]!) / w * reach + tall / 2;
      const light = 0.93 - 0.16 * x + 0.1 * y;
      if (u > 0 && v > 0 && u < broad && v < tall) { sample(truth, u - 0.5, v - 0.5, result.data, at, light); continue; }
      // A soft shadow under the sheet.
      const off = Math.hypot(Math.max(0, -u, u - broad), Math.max(0, -v, v - tall)) * large / reach;
      sample(base, px, py, result.data, at, 1 - 0.38 * Math.exp(-((off / soft) ** 2)));
    }
  }
  const small = (from: ImageData) => {
    const share = Math.min(1, given.edge / Math.max(from.width, from.height)), canvas = new OffscreenCanvas(from.width, from.height);
    canvas.getContext('2d')!.putImageData(from, 0, 0);
    const image = pixelsOf(canvas, Math.round(from.width * share), Math.round(from.height * share));
    let text = '';
    for (let i = 0; i < image.data.length; i += 32768) text += String.fromCharCode(...image.data.subarray(i, i + 32768));
    return { width: image.width, height: image.height, rgba: btoa(text) };
  };
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d')!.putImageData(result, 0, 0);
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 })).arrayBuffer());
  let jpeg = '';
  for (let i = 0; i < bytes.length; i += 32768) jpeg += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return { truth: small(truth), damaged: small(result), jpeg: btoa(jpeg) };
}

type Read = Readonly<{ width: number; height: number; rgba: string }>;
const picture = (read: Read): Picture => ({ width: read.width, height: read.height, data: new Uint8Array(Buffer.from(read.rgba, 'base64')) });
const shapeOf = ({ width, height }: { width: number; height: number }): Place => [width / Math.max(width, height), height / Math.max(width, height)];
const idle = (page: Page, quietMs = 200) => page.evaluate(quiet => window.__gimpshopDriver!.idle!({ quietMs: quiet, timeoutMs: 15_000 }).catch(() => null), quietMs);
const steps = (page: Page) => page.evaluate(() => window.__gimpshopDriver!.openDocument!()!.undo.length);

/** Each road answers null when something was kept, otherwise what the app said instead. */
async function pressAuto(page: Page): Promise<string | null> {
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); });
  await page.keyboard.press('c');
  await page.getByRole('button', { name: 'Auto', exact: true }).click();
  const said = page.getByText(/Not sure what is level|already looks level|Angle proposed on this device|Framed by the edges|Could not read/u).first();
  await said.waitFor({ timeout: 25_000 });
  const words = await said.innerText();
  if (/Not sure|already|Could not/u.test(words)) { await page.keyboard.press('Escape'); return words; }
  const before = await steps(page);
  await page.getByRole('button', { name: 'Apply crop' }).click();
  await page.waitForFunction(had => window.__gimpshopDriver!.openDocument!()!.undo.length > had, before, { timeout: 25_000 });
  return null;
}
async function cleanPage(page: Page): Promise<string | null> {
  const before = await steps(page);
  // What Image > Repair & Detail > Clean Up a Page calls; served as is by a development server.
  await page.evaluate(`import('/src/lib/shell/cleanPageState.ts').then(state => { state.openCleanPage(); })`);
  const dialog = page.getByRole('dialog').filter({ hasText: 'Clean Up a Page' });
  await dialog.waitFor({ timeout: 25_000 });
  const keep = dialog.getByRole('button', { name: /^Keep/u }).first();
  await page.waitForFunction(() => { const all = [...document.querySelectorAll('[role="dialog"] button')]; const one = all.find(b => /^Keep/u.test(b.textContent ?? '')); return one instanceof HTMLButtonElement && !one.disabled && one.getAttribute('aria-disabled') !== 'true'; }, undefined, { timeout: 40_000 });
  await idle(page, 400);
  if (await dialog.getByText('No paper edges found').isVisible()) { await dialog.getByRole('button', { name: 'Cancel' }).first().click(); return 'No paper edges found.'; }
  await keep.click();
  await page.waitForFunction(had => window.__gimpshopDriver!.openDocument!()!.undo.length > had, before, { timeout: 40_000 });
  return null;
}
async function askFor(page: Page, words: string): Promise<string | null> {
  const before = await steps(page);
  await page.locator('textarea[data-ask-composer="true"]').fill(words);
  await page.locator('[data-testid="drive-ask-send"]').click();
  const keep = page.getByRole('button', { name: 'Keep', exact: true }).first();
  let said = '';
  for (const start = Date.now(), quiet = { at: 0 }; Date.now() - start < 15_000; await page.waitForTimeout(80)) {
    if (await keep.isVisible()) {
      await idle(page); await keep.click();
      await page.waitForFunction(had => window.__gimpshopDriver!.openDocument!()!.undo.length > had, before, { timeout: 25_000 });
      return null;
    }
    const now = await page.evaluate(sent => {
      const spoken = [...document.querySelectorAll<HTMLElement>('main, aside, section, body')].map(part => part.innerText).filter(text => text.includes(sent)).sort((a, b) => a.length - b.length)[0] ?? '';
      return spoken.slice(spoken.lastIndexOf(sent) + sent.length).split(/\nIdeas/u)[0]!.replace(/\s+/gu, ' ').trim();
    }, words);
    if (now !== said) { said = now; quiet.at = Date.now(); }
    if (said && !/…/u.test(said) && Date.now() - quiet.at > 1800) break;
  }
  return said || 'no answer';
}

interface Result { readonly case: Case; readonly index: number; readonly answer: string | null; readonly alike: number; readonly stand: Stand | null; readonly kept: number; readonly empty: boolean; readonly corner: number; readonly seconds: number }

async function runCase(page: Page, one: Case, index: number): Promise<Result> {
  const sheet = one.fault.page;
  const bytes = (photo: string) => readFileSync(fileOf(photo)).toString('base64');
  // The photo's own shape is needed before it is opened: JPEG keeps it in its frame header.
  const size = jpegSize(readFileSync(fileOf(one.photo))), shape = shapeOf(size);
  const free = faultWay(one.fault), zoom = sheet ? 1 : largest(free, shape, shape), damagedWay: Way = (x, y) => free(x * zoom, y * zoom);
  // As one perspective and one bend, the way the page draws it; the bend stands alone in its cases.
  const straightFit = fitThrough(one.fault.bend ? (x, y) => [x * zoom, y * zoom] : damagedWay, shape)!;
  let sheetWay: number[] | null = null, sheetFrame: Place = [1, 1];
  if (sheet) {
    sheetFrame = [sheet.shape > 1 ? 1 : sheet.shape, sheet.shape > 1 ? 1 / sheet.shape : 1];
    const see = pageWay(sheet, Math.min(...shape)), forth = fitThrough(see, sheetFrame)!;
    sheetWay = invert(forth);
  }
  const given = {
    print: sheet && sheet.print !== 'text' ? sheet.print : null, longEdge: one.large ? 6000 : null, edge: EDGE,
    way: [...straightFit], bend: (one.fault.bend ?? 0) * 4 * zoom * zoom, page: sheet && sheetWay ? { way: sheetWay, shape: sheet.shape } : null,
  };
  // A damaged photo is made once and kept beside the other temporary files: a second run only opens it.
  const kept = join(tmpdir(), 'straight-score'), file = join(kept, `${createHash('sha1').update(damage.toString() + one.photo + JSON.stringify(given)).digest('hex')}.json`);
  type Damaged = Awaited<ReturnType<typeof damage>>;
  let opened: Damaged;
  if (existsSync(file)) opened = JSON.parse(readFileSync(file, 'utf8')) as Damaged;
  else {
    opened = await page.evaluate(damage, { ...given, photo: bytes(one.photo), print: given.print && bytes(given.print) });
    mkdirSync(kept, { recursive: true }); writeFileSync(file, JSON.stringify(opened));
  }
  const begun = Date.now();
  await page.evaluate(async ({ name, jpeg }) => {
    await window.__gimpshopDriver!.seed!.openImage({ name, type: 'image/jpeg', bytes: jpeg });
    await window.__gimpshopDriver!.goto!('editor', { ask: 'open', workspace: 'simple' });
  }, { name: `${one.photo}.jpg`, jpeg: opened.jpeg });
  await idle(page);
  const answer = one.road === 'auto' ? await pressAuto(page) : one.road === 'page' ? await cleanPage(page) : await askFor(page, one.road.say);
  await idle(page);
  const seconds = (Date.now() - begun) / 1000;
  const now = answer === null ? await page.evaluate(edge => window.__gimpshopDriver!.photoPixels!(edge)!, EDGE) : null;
  if (out) await writePair(page, index, opened.damaged, now);
  const closing = page.evaluate(() => window.gimpshopAutomation!.runEditorCommand({ id: 'editor.file.close-document', confirmed: true }));
  const unsaved = page.getByRole('button', { name: 'Close Without Saving' });
  await Promise.race([closing, unsaved.waitFor({ timeout: 15_000 }).then(() => unsaved.click())]);
  await closing;
  await idle(page, 100);
  const nothing = { case: one, index, answer, alike: 0, stand: null, kept: 1, empty: false, corner: 0, seconds: 0 };
  if (!now) return { ...nothing, seconds };

  const result = picture(now), truth = picture(opened.truth), frame = shapeOf(result);
  const damagedFit: Fit = sheetWay ? [...sheetWay, 0] : [...straightFit.slice(0, 8), (one.fault.bend ?? 0) * 4 * zoom * zoom];
  const starts: Fit[] = [damagedFit, [1, 0, 0, 0, 1, 0, 0, 0, 0]];
  for (const share of [0.85, 0.7]) starts.push([share, 0, 0, 0, share, 0, 0, 0, 0]);
  for (let turn = -12; turn <= 12; turn += 1.5) for (const share of [0.93, 0.75]) {
    const c = Math.cos(turn * DEGREE) * share, s = Math.sin(turn * DEGREE) * share, twist = fitThrough((x, y) => wayOf(damagedFit)(c * x + s * y, c * y - s * x), frame);
    if (twist) starts.push(twist);
  }
  const { fit, alike } = layOver(result, truth, starts);
  const way = wayOf(fit), stand = standOf(fit, frame, sheet ? 0 : one.own);
  // Where the result lies in the photo that was open: through the straight photo and back.
  const back = wayOf([...invert(damagedFit), 0]), flat = damagedFit[8]!;
  const inOpened: Way = (x, y) => { const [u, v] = back(...way(x, y)); if (!flat) return [u, v]; let r = 1; for (let i = 0; i < 20; i += 1) r = 1 / (1 + flat * (u * u + v * v) * r * r); return [u * r, v * r]; };
  const empty = edgePlaces(frame).some(([x, y]) => { const [u, v] = inOpened(x, y); return Math.abs(u) > shape[0] / 2 + 0.003 || Math.abs(v) > shape[1] / 2 + 0.003; });
  const span = (corners: readonly Place[]) => Math.abs(corners.reduce((sum, [x, y], i) => { const [u, v] = corners[(i + 1) % 4]!; return sum + x * v - u * y; }, 0)) / 2;
  const corners = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([x, y]) => [x * frame[0] / 2, y * frame[1] / 2] as const);
  let left = 1, corner = 0;
  if (sheet) corner = Math.max(...corners.map(([x, y]) => { const [u, v] = way(x, y); return Math.max(Math.abs(Math.abs(u) - sheetFrame[0] / 2), Math.abs(Math.abs(v) - sheetFrame[1] / 2)); }));
  else {
    // The most that could stay: the straight picture in the shape of the photo, as large as the damaged one can fill.
    const ideal = largest((x, y) => { const [u, v] = back(x, y); return [u, v]; }, shape, shape);
    left = span(corners.map(([x, y]) => way(x, y))) / (ideal * ideal * shape[0] * shape[1]);
  }
  return { ...nothing, alike, stand, kept: left, empty, corner, seconds };
}

function invert(m: Fit): number[] {
  const [a, b, c, d, e, f, g, h] = m as [number, number, number, number, number, number, number, number], i = 1;
  const all = [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d];
  return all.slice(0, 8).map(value => value / all[8]!);
}
function jpegSize(bytes: Buffer): { width: number; height: number } {
  for (let at = 2; at < bytes.length;) {
    const mark = bytes[at + 1]!;
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  throw new Error('Not a JPEG.');
}
async function writePair(page: Page, index: number, damaged: Read, now: Read | null): Promise<void> {
  const jpeg = await page.evaluate(reads => {
    const high = 480, canvas = document.createElement('canvas'), wide = reads.map(read => Math.round(read.width * high / read.height));
    canvas.width = wide.reduce((sum, w) => sum + w + 8, 0); canvas.height = high;
    const pen = canvas.getContext('2d')!; let left = 0;
    reads.forEach((read, i) => {
      const one = Object.assign(document.createElement('canvas'), { width: read.width, height: read.height });
      one.getContext('2d')!.putImageData(new ImageData(Uint8ClampedArray.from(atob(read.rgba), letter => letter.charCodeAt(0)), read.width, read.height), 0, 0);
      pen.drawImage(one, left, 0, wide[i]!, high); left += wide[i]! + 8;
    });
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1]!;
  }, now ? [damaged, now] : [damaged]);
  writeFileSync(join(out!, `${String(index).padStart(3, '0')}.jpg`), Buffer.from(jpeg, 'base64'));
}

/** Why a person would not leave it at that, or null. */
function complaint({ case: one, alike, stand, kept, empty, corner }: Result): string | null {
  if (!stand) return null;
  if (alike < 0.5) return 'cannot be laid over the photo';
  if (empty) return 'empty corners';
  if (Math.abs(Math.log(stand.shape)) > 0.02) return 'proportions';
  if (one.kind === 'page') return corner > 0.015 ? 'not cut to the page' : Math.max(stand.upright, stand.level) > 0.5 ? 'page leans' : null;
  if (one.kind === 'leave it') return Math.max(stand.upright, stand.level) > 0.3 ? 'turned for no reason' : null;
  if (one.kind === 'bent' && stand.bow > 0.0015) return 'still bent';
  if (stand.upright > (one.kind === 'falling lines' ? 0.5 : 0.3)) return 'uprights lean';
  if (stand.level > (one.kind === 'falling lines' ? 0.5 : 0.3)) return 'not level';
  return kept < 0.85 ? 'cut too much' : null;
}

async function main(): Promise<void> {
  const cases = levelCases().map((one, index) => ({ one, index })).filter(({ one }) => (!half || one.half === half) && (!only || new RegExp(only, 'u').test(`${one.photo} ${one.kind}`)));
  if (out) mkdirSync(out, { recursive: true });
  const browser = await chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }));
  const results: Result[] = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', serviceWorkers: 'block' }), origin = new URL(url).origin;
    await context.route(address => address.protocol.startsWith('http') && address.origin !== origin, route => route.abort());
    const waiting = [...cases];
    const openPage = async () => {
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'commit' });
      await page.waitForFunction(() => window.__gimpshopDriver?.ready !== undefined, undefined, { timeout: 90_000 });
      await page.evaluate(() => window.__gimpshopDriver!.ready!({ timeoutMs: 60_000 }));
      return page;
    };
    // The first window fills the cache for the others.
    const first = await openPage();
    await Promise.all(Array.from({ length: Math.min(cases.length, Number(option('--pages') ?? 3)) }, async (_, i) => {
      let page = i ? await openPage() : first;
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        try { results.push(await runCase(page, next.one, next.index)); }
        catch (error) {
          console.error(`${next.index.toString()} ${next.one.photo}, ${next.one.kind}: ${error instanceof Error ? error.message.split('\n')[0]! : String(error)}`);
          await page.close(); page = await openPage();
        }
      }
    }));
  } finally { await browser.close(); }
  results.sort((a, b) => a.index - b.index);
  if (out) writeFileSync(join(out, 'cases.json'), JSON.stringify(results, null, 1));
  report(results, cases.length);
}

type Mark = 'right' | 'wrong' | 'stopped';
function report(results: readonly Result[], asked: number): void {
  const marked = results.map(r => { const why = complaint(r); return { ...r, why, mark: (r.stand === null ? r.case.kind === 'leave it' ? 'right' : 'stopped' : why ? 'wrong' : 'right') as Mark }; });
  const n = (value: number, digits = 2) => value.toFixed(digits).padStart(7);
  for (const r of marked) {
    const fault = Object.entries(r.case.fault).filter(([key]) => key !== 'page').map(([key, value]) => `${key} ${String(value)}`).join(' '), road = typeof r.case.road === 'string' ? r.case.road : `“${r.case.road.say}”`;
    console.log(`${String(r.index).padStart(3)} ${r.mark.padEnd(7)} ${r.case.half.padEnd(5)} ${r.case.kind.padEnd(13)} ${r.case.photo.padEnd(17)}${fault.padEnd(12)} ${road.padEnd(36)}${r.stand
      ? `upright${n(r.stand.upright)} level${n(r.stand.level)} shape${n(r.stand.shape, 3)} bow${n(r.stand.bow * 100)}% kept${n(r.kept)} corner${n(r.corner * 100)}% alike${n(r.alike)} | ${r.why ?? ''}` : `| ${r.answer ?? ''}`} (${r.seconds.toFixed(1)} s)`);
  }
  const count = (some: typeof marked, mark: Mark) => some.filter(r => r.mark === mark).length;
  console.log(`\n${'kind'.padEnd(15)}${['cases', 'right', 'wrong', 'stopped'].map(head => head.padStart(8)).join('')}   work  count`);
  for (const kind of [...new Set(marked.map(r => r.case.kind))]) {
    const some = marked.filter(r => r.case.kind === kind), part = (which: string) => { const of = some.filter(r => r.case.half === which); return `${count(of, 'right').toString()}/${of.length.toString()}`.padStart(7); };
    console.log(`${kind.padEnd(15)}${[some.length, count(some, 'right'), count(some, 'wrong'), count(some, 'stopped')].map(value => String(value).padStart(8)).join('')}${part('work')}${part('count')}`);
  }
  if (results.length < asked) console.log(`${(asked - results.length).toString()} cases did not run.`);
  const line = (some: typeof marked) => ({ of: some.length, right: count(some, 'right'), wrong: count(some, 'wrong'), stopped: count(some, 'stopped') });
  console.log(JSON.stringify({ area: 'straight', ...line(marked), ...Object.fromEntries((['work', 'count'] as const).map(which => [which, line(marked.filter(r => r.case.half === which))])) }));
}
await main();
process.exit(0);
