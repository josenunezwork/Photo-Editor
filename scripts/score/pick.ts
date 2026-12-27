/**
 * How well the app picks out what a person means. A photo is opened in the running app, the thing is pointed at the way a
 * person would, and the selection is held against its line in `pickLines.json`, drawn by eye on the enlarged photo.
 *   npx vite-node scripts/score/pick.ts -- --url http://127.0.0.1:5173/     every case, first the table, last one line of JSON
 *   … --half work | count | 'work 2' | 'count 2' | 'count 3', --only <pattern>, --out <folder>, --pages 3        as in `level.ts`
 *   … --times 3        every case so often, one after the other; right is then only what is right every time
 * The photos of `count 3` lie in no shared folder; GIMPSHOP_FILM_PHOTOS=<folder> names theirs. A case without its photo is left out.
 * The models a person has to download are not there, as on the first day; with --finder <folder>, Ask's object finder is.
 *
 * Right, written down before the first run, on the photo at 2000 pixels: nothing missing or added that is larger than a
 * fingertip (450 square pixels further than 2 pixels from the true edge), at least 90 % of the edge within 2 pixels, and
 * every hole open. Where the outline is marked unsure (hair, a shadow in the same tone) 10 pixels round it are not counted.
 *
 * The lines themselves: every thing that is clicked or ringed in `count`, and all of `work 2`, `count 2` and `count 3`, was
 * drawn without having seen any selection of the app; the others are older. Twelve things drawn twice lie 0.7 pixels apart on average (the worst one 1.4) and share 99 % of
 * their area, but 8 % of the edge lies further than 2 pixels apart (the worst one 24 %). So a case with only its edge off, by
 * less than a quarter of it, may be the line's fault; a part missing or too much is not.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { pickCases, type Case } from './pickCases';
import { closePhoto, hasPhoto, idle, openPhoto, option, readPhoto, reportMarks, runInApp, sayToAsk, type Mark } from './runInApp';

const only = option('--only'), half = option('--half'), out = option('--out'), times = Number(option('--times') ?? 1);
interface Outline { readonly photo: string; readonly size: readonly [number, number]; readonly loops: readonly (readonly (readonly [number, number, boolean])[])[] }
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** Each corner as its step from the one before, two letters a number; `~` marks an unsure one. */
const outlines = Object.fromEntries(Object.entries(JSON.parse(readFileSync(new URL('./pickLines.json', import.meta.url), 'utf8')) as Record<string, { photo: string; size: [number, number]; loops: string[] }>)
  .map(([name, { photo, size, loops }]): [string, Outline] => [name, { photo, size, loops: loops.map(text => {
    let x = 0, y = 0;
    const step = (letters: string) => LETTERS.indexOf(letters[0]!) * 64 + LETTERS.indexOf(letters[1]!) - 2048;
    return [...text.matchAll(/(..)(..)(~?)/gu)].map(([, across, down, unsure]) => { x += step(across!); y += step(down!); return [x, y, unsure === '~'] as const; });
  }) }]));

