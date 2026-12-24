import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';
import { batchLock } from './batchJournal';
import { packageCatalogueRelease } from './cataloguePackage';
import { hash } from './identity';
import { packageMethodCatalogue } from './methodPackage';
import { exportMethodReviewProject } from './methodReviewProject';
import { runMethodFiles, type MethodRunOptions, type MethodRunRow } from './methodRun';
import { secondOutlineForMethodRun } from './methodSecondOutline';
import { executeMethodWork } from './methodWorker';
import { combineReleaseTree, releaseTreeSummaryText, runCatalogueRelease } from './release';
import { recordReleaseDecisions } from './releaseDecisions';
import { acceptedSecondOutlines, outlineFailed, runSecondOutline, SECOND_OUTLINE_HOLD, SECOND_OUTLINE_NOTE, secondOutlineModels, type SecondOutlineModel } from './secondOutline';

const roots: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

const row = (source: string, failures: string[], route: string | null = 'smooth-backdrop', more: Partial<MethodRunRow> = {}): MethodRunRow => ({
  source, status: 'needs-check', failures, sourceSha256: 'a'.repeat(64), originalUnchanged: true, outputs: [],
  ...(route ? { execution: { subjectAdmission: { route } } } : {}), ...more });

const NAMES = ['a.png', 'b.png', 'c.png'];
/** `a` is released by Prepare. `b` and `c` are held by both stages, without an outline; Prepare left a draft of each. */
async function shop() {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/second-outline-test-')); roots.push(root);
  const input = join(root, 'input'), out = join(root, 'out');
  await mkdir(input);
  const sha = new Map<string, string>();
  const photo = async (name: string, shade: number) => {
    const bytes = encodeRgba8Png({ width: 3, height: 2, data: new Uint8Array(24).fill(255).map((v, i) => i % 4 === 0 ? shade : v) });
    await writeFile(join(input, name), bytes); sha.set(name, hash(bytes));
  };
  for (const [i, name] of NAMES.entries()) await photo(name, 40 * i);
  const picture = async (folder: string, name: string, text: string) => {
    await mkdir(folder, { recursive: true }); await writeFile(join(folder, name), text);
    return { path: name, sha256: hash(text) };
  };
  const prepare = vi.fn(async () => Promise.all(NAMES.map(async name => ({
    sourceImage: name, listingId: name, imageId: name, status: name === 'a.png' ? 'prepared' as const : 'held' as const, complete: true, approvedForRelease: name === 'a.png',
    sourceSha256: sha.get(name)!, outputs: [await picture(join(out, 'prepared'), name, 'prepared ' + name)],
    exceptions: name === 'a.png' ? [] : [{ reason: 'segmentation:fail', blocking: true }] }))));
  /** With an outline Method finishes `b` and refuses `c`; without one it finishes neither. */
  const method = vi.fn(async (options: MethodRunOptions): Promise<MethodRunRow[]> => Promise.all(options.sources!.map(async (source): Promise<MethodRunRow> => {
    const held = row(source, ['not-separated'], 'smooth-backdrop', { sourceSha256: sha.get(source)! });
    if (!options.mattes) return held;
    if (source === 'c.png') return { ...held, failures: ['supplied-matte: split-subject'] };
    // As Method does when it makes drafts only: a photo that passes is held for the reason it was given.
    return { ...held, failures: [options.draftsOnly!], outputs: [{ ...await picture(options.out, source, `second ${options.mattes.split('/').at(-2)} ${source}`), verified: true }] };
  })).then(async rows => { if (options.mattes) await mkdir(options.out, { recursive: true }).then(() => writeFile(join(options.out, 'receipt.json'), JSON.stringify({ rows }))); return rows; }));
  return { root, input, out, prepare, method, photo, sha };
}
const accept = (row: { source: string; sourceSha256: string | null; draft?: { outputs: { sha256: string }[] } }) =>
  ({ source: row.source, decision: 'accept' as const, sourceSha256: row.sourceSha256, pictures: row.draft!.outputs.map(item => item.sha256), decidedAt: '2026-01-01T00:00:00.000Z' });
