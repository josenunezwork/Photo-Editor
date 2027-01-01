import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { localMethodFixture } from '@/test/localMethodFixture';
import * as renderer from '@/lib/automation/generalImage/methodLocalPixels';
import type { LocalMethodResult } from '@/lib/automation/generalImage/methodLocalRunner';
import { standSmallPhoto, type LocalLook } from '@/lib/automation/generalImage/methodSmallPhoto';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { methodAnswer } from '../run/answers';
import { openMethodArtifactInput } from './methodArtifactInput';
import { packageMethodCatalogue } from './methodPackage';
import { retryMethodHold, runMethodFiles, type MethodRunOptions } from './methodRun';
import { executeMethodWork } from './methodWorker';
import { recordAnswers } from './reviewPack/answers';
import { lockedRun, openReviewRun } from './reviewPack/runs';
import { readTruths } from './reviewPack/truth';
import { writeReviewPack } from './reviewPack/write';
import { finishesUnasked, standsSmallerNote } from './standSmaller';

const roots: string[] = [];
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => { await Promise.all(roots.map(path => rm(path, { recursive: true, force: true }))); });

// The app's own sample photo of a bowl, 950 px wide on a gray-blue backdrop that is never as red as the clay.
const bowl = jpeg.decode(await readFile('src/ui/hub/samples/sample-product-bowl.jpg'), { maxMemoryUsageInMB: 512 });
const LEFT = 150, TOP = 550, WIDE = 980, HIGH = 620;
interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array }
type Paint = (data: Uint8Array, width: number, height: number) => void;
/** The bowl cut out and made `wide` px wide, in the middle of an empty canvas. */
function bowlOn(wide: number, edge: number, paint?: Paint): Photo {
  const data = new Uint8Array(edge * edge * 4), step = WIDE / wide, high = Math.round(HIGH / step);
  const x0 = Math.round((edge - wide) / 2), y0 = Math.round((edge - high) / 2);
  for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) {
    const sum = [0, 0, 0]; let inside = 0, all = 0;
    for (let sy = Math.floor(y * step); sy < (y + 1) * step; sy += Math.max(1, step / 3 | 0)) for (let sx = Math.floor(x * step); sx < (x + 1) * step; sx += Math.max(1, step / 3 | 0)) {
      const at = ((TOP + sy) * bowl.width + LEFT + sx) * 4, [r, g, b] = [bowl.data[at]!, bowl.data[at + 1]!, bowl.data[at + 2]!];
      all++;
      if (r - b > 25) { inside++; sum[0]! += r; sum[1]! += g; sum[2]! += b; }
    }
    if (inside * 2 > all) data.set([...sum.map(value => value / inside), 255], ((y0 + y) * edge + x0 + x) * 4);
  }
  paint?.(data, edge, edge);
  return { width: edge, height: edge, data };
}

/** The frame is 300 px and a product takes 80% of it, so the bowl has to become 240 px wide. */
async function look(artifact: Partial<LocalLook['artifact']> = {}): Promise<LocalLook> {
  const made = await localMethodFixture();
  return { ...made, artifact: { ...made.artifact, ...artifact, targetProfile: { ...made.artifact.targetProfile, width: 300, height: 300 } } };
}
async function folder(photos: Readonly<Record<string, Photo | Uint8Array>>, artifact?: Partial<LocalLook['artifact']>) {
  const root = await mkdtemp(join(tmpdir(), 'stand-smaller-')); roots.push(root);
  const input = join(root, 'in'); await mkdir(input);
  for (const [name, photo] of Object.entries(photos)) await writeFile(join(input, name), 'data' in photo ? encodeRgba8Png(photo) : photo);
  const method = await look(artifact);
  const run = (out: string, more: Partial<MethodRunOptions> = {}) => runMethodFiles({ method, input, out: join(root, out), jobs: 1, execute: executeMethodWork, brandMarks: 'off', keepCaptions: true, ...more });
  return { root, input, run };
}
/** How wide the product really stands in the picture that was written, as a share of it. */
async function drawnShare(path: string) {
  const { width, height, data } = await decodeRgba8Png(await readFile(path));
  let left = width, right = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 2]! < 200) { left = Math.min(left, x); right = Math.max(right, x + 1); }
  expect([width, height]).toEqual([300, 300]);
  return (right - left) / width;
}