function fill({ size: [width, height], loops }: Outline): Uint8Array {
  const inside = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const cuts: number[] = [];
    for (const loop of loops) loop.forEach(([x0, y0], i) => {
      const [x1, y1] = loop[(i + 1) % loop.length]!, at = y + 0.5;
      if ((y0 <= at) !== (y1 <= at)) cuts.push(x0 + (x1 - x0) * (at - y0) / (y1 - y0));
    });
    cuts.sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i += 2) inside.fill(1, y * width + Math.max(0, Math.ceil(cuts[i]! - 0.5)), y * width + Math.min(width, Math.ceil(cuts[i + 1]! - 0.5)));
  }
  return inside;
}
/** How far each pixel is from the nearest one that is set, near enough to a circle. */
function farFrom(set: (at: number) => boolean, width: number, height: number): Float32Array {
  const far = new Float32Array(width * height);
  for (let i = 0; i < far.length; i += 1) far[i] = set(i) ? 0 : 1e6;
  const near = (at: number, other: number, step: number) => { if (far[other]! + step < far[at]!) far[at] = far[other]! + step; };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const i = y * width + x; if (x) near(i, i - 1, 0.96); if (y) { near(i, i - width, 0.96); if (x) near(i, i - width - 1, 1.36); if (x < width - 1) near(i, i - width + 1, 1.36); } }
  for (let y = height - 1; y >= 0; y -= 1) for (let x = width - 1; x >= 0; x -= 1) { const i = y * width + x; if (x < width - 1) near(i, i + 1, 0.96); if (y < height - 1) { near(i, i + width, 0.96); if (x < width - 1) near(i, i + width + 1, 1.36); if (x) near(i, i + width - 1, 1.36); } }
  return far;
}
/** Every connected patch of what is set: its pixels. */
function patches(set: (at: number) => boolean, width: number, height: number): number[][] {
  const seen = new Uint8Array(width * height), found: number[][] = [];
  for (let start = 0; start < seen.length; start += 1) {
    if (seen[start] || !set(start)) continue;
    const patch = [start]; seen[start] = 1;
    for (const at of patch) {
      const x = at % width;
      for (const next of [x ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) if (next >= 0 && next < seen.length && !seen[next] && set(next)) { seen[next] = 1; patch.push(next); }
    }
    found.push(patch);
  }
  return found;
}

interface Hold { readonly missing: number; readonly added: number; readonly offEdge: number; readonly closed: number; readonly overlap: number }
function holdAgainst(outline: Outline, taken: Uint8Array, but: boolean): Hold {
  const [width, height] = outline.size, truth = fill(outline);
  if (but) for (let i = 0; i < truth.length; i += 1) truth[i] = truth[i] ? 0 : 1;
  const edgeOf = (plane: Uint8Array) => (at: number) => { const x = at % width; return (x < width - 1 && plane[at] !== plane[at + 1]) || (at + width < plane.length && plane[at] !== plane[at + width]); };
  const unsure = new Set(outline.loops.flatMap(loop => loop.flatMap(([x, y, mark], i) => {
    if (!mark) return [];
    const [u, v] = loop[(i + 1) % loop.length]!, steps = Math.max(1, Math.ceil(Math.hypot(u - x, v - y) / 4));
    return Array.from({ length: steps }, (_, k) => Math.min(height - 1, Math.max(0, Math.round(y + (v - y) * k / steps))) * width + Math.min(width - 1, Math.max(0, Math.round(x + (u - x) * k / steps))));
  })));
  const isTrueEdge = edgeOf(truth), farTruth = farFrom(isTrueEdge, width, height), farTaken = farFrom(edgeOf(taken), width, height), farUnsure = farFrom(at => unsure.has(at), width, height);
  const counts = (at: number) => farTruth[at]! > 2 && farUnsure[at]! > 10;
  const largest = (set: (at: number) => boolean) => patches(set, width, height).reduce((most, patch) => Math.max(most, patch.length), 0);
  let edge = 0, off = 0, both = 0, either = 0;
  for (let i = 0; i < truth.length; i += 1) {
    if (truth[i] && taken[i]) both += 1;
    if (truth[i] || taken[i]) either += 1;
    if (isTrueEdge(i) && farUnsure[i]! > 10) { edge += 1; if (farTaken[i]! > 2) off += 1; }
  }
  const holes = but ? [] : patches(at => !truth[at], width, height).filter(patch => patch.length > 300 && patch.length < 0.05 * truth.length
    && !patch.some(at => at < width || at >= truth.length - width || at % width === 0 || at % width === width - 1));
  return {
    missing: largest(at => truth[at] === 1 && !taken[at] && counts(at)), added: largest(at => !truth[at] && taken[at] === 1 && counts(at)), offEdge: off / Math.max(1, edge),
    closed: holes.filter(patch => patch.filter(at => taken[at]).length > 0.3 * patch.length).length, overlap: both / Math.max(1, either),
  };
}
const FINGERTIP = 450;
const complaint = ({ missing, added, offEdge, closed, overlap }: Hold): string | null => (overlap < 0.5 ? 'something else' : missing > FINGERTIP ? 'part missing' : added > FINGERTIP ? 'too much' : closed ? 'hole closed' : offEdge > 0.1 ? 'edge off' : null);

const isSelected = (page: Page) => page.evaluate(() => Boolean(window.__gimpshopDriver!.openDocument!()?.selection?.bounds));
/** Picks a tool and its setting as its button and its option do. */
const takeTool = (page: Page, tool: string, options: Record<string, unknown> = {}) => page.evaluate(`import('/src/state/editorStore.ts').then(({ useEditorStore }) => { const state = useEditorStore.getState(); state.setActiveTool(${JSON.stringify(tool)}); state.updateToolOptions(${JSON.stringify(options)}); })`);
const placeOf = (page: Page, x: number, y: number) => page.evaluate(([fx, fy]) => { const { x: left, y: top } = window.__gimpshopDriver!.photoPoint!(fx!, fy!)!; return [left, top] as const; }, [x, y]);
async function waitForSelection(page: Page, timeout: number): Promise<boolean> {
  for (const start = Date.now(); Date.now() - start < timeout; await page.waitForTimeout(80)) if (await isSelected(page)) return true;
  return false;
}
const shown = async (page: Page) => (await page.locator('[role="status"], [role="alert"]').allInnerTexts()).join(' ').replace(/\s+/gu, ' ').trim();

/** Null when something was selected, otherwise what the app said. `asked` tells that it wanted a look at it first. */
async function point(page: Page, one: Case, outline: Outline): Promise<{ readonly said: string | null; readonly asked: boolean }> {
  const [width, height] = outline.size;
  if (one.kind === 'words') return { said: await sayToAsk(page, one.say!, () => isSelected(page)), asked: false };
  if (one.kind === 'subject') {
    const answer = page.evaluate(() => window.gimpshopAutomation!.runEditorCommand({ id: 'editor.select.subject' }).then(result => JSON.stringify(result), (error: unknown) => String(error)));
    const mending = page.getByRole('button', { name: /^(Use Selection|Select|Keep)$/u }).first();
    const which = await Promise.race([answer.then(text => ({ text })), mending.waitFor({ timeout: 40_000 }).then(() => null)]);
    if (await waitForSelection(page, 400)) return { said: null, asked: false };
    if (await mending.isVisible()) { await mending.click(); return { said: await waitForSelection(page, 3000) ? null : 'wants mending', asked: true }; }
    if (await waitForSelection(page, 2000)) return { said: null, asked: false };
    return { said: `${which?.text.slice(0, 200) ?? ''} ${await shown(page)}`, asked: false };
  }
  if (one.kind === 'sky') {
    await page.getByRole('menuitem', { name: 'Select', exact: true }).or(page.getByRole('button', { name: 'Select', exact: true })).first().click();
    await page.getByText('Sky…', { exact: true }).first().click();
    await page.getByRole('button', { name: 'Find Sky' }).click();
    const use = page.getByRole('button', { name: 'Use Selection' }), found = await use.waitFor({ timeout: 25_000 }).then(() => true, () => false);
    if (!found) { const words = (await page.getByRole('dialog').innerText()).replace(/\s+/gu, ' ').slice(-160); await page.keyboard.press('Escape'); return { said: words, asked: false }; }
    await use.click();
    return { said: await waitForSelection(page, 4000) ? null : 'nothing selected', asked: false };
  }
  if (one.kind === 'ring') {
    await takeTool(page, 'lasso', { lassoMode: 'ring-assist' });
    // A rough ring: round the thing, a little way out and not even.
    const all = outline.loops[0]!, left = Math.min(...all.map(p => p[0])), right = Math.max(...all.map(p => p[0])), top = Math.min(...all.map(p => p[1])), bottom = Math.max(...all.map(p => p[1]));
    const places = Array.from({ length: 49 }, (_, i) => {
      const angle = i / 48 * 2 * Math.PI, c = Math.cos(angle), s = Math.sin(angle), wobble = 1.12 + 0.03 * Math.sin(3 * angle), round = (value: number) => Math.sign(value) * Math.abs(value) ** 0.6;
      return [Math.min(0.995, Math.max(0.005, ((left + right) / 2 + round(c) * wobble * (right - left) / 2) / width)), Math.min(0.995, Math.max(0.005, ((top + bottom) / 2 + round(s) * wobble * (bottom - top) / 2) / height))] as const;
    });
    const [x0, y0] = await placeOf(page, ...places[0]!);
    await page.mouse.move(x0, y0); await page.mouse.down();
    for (const place of places.slice(1)) { const [x, y] = await placeOf(page, ...place); await page.mouse.move(x, y); }
    await page.mouse.up();
    for (const name of ['Find Local Match', 'Use Selected Region']) {
      const button = page.getByRole('button', { name, exact: true });
      // The second one can be pressed once the search is over, which takes long on a busy machine.
      if (await button.waitFor({ timeout: 25_000 }).then(() => true, () => false)) await button.click({ timeout: 300_000 });
    }
    return { said: await waitForSelection(page, 20_000) ? null : await shown(page) || 'nothing selected', asked: false };
  }
  await takeTool(page, one.kind === 'click' ? 'quickSelect' : 'wand');
  const [x, y] = await placeOf(page, ...one.at);
  await page.mouse.move(x - 3, y); await page.mouse.click(x, y);
  // A window that has just opened, on a busy machine, still starts its workers.
  if (!await waitForSelection(page, 40_000)) return { said: await shown(page) || 'nothing selected', asked: false };
  if (one.kind === 'click') {
    // The patch stands there at once; the whole thing takes its place when it is found, and the canvas carries this mark until then.
    const idOf = () => page.evaluate(`import('/src/state/editorStore.ts').then(({ useEditorStore }) => useEditorStore.getState().document.selection?.id)`), patch = await idOf(), begun = Date.now();
    const looking = page.locator('[data-finding-thing]');
    let first = 0;
    while (Date.now() - begun < 60_000 && await looking.isVisible()) { if (!first && await idOf() !== patch) first = Date.now() - begun; await page.waitForTimeout(40); }
    console.error(`${one.thing}: ${first ? `the thing stood there after ${first.toString()} ms` : 'only the patch'}, done after ${(Date.now() - begun).toString()} ms`);
  }
  return { said: null, asked: false };
}

interface Result { readonly index: number; readonly case: Case; readonly said: string | null; readonly asked: boolean; readonly hold: Hold | null; readonly seconds: number; /** Tells one mask from another. */ readonly mask: string }
async function runCase(page: Page, one: Case, index: number): Promise<Result> {
  const outline = outlines[one.thing]!, [width, height] = outline.size, photo = await readPhoto(page, outline.photo, one.large), begun = Date.now();
  await openPhoto(page, outline.photo, photo);
  const { said, asked } = await point(page, one, outline);
  await idle(page);
  const seconds = (Date.now() - begun) / 1000;
  let hold: Hold | null = null, mask = '';
  if (said === null) {
    const bits = await page.evaluate(`import('/src/state/editorStore.ts').then(({ useEditorStore }) => {
      const { selection } = useEditorStore.getState().document, w = ${width.toString()}, h = ${height.toString()};
      let text = '';
      for (let y = 0; y < h; y += 1) { const row = Math.min(selection.height - 1, Math.floor((y + 0.5) * selection.height / h)) * selection.width; for (let x = 0; x < w; x += 1) text += selection.data[row + Math.min(selection.width - 1, Math.floor((x + 0.5) * selection.width / w))] >= 0.5 ? '1' : '0'; }
      return text;
    })`) as string;
    const taken = Uint8Array.from(bits, bit => (bit === '1' ? 1 : 0));
    hold = holdAgainst(outline, taken, one.but === true);
    mask = createHash('sha256').update(bits).digest('hex').slice(0, 6);
    if (out) await writePicture(page, index, outline, bits);
  }
  await closePhoto(page);
  console.error(`${index.toString()} ${one.kind} ${one.thing}: ${hold ? complaint(hold) ?? 'right' : 'stopped'}`);
  return { index, case: one, said, asked, hold, seconds, mask };
}
/** The photo with what was not taken in red and the true outline in white. */
async function writePicture(page: Page, index: number, outline: Outline, bits: string): Promise<void> {
  const jpeg = await page.evaluate(async given => {
    const [width, height] = given.size, canvas = document.createElement('canvas'), pen = canvas.getContext('2d')!;
    canvas.width = width; canvas.height = height;
    pen.drawImage(await createImageBitmap(new Blob([Uint8Array.from(atob(given.photo), letter => letter.charCodeAt(0))])), 0, 0, width, height);
    const image = pen.getImageData(0, 0, width, height);
    for (let i = 0; i < given.bits.length; i += 1) if (given.bits[i] === '0') { image.data[i * 4] = image.data[i * 4]! * 0.4 + 140; image.data[i * 4 + 1]! *= 0.4; image.data[i * 4 + 2]! *= 0.4; }
    pen.putImageData(image, 0, 0); pen.strokeStyle = '#fff'; pen.lineWidth = 2;
    for (const loop of given.loops) { pen.beginPath(); loop.forEach(([x, y], i) => { if (i) pen.lineTo(x, y); else pen.moveTo(x, y); }); pen.closePath(); pen.stroke(); }
    return canvas.toDataURL('image/jpeg', 0.85).split(',')[1]!;
  }, { size: [...outline.size] as [number, number], loops: outline.loops.map(loop => loop.map(([x, y]) => [x, y] as [number, number])), photo: await readPhoto(page, outline.photo, false), bits });
  writeFileSync(join(out!, `${String(index).padStart(3, '0')}.jpg`), Buffer.from(jpeg, 'base64'));
}

async function main(): Promise<void> {
  const wanted = pickCases().map((one, index) => ({ one, index })).filter(({ one }) => (!half || one.half === half) && (!only || new RegExp(only, 'u').test(`${one.kind} ${one.thing}`)));
  const there = wanted.filter(({ one }) => hasPhoto(outlines[one.thing]!.photo)), cases = there.flatMap(one => Array.from({ length: times }, () => one));
  if (there.length < wanted.length) console.error(`${(wanted.length - there.length).toString()} cases left out: their photos are not in the folder.`);
  if (out) mkdirSync(out, { recursive: true });
  const results = (await runInApp(cases, ({ one, index }) => `${index.toString()} ${one.kind} ${one.thing}`, (page, { one, index }) => runCase(page, one, index))).sort((a, b) => a.index - b.index);
  if (out) writeFileSync(join(out, 'cases.json'), JSON.stringify(results, null, 1));
  const marked = results.map(r => { const why = r.hold && complaint(r.hold); return { ...r, why, mark: (!r.hold || (why && r.asked) ? 'stopped' : why ? 'wrong' : 'right') as Mark }; });
  for (const r of marked) {
    console.log(`${String(r.index).padStart(3)} ${r.mark.padEnd(7)} ${r.case.half.padEnd(5)} ${r.case.kind.padEnd(8)} ${r.case.thing.padEnd(17)}${r.case.large ? '24 MP ' : '      '}${r.hold
      ? `missing${String(r.hold.missing).padStart(7)} added${String(r.hold.added).padStart(7)} edge off${(r.hold.offEdge * 100).toFixed(0).padStart(4)}% closed ${r.hold.closed.toString()} overlap ${r.hold.overlap.toFixed(3)} | ${r.why ?? ''}${r.asked ? ' (asked)' : ''}` : `| ${(r.said ?? '').slice(0, 130)}`} (${r.seconds.toFixed(1)} s)${times > 1 ? ` mask ${r.mask}` : ''}`);
  }
  // Of a case that ran more than once, the worst counts.
  const worst = [...new Map(['right', 'stopped', 'wrong'].flatMap(mark => marked.filter(r => r.mark === mark)).map(r => [r.index, r])).values()];
  if (times > 1) console.log(`The same mask every time: ${worst.filter(({ index }) => new Set(marked.filter(r => r.index === index).map(r => r.mask)).size === 1).length.toString()} of ${worst.length.toString()}.`);
  reportMarks('picked', worst.map(r => ({ mark: r.mark, kind: r.case.kind, half: r.case.half })), cases.length / times);
}
await main();
process.exit(0);