const maker = (over: Partial<SecondOutlineModel> = {}) => {
  const outline = vi.fn(async ({ width, height }: { width: number; height: number }) => ({ alpha: new Uint8Array(width * height).fill(7) }));
  const close = vi.fn(async () => {}), open = vi.fn(async () => ({ runtime: 'test 1', outline, close }));
  return { outline, close, open, model: { name: 'test-model', identity: 'test-model:1', asks: outlineFailed, open, ...over } satisfies SecondOutlineModel };
};
const quiet = () => { const lines: string[] = []; vi.spyOn(console, 'error').mockImplementation(line => { lines.push(String(line)); }); return lines; };

describe('which photos get a second outline', () => {
  it('asks only for a photo Method could not outline, has no picture of, and holds for nothing else', () => {
    for (const failures of [['not-separated'], ['no-subject; model-unsure'], ['mask covers 0.0012 of the frame (< 0.002)'], ['person-or-animal'], ['more-than-one-product']]) {
      expect(outlineFailed(row('a', failures)), failures.join()).toBe(true);
    }
    expect(outlineFailed(row('a', ['not-separated'], 'busy-scene', { holdReason: 'room-scene:lifestyle-source' }))).toBe(true);
    for (const held of [row('a', ['cropped-at-source-frame']), row('a', ['not-separated', 'overlay-text']), row('a', ['more-than-one-product'], 'plain-background'),
      row('a', ['not-separated'], 'source-alpha'), row('a', ['not-separated'], 'mark-evidence'), row('a', ['not-separated'], null), row('a', []),
      row('a', ['local-object-model-unavailable']), row('a', ['not-separated'], 'contrast', { sourceSha256: null }),
      row('a', ['not-separated'], 'contrast', { outputs: [{ path: 'x.png', sha256: 'b', verified: true }] }), row('a', [], 'contrast', { status: 'written' })]) {
      expect(outlineFailed(held), JSON.stringify(held)).toBe(false);
    }
  });
});