describe('a folder that nobody answers for', () => {
  it('finishes the small photos at the size they can have, calls none of them a pass, and lists them apart', async () => {
    const { root, input, run } = await folder({ 'large.png': bowlOn(240, 400), 'reaches.png': bowlOn(170, 400), 'small.png': bowlOn(100, 400), 'tiny.png': bowlOn(18, 200) });
    const asked = await run('asked'), made = await run('made', { standSmaller: true });
    expect(asked.rows.map(row => row.verdict)).toEqual(['pass', 'held', 'held', 'held']);
    expect(made.rows[0]).toEqual(asked.rows[0]);
    expect(await readFile(join(root, 'made', made.rows[0]!.outputs[0]!.path))).toEqual(await readFile(join(root, 'asked', asked.rows[0]!.outputs[0]!.path)));
    expect(made).toMatchObject({ written: 1, needsCheck: 3, standsSmaller: { count: 2, photos: [{ source: 'reaches.png', why: 'enlarged' }, { source: 'small.png', why: 'stands-smaller' }] } });

    const [, reaches, small, tiny] = made.rows;
    expect(reaches).toMatchObject({ status: 'needs-check', verdict: 'look', failures: ['enlarged'], originalUnchanged: true, standsSmaller: { scale: expect.closeTo(1.41, 1), others: 0.8 } });
    expect(reaches!.reason).toMatch(/^Finished, but enlarged 1\.4\d times to fill 80% of the frame like the others/);
    expect(small).toMatchObject({ status: 'needs-check', verdict: 'look', failures: ['stands-smaller'], standsSmaller: { scale: expect.closeTo(1.5, 1), others: 0.8 } });
    expect(small!.reason).toBe('Finished, but it stands smaller: the product fills 49% of the frame, the others 80%.');
    expect(await drawnShare(join(root, 'made', reaches!.outputs[0]!.path))).toBeCloseTo(0.8, 1);
    expect(await drawnShare(join(root, 'made', small!.outputs[0]!.path))).toBeCloseTo(0.5, 1);
    for (const row of [reaches!, small!]) expect(row.outputs.map(({ path }) => path.startsWith('needs-check/'))).toEqual([true, true]);
    expect(tiny).toEqual(asked.rows[3]);
    expect(tiny).toMatchObject({ verdict: 'held', failures: ['source-enlargement-required'], outputs: [] });

    const { groups } = JSON.parse(await readFile(join(root, 'made', 'exceptions.json'), 'utf8')) as { groups: object[] };
    expect(groups).toEqual(expect.arrayContaining([expect.objectContaining({ reason: 'stands-smaller', count: 1, photos: ['small.png'] }), expect.objectContaining({ reason: 'enlarged', count: 1, photos: ['reaches.png'] })]));
    expect(await readFile(join(root, 'made', 'needs-check.html'), 'utf8')).toContain(small!.reason);
    expect(made.notes).toEqual([standsSmallerNote(made.rows)]);
    expect(methodAnswer(small!, undefined)).toMatchObject({ verdict: 'look', code: 'stands-smaller', at: [{ code: 'stands-smaller', value: small!.standsSmaller!.fills, limit: 0.8 }] });
    expect(methodAnswer(reaches!, undefined)).toMatchObject({ verdict: 'look', code: 'enlarged' });

    // A person takes or refuses each picture in the review that held photos already have, and no package holds one before.
    expect((await openReviewRun(join(root, 'made'))).photos.map(({ source, state, candidates }) => [source, state, candidates.length]))
      .toEqual([['large.png', 'ready', 1], ['reaches.png', 'stuck', 1], ['small.png', 'stuck', 1], ['tiny.png', 'stuck', 0]]);
    expect(await openMethodArtifactInput({ input, out: join(root, 'made'), file: join(root, 'x.zip') }, '.zip')).toMatchObject({ written: 1, needsCheck: 3 });
    expect(retryMethodHold(small!, false)).toBe(false);
    const execute = vi.fn(executeMethodWork);
    expect(await run('made', { standSmaller: true, resume: true, execute })).toEqual(made);
    expect(execute).not.toHaveBeenCalled();
    await expect(run('made', { resume: true })).rejects.toThrow('--small-photos changed');
    await expect(run('both', { standSmaller: true, answers: { smallPhotos: 'finish' } })).rejects.toThrow('no other rule');
    expect(asked).not.toHaveProperty('standsSmaller');
    expect(await readFile(join(root, 'asked', 'run.json'), 'utf8')).not.toContain('standSmaller');
    expect(await finishesUnasked(join(root, 'asked'), false)).toBe(false);
    for (const [out, fresh] of [['asked', true], ['made', false], ['new', false]] as const) expect(await finishesUnasked(join(root, out), fresh)).toBe(true);
  });

  it('goes into the package once a person accepts it, and stays out when a person refuses it', async () => {
    const { root, input, run } = await folder({ 'refused.png': bowlOn(110, 300), 'taken.png': bowlOn(100, 300) });
    const out = join(root, 'out'), made = await run('out', { standSmaller: true });
    const pack = await lockedRun(out, review => writeReviewPack(review, join(root, 'pack'), async () => false, () => undefined));
    const { items } = (await readTruths(out)).find(truth => truth.pack === pack.pack)!;
    const file = join(root, 'answers.json'), skuMap = join(root, 'codes.json'), zip = join(root, 'shop.zip');
    await writeFile(file, JSON.stringify({ schema: 'review-answers-v1', pack: pack.pack, answers: Object.fromEntries(items.map(({ item, source }) => [item, source === 'taken.png' ? '1' : 'none'])) }));
    await writeFile(skuMap, JSON.stringify({ 'taken.png': 'BOWL-1' }));
    await expect(packageMethodCatalogue({ input, out, file: zip, skuMap })).rejects.toThrow('no written photos');
    await recordAnswers({ out, file, reviewer: { name: 'Ana', kind: 'person' } });
    expect(await packageMethodCatalogue({ input, out, file: zip, skuMap })).toMatchObject({ written: 0, accepted: 1, needsCheck: 1,
      photos: [{ source: 'taken.png', acceptedBy: 'Ana', sha256: made.rows[1]!.outputs[0]!.sha256 }] });
  });

  it('never enlarges more than a Look that was set lower than usual', async () => {
    const { root, run } = await folder({ 'small.png': bowlOn(150, 400) }, { maxEnlargement: 1 });
    const { rows: [row] } = await run('out', { standSmaller: true });
    expect(row).toMatchObject({ verdict: 'look', standsSmaller: { why: 'stands-smaller', scale: 1 } });
    expect(await drawnShare(join(root, 'out', row!.outputs[0]!.path))).toBeCloseTo(0.5, 1);
  });
});