describe('a second outline in a release', () => {
  it('shows a picture of a held photo and releases nothing: the photo stays held with its reasons and says what was not checked', async () => {
    const { input, out, prepare, method } = await shop(), { model, close, outline } = maker(), lines = quiet();
    const plain = await runCatalogueRelease({ input, out }, { prepare, method });
    await rm(out, { recursive: true });
    const report = await runCatalogueRelease({ input, out }, { prepare, method, secondOutlines: async () => [model] });
    const [a, b, c] = report.rows;
    expect([a, c]).toEqual([plain.rows[0], plain.rows[2]]);
    const { draft, secondOutline, ...same } = b!, { draft: before, ...was } = plain.rows[1]!;
    expect(same).toEqual(was);
    expect(before?.stage).toBe('prepare');
    expect(b).toMatchObject({ status: 'held', route: null, outputs: [], draft: { stage: 'second-outline' } });
    expect(secondOutline).toMatchObject({ model: 'test-model', note: expect.stringContaining('Nothing has checked') });
    expect(await readFile(join(out, draft!.outputs[0]!.path), 'utf8')).toMatch(/^second \w+ b\.png$/u);
    expect({ ...report, rows: 0, secondOutline: 0 }).toEqual({ ...plain, rows: 0, secondOutline: 0 });
    expect(report.secondOutline).toMatchObject({ asked: 2, shown: 1, photos: [{ source: 'b.png', status: 'shown' }, { source: 'c.png', status: 'not-used', reason: 'supplied-matte: split-subject' }] });
    // The second pass gets the outline at the photo's size, by the photo's digest, after the model has gone.
    const second = method.mock.calls.at(-1)![0];
    expect(second.sources).toEqual(['b.png', 'c.png']);
    const files = await readdir(second.mattes!);
    const png = PNG.sync.read(await readFile(join(second.mattes!, files[0]!)));
    expect([files.length, png.width, png.height, ...png.data.slice(0, 4)]).toEqual([2, 3, 2, 7, 7, 7, 255]);
    expect(outline).toHaveBeenCalledTimes(2); expect(close).toHaveBeenCalledTimes(1);
    expect(lines.filter(line => line.startsWith('Second outline'))).toHaveLength(3);
  });

  it('packages such a picture only after a person accepts it', async () => {
    const { root, input, out, prepare, method } = await shop(), { model } = maker(); quiet();
    const report = await runCatalogueRelease({ input, out }, { prepare, method, secondOutlines: async () => [model] });
    const before = await packageCatalogueRelease({ release: out, dir: join(root, 'one') });
    expect(before).toMatchObject({ packagedPhotos: 1, byRoute: { prepare: 1, method: 0, outline: 0 } });
    expect(before.byRoute).not.toHaveProperty('second-outline');
    await recordReleaseDecisions(out, [accept(report.rows[1]!)]);
    expect(await packageCatalogueRelease({ release: out, dir: join(root, 'two') })).toMatchObject({ packagedPhotos: 2, byRoute: { prepare: 1, 'second-outline': 1 } });
  });

  it('never replaces a draft a person has accepted', async () => {
    const { input, out, prepare, method } = await shop(), { model } = maker(); quiet();
    const plain = await runCatalogueRelease({ input, out }, { prepare, method });
    await recordReleaseDecisions(out, [accept(plain.rows[1]!)]);
    const report = await runCatalogueRelease({ input, out }, { prepare, method, secondOutlines: async () => [model] });
    expect(report.rows[1]!.draft).toEqual(plain.rows[1]!.draft);
    expect(report.secondOutline?.photos.map(photo => photo.source)).toEqual(['c.png']);
  });

  it('keeps an accepted second outline when the model changes or is removed, and drops it for another photo', async () => {
    const { root, input, out, prepare, method, photo } = await shop(), first = maker(), other = maker({ name: 'other', identity: 'other:1' }); quiet();
    const base = { prepare, method, engine: async () => 'engine' };
    const packaged = async (dir: string) => (await packageCatalogueRelease({ release: out, dir: join(root, dir) })).packagedPhotos;
    const { draft, ...shown } = (await runCatalogueRelease({ input, out }, { ...base, secondOutlines: async () => [first.model] })).rows[1]!;
    await recordReleaseDecisions(out, [accept({ ...shown, draft: draft! })]);
    const changed = await runCatalogueRelease({ input, out }, { ...base, secondOutlines: async () => [other.model] });
    expect(changed.rows[1]).toEqual({ ...shown, draft });
    expect(changed.secondOutline).toMatchObject({ asked: 1, shown: 0, kept: 1, photos: [{ source: 'b.png', model: 'test-model', status: 'kept' }, { source: 'c.png', model: 'other', status: 'not-used' }] });
    expect(await packaged('one')).toBe(2);
    const without = await runCatalogueRelease({ input, out }, base);
    expect(without.rows[1]).toEqual({ ...shown, draft });
    expect(await packaged('two')).toBe(2);
    // By its bytes: the photo may have another name by now.
    expect([...await acceptedSecondOutlines(out, [{ source: 'renamed.png', sourceSha256: shown.sourceSha256 }], () => true)].map(([source, { model }]) => [source, model])).toEqual([['renamed.png', 'test-model']]);
    // While the answers cannot be read nothing counts as finished, so the picture is back as soon as they can be.
    const answers = await readFile(join(out, 'review-decisions.json')); await writeFile(join(out, 'review-decisions.json'), '{');
    await photo('c.png', 99); await runCatalogueRelease({ input, out }, base);
    await writeFile(join(out, 'review-decisions.json'), answers);
    expect((await runCatalogueRelease({ input, out }, base)).rows[1]!.draft).toEqual(draft);
    await photo('b.png', 77);
    const replaced = await runCatalogueRelease({ input, out }, base);
    expect(replaced.rows[1]!.draft?.stage).toBe('prepare'); expect(replaced).not.toHaveProperty('secondOutline');
  });

  it('leaves a picture that Prepare could cut out and held for something else', async () => {
    const { input, out, prepare, method } = await shop(), { model } = maker(); quiet();
    const marked = async () => (await prepare()).map(item => item.sourceImage !== 'b.png' ? item : { ...item, exceptions: [{ reason: 'source-mark-check-unavailable', blocking: true }] });
    const report = await runCatalogueRelease({ input, out }, { prepare: marked, method, secondOutlines: async () => [model] });
    expect(report.rows[1]!.draft?.stage).toBe('prepare');
    expect(report.secondOutline?.photos.map(item => item.source)).toEqual(['c.png']);
  });

  it('leaves a held picture made from a paid outline, tries the photos that got none, and still keeps an accepted second outline', async () => {
    const { input, out, prepare, method } = await shop(), { model } = maker(); quiet();
    const summary = { model: 'm', revision: 'r', eligible: 2, sent: 2, admitted: 2, refused: 0, failed: 0, cached: 0, notSent: 0,
      spend: { capMicros: 1, reservePerPhotoMicros: 1, thisRunMicros: 1, ledgerMicros: 1 }, photos: [] };
    const paid = { prepare, outline: async () => ({ summary, mattes: '/paid/outlines', admittedSources: ['b.png', 'c.png'] }), secondOutlines: async () => [model],
      method: async (options: MethodRunOptions) => (await method(options)).map(item => options.mattes === '/paid/outlines' ? { ...item, failures: ['halo'] } : item) };
    const report = await runCatalogueRelease({ input, out, paidOutlineCapMicros: 1 }, paid);
    expect(report.rows[1]).toMatchObject({ status: 'held', draft: { stage: 'outline', outputs: [{ path: 'outline/method/b.png' }] } });
    expect(report.rows[1]).not.toHaveProperty('secondOutline');
    expect(report.secondOutline?.photos.map(item => item.source)).toEqual(['c.png']);
    await rm(out, { recursive: true });
    // One that passed Method's checks is a held draft too: it stays, and the row names only the paid outline.
    const passed = await runCatalogueRelease({ input, out, paidOutlineCapMicros: 1 }, { ...paid,
      method: async options => (await paid.method(options)).map(item => item.failures[0] === 'halo' && item.outputs.length ? { ...item, status: 'written', failures: [] } : item) });
    expect(passed.rows[1]).toMatchObject({ status: 'held', paidOutline: true, draft: { stage: 'outline' } });
    expect(passed.rows[1]).not.toHaveProperty('secondOutline');
    expect(passed.secondOutline?.photos.map(item => item.source)).toEqual(['c.png']);
    await rm(out, { recursive: true });
    const { draft, ...shown } = (await runCatalogueRelease({ input, out }, { prepare, method, secondOutlines: async () => [model] })).rows[1]!;
    await recordReleaseDecisions(out, [accept({ ...shown, draft: draft! })]);
    const kept = (await runCatalogueRelease({ input, out, paidOutlineCapMicros: 1 }, paid)).rows[1]!;
    expect(kept).toMatchObject({ draft, secondOutline: shown.secondOutline }); expect(kept).not.toHaveProperty('paidOutline');
  });

  it('drops an accepted second outline whose picture was damaged', async () => {
    const { input, out, prepare, method } = await shop(), { model } = maker(); quiet();
    const { draft, ...shown } = (await runCatalogueRelease({ input, out }, { prepare, method, secondOutlines: async () => [model] })).rows[1]!;
    await recordReleaseDecisions(out, [accept({ ...shown, draft: draft! })]);
    expect((await runCatalogueRelease({ input, out }, { prepare, method })).rows[1]!.draft).toEqual(draft);
    await writeFile(join(out, draft!.outputs[0]!.path), 'damaged');
    const report = await runCatalogueRelease({ input, out }, { prepare, method });
    expect(report.rows[1]!.draft?.stage).toBe('prepare'); expect(report).not.toHaveProperty('secondOutline');
  });

  it('names second outlines, and once a model that could not run, in the summary of a recursive release', async () => {
    const { root, input, prepare, method } = await shop(), { model } = maker(), broken = maker({ name: 'broken', identity: 'broken', open: async () => { throw new Error('no memory'); } }); quiet();
    const flat = await runCatalogueRelease({ input, out: join(root, 'flat') }, { prepare, method, secondOutlines: async () => [broken.model, model] });
    const text = (folders: (typeof flat)[]) => releaseTreeSummaryText(combineReleaseTree(folders.map((report, i) => ({ folder: `f${i}`, report })), []), 'x');
    expect(text([flat, flat])).toContain('second outline: 4 photo(s) tried, 2 with a picture to look at; broken could not finish (no memory).');
    const { secondOutline: _none, ...plain } = flat;
    expect(text([plain])).not.toContain('second outline');
  });

  it('tries a model that failed again next time, also when another one answered', async () => {
    const { input, out, prepare, method } = await shop(), next = maker({ name: 'next', identity: 'next' }), fixed = maker({ identity: 'first' }); quiet();
    const broken = maker({ identity: 'first', open: async () => { throw new Error('no memory'); } });
    const base = { prepare, method, engine: async () => 'engine' };
    await runCatalogueRelease({ input, out }, { ...base, secondOutlines: async () => [broken.model, next.model] });
    await runCatalogueRelease({ input, out }, { ...base, secondOutlines: async () => [fixed.model, next.model] });
    expect(fixed.open).toHaveBeenCalledTimes(1);
  });

  it('runs only the second try when a model is set up after a finished release, reuses its outlines, and goes back without it', async () => {
    const { input, out, prepare, method, photo } = await shop(), { model, outline } = maker(); quiet();
    const base = { prepare, method, engine: async () => 'engine' };
    // Method's first pass is kept through its journal, which these stand-ins do not write: count the second passes only.
    const seconds = () => method.mock.calls.filter(([options]) => options.mattes).length;
    const plain = await runCatalogueRelease({ input, out }, base);
    const first = await runCatalogueRelease({ input, out }, { ...base, secondOutlines: async () => [model] });
    expect(first.secondOutline?.shown).toBe(1); expect(seconds()).toBe(1);
    const calls = prepare.mock.calls.length;
    expect(await runCatalogueRelease({ input, out }, { ...base, secondOutlines: async () => [model] })).toEqual(first);
    expect([prepare.mock.calls.length, seconds()]).toEqual([calls, 1]);
    // Another photo in the folder: a new second pass beside the old one, with the outlines already made.
    await photo('c.png', 99);
    const changed = await runCatalogueRelease({ input, out }, { ...base, secondOutlines: async () => [model] });
    expect(changed.secondOutline?.shown).toBe(1); expect(outline).toHaveBeenCalledTimes(3);
    // A saved outline that is not the one on record is made again.
    const place = join(out, 'second-outline', (await readdir(join(out, 'second-outline')))[0]!, 'outlines');
    for (const name of await readdir(place)) await writeFile(join(place, name), 'damaged');
    await photo('a.png', 5); await runCatalogueRelease({ input, out }, { ...base, secondOutlines: async () => [model] });
    expect(outline).toHaveBeenCalledTimes(5);
    await photo('a.png', 0); await photo('c.png', 80);
    expect(await runCatalogueRelease({ input, out }, base)).toEqual(plain);
  });

  it('finishes as before when the model cannot run, says why once, and tries again next time', async () => {
    const { input, out, prepare, method } = await shop(), lines = quiet();
    const plain = await runCatalogueRelease({ input, out }, { prepare, method });
    await rm(out, { recursive: true });
    const broken = maker({ open: async () => { throw new Error('outline-weights was not found'); } });
    const base = { prepare, method, engine: async () => 'engine' };
    const report = await runCatalogueRelease({ input, out }, { ...base, secondOutlines: async () => [broken.model] });
    expect({ ...report, secondOutline: 0 }).toEqual({ ...plain, secondOutline: 0 });
    expect(report.secondOutline).toMatchObject({ asked: 2, shown: 0, models: [{ unavailable: 'outline-weights was not found' }], photos: [{ status: 'failed' }, { status: 'failed' }] });
    expect(lines.filter(line => line.includes('was not found'))).toHaveLength(1);
    const fixed = maker();
    expect((await runCatalogueRelease({ input, out }, { ...base, secondOutlines: async () => [fixed.model] })).secondOutline?.shown).toBe(1);
  });
});