describe('whatever else holds a photo still holds it, large or small', () => {
  const holds = async (photo: (wide: number) => Photo | Uint8Array, reason: string, artifact?: Partial<LocalLook['artifact']>, more?: Partial<MethodRunOptions>) => {
    const { run } = await folder({ 'large.png': photo(240), 'small.png': photo(140) }, artifact);
    const made = await run('made', { standSmaller: true, ...more });
    for (const row of made.rows) expect(row, row.source).toMatchObject({ status: 'needs-check', verdict: 'held', failures: [expect.stringContaining(reason)] });
    for (const row of made.rows) expect(row).not.toHaveProperty('standsSmaller');
    expect(made).toMatchObject({ written: 0, standsSmaller: { count: 0, photos: [] } });
    expect(made.rows.flatMap(row => row.outputs).filter(({ path }) => !path.startsWith('needs-check/'))).toEqual([]);
    return made;
  };

  it('a damaged product', async () => {
    const draw = renderer.renderLocalBackground;
    vi.spyOn(renderer, 'renderLocalBackground').mockImplementation(async options => ({ ...await draw(options), bodyAltered: true }));
    await holds(wide => bowlOn(wide, 400), 'product-body-altered');
  });
  it('a logo that may have to go', async () => {
    const badge = (wide: number): Paint => (data, width) => {
      for (let i = 0; i < data.length; i += 4) if (!data[i + 3]) data.set([240, 240, 240, 255], i);
      const x0 = Math.round(width / 2 + wide * 0.375), y0 = Math.round(width / 2 + wide * 0.6), step = wide / 60;
      for (let y = y0; y < y0 + wide * 0.15; y++) for (let x = x0; x < x0 + wide * 0.375; x++) data.set(Math.floor((x - x0) / step) % 3 ? [30, 40, 160, 255] : [250, 250, 250, 255], (y * width + x) * 4);
    };
    await holds(wide => bowlOn(wide, wide * 5 / 3 | 0, badge(wide)), 'logo-uncertain', { logos: { policy: 'remove' } }, { brandMarks: 'auto' });
  });
  it('a photo with nothing in it', () => holds(() => ({ width: 400, height: 400, data: new Uint8Array(400 * 400 * 4) }), 'mask covers').then(() => undefined));
  it('a broken file', () => holds(wide => encodeRgba8Png(bowlOn(wide, 400)).subarray(0, 3000), 'photo-unsafe').then(() => undefined));
  it('a cut-out that is not sure', () => holds(wide => bowlOn(wide, 400, (data, width) => {
    // The bowl before a wall of soft blotches as red as itself: nothing says where the product ends.
    for (let i = 0; i < data.length; i += 4) if (!data[i + 3]) {
      const x = i / 4 % width, y = Math.floor(i / 4 / width), wave = 30 * Math.sin(x / 9) * Math.cos(y / 11);
      data.set([170 + wave, 95 + wave, 65 + wave, 255], i);
    }
  }), 'not-separated').then(() => undefined));

  // Each of these words stands for a hold that real photos get. Alone, together with the size, and found only once the size fits.
  it.each(['product-body-altered', 'part-torn', 'background-residual:outside-method-threshold', 'logo-uncertain', 'logo-residual', 'mark-overlap', 'margin-text', 'overlay-text',
    'edge-text-or-marks', 'person-or-animal', 'empty-subject', 'no-subject', 'internal-method-error', 'not-separated', 'edge-disagreement', 'matte-confidence-too-low', 'outline-ragged',
    'model-unsure', 'more-than-one-product', 'cropped-at-source-frame', 'capability-verdict: labels'])('%s', async reason => {
    const held = (failures: string[]) => ({ status: 'needs-check', receipt: { failures, requiredEnlargement: 2, enlargementLimit: 1.25 } }) as unknown as LocalMethodResult;
    const photo = { source: { width: 400, height: 400 }, run: vi.fn(async () => held([reason])) }, method = await look();
    for (const other of [held([reason]), held(['source-enlargement-required', reason]), held([reason, 'source-enlargement-required'])]) expect(await standSmallPhoto(method, other, photo)).toBe(other);
    expect(photo.run).not.toHaveBeenCalled();
    expect(await standSmallPhoto(method, held(['source-enlargement-required']), photo)).toMatchObject({ status: 'needs-check', receipt: { failures: [reason] } });
    expect(photo.run).toHaveBeenCalledOnce();
  });
});