describe('second outline runs', () => {
  it('goes on after one failure, stops the model after two in a row, and gives the rest to the next model', async () => {
    const { input, out, method, sha } = await shop(); await mkdir(out);
    const failing = maker({ name: 'first', identity: 'first' });
    failing.outline.mockRejectedValue(new Error('the outline model stopped'));
    const next = maker({ name: 'next', identity: 'next' });
    const outcome = await runSecondOutline({ input, out, models: [failing.model, next.model], binding: 1, method: part => method({ ...part, method: {}, input }),
      rows: NAMES.map(name => row(name, ['not-separated'], 'contrast', { sourceSha256: sha.get(name)! })) });
    expect(failing.outline).toHaveBeenCalledTimes(2); expect(failing.close).toHaveBeenCalledTimes(2);
    expect(outcome?.summary.models).toMatchObject([{ name: 'first', shown: 0, unavailable: 'the outline model stopped' }, { name: 'next', shown: 2 }]);
  });
  it('is off unless both settings are there, and a half setting is a reason, not a crash', async () => {
    const { root } = await shop(), file = join(root, 'engine.json');
    const env = { GIMPSHOP_ENGINE_SETTINGS: file, GIMPSHOP_LOCAL_OBJECT_MODEL: 'off' };
    expect(await secondOutlineModels(env)).toEqual([]);
    await writeFile(file, '{"outline-python":"/p"}');
    const [model] = await secondOutlineModels(env);
    await expect(model!.open()).rejects.toThrow('set together');
  });
  it('a saved-Look run lists its pictures beside the receipt, and does nothing when outlines were supplied', async () => {
    const { input, out, method, sha } = await shop(), { model } = maker(); quiet(); await mkdir(out); await writeFile(join(out, 'run.json'), 'one');
    const rows = [row('b.png', ['not-separated'], 'contrast', { sourceSha256: sha.get('b.png')! })];
    const run = async (options: MethodRunOptions) => ({ rows: await method(options) }), options = { method: {}, input, out };
    expect(await secondOutlineForMethodRun({ ...options, mattes: '/m' }, { rows }, { models: [model], runMethod: run })).toBeNull();
    expect(await secondOutlineForMethodRun(options, { rows }, { models: [model], runMethod: run })).toMatchObject({ asked: 1, shown: 1 });
    const report = JSON.parse(await readFile(join(out, 'second-outline.json'), 'utf8')) as { verdict: string; pictures: { outputs: { path: string }[] }[] };
    expect(report.verdict).toBe('look');
    expect(await readFile(join(out, report.pictures[0]!.outputs[0]!.path), 'utf8')).toMatch(/^second \w+ b\.png$/u);
    // Anything the run itself compares before it goes on is in run.json: another one gets another folder.
    await writeFile(join(out, 'run.json'), 'two');
    await secondOutlineForMethodRun(options, { rows }, { models: [model], runMethod: run });
    expect(new Set(method.mock.calls.map(([call]) => call.out)).size).toBe(2);
    await secondOutlineForMethodRun(options, { rows: [] }, { models: [model], runMethod: run });
    expect((await readdir(out)).sort()).toEqual(['run.json', 'second-outline']);
  });
  it('never ends a finished saved-Look run with an error, and stays out of a folder another run has taken', async () => {
    const { input, out, method } = await shop(), { model, open } = maker(); quiet(); await mkdir(out);
    const rows = [row('b.png', ['not-separated'], 'contrast')], run = async (options: MethodRunOptions) => ({ rows: await method(options) });
    expect((await secondOutlineForMethodRun({ method: {}, input, out }, { rows }, { models: [model], runMethod: run }))?.line).toContain('The run itself is finished');
    await writeFile(join(out, 'run.json'), 'one');
    const unlock = await batchLock(out);
    expect((await secondOutlineForMethodRun({ method: {}, input, out }, { rows }, { models: [model], runMethod: run }))?.line).toContain('locked by another run');
    await unlock(); expect(open).not.toHaveBeenCalled();
  });
  it('its own Method folder, read alone, is all held: nothing in it passes, packages or continues as an ordinary run', async () => {
    const { root } = await shop(), input = join(root, 'photos'), pixels = localMethodPixels();
    await mkdir(input); await writeFile(join(input, 'photo.png'), encodeRgba8Png({ ...pixels, data: pixels.rgba }));
    const shared = { input, method: await localMethodFixture(), execute: executeMethodWork, brandMarks: 'off' }, out = join(root, 'drafts');
    const plain = await runMethodFiles({ ...shared, out: join(root, 'plain') });
    const held = await runMethodFiles({ ...shared, out, draftsOnly: SECOND_OUTLINE_HOLD });
    expect(plain).toMatchObject({ written: 1, rows: [{ verdict: 'pass' }] });
    expect(held).toMatchObject({ written: 0, needsCheck: 1, rows: [{ status: 'needs-check', verdict: 'held', reason: SECOND_OUTLINE_NOTE, failures: [SECOND_OUTLINE_HOLD] }] });
    expect(held.rows[0]!.outputs.map(({ path, sha256 }) => [path, sha256])).toEqual(plain.rows[0]!.outputs.map(({ path, sha256 }) => [join('needs-check', path), sha256]));
    expect(await runMethodFiles({ ...shared, out, draftsOnly: SECOND_OUTLINE_HOLD, resume: true })).toEqual(held);
    const skuMap = join(root, 'sku.json'); await writeFile(skuMap, '{"photo.png":"ONE"}');
    await expect(packageMethodCatalogue({ input, out, file: join(root, 'x.zip'), skuMap })).rejects.toThrow('no written photos');
    expect(await exportMethodReviewProject({ input, out, file: join(root, 'x.gimpshoproj'), name: 'x' })).toMatchObject({ written: 0, photos: [{ kind: 'draft' }] });
    await expect(runMethodFiles({ ...shared, out, resume: true })).rejects.toThrow('drafts only');
  });
});
