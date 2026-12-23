import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { packageCatalogueRelease } from './cataloguePackage';
import { hash } from './identity';
import type { MethodRunOptions, MethodRunRow } from './methodRun';
import { secondOutlineForMethodRun } from './methodSecondOutline';
import { runCatalogueRelease } from './release';
import { recordReleaseDecisions } from './releaseDecisions';
import { outlineFailed, runSecondOutline, secondOutlineModels, type SecondOutlineModel } from './secondOutline';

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
  const method = vi.fn(async (options: MethodRunOptions): Promise<MethodRunRow[]> => Promise.all(options.sources!.map(async source => {
    const held = row(source, ['not-separated'], 'smooth-backdrop', { sourceSha256: sha.get(source)! });
    if (!options.mattes) return held;
    if (source === 'c.png') return { ...held, failures: ['supplied-matte: split-subject'] };
    return { ...held, status: 'written', failures: [], outputs: [{ ...await picture(options.out, source, 'second ' + source), verified: true }] };
  })));
  return { root, input, out, prepare, method, photo, sha };
}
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
    expect(await readFile(join(out, draft!.outputs[0]!.path), 'utf8')).toBe('second b.png');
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
    await recordReleaseDecisions(out, [{ source: 'b.png', decision: 'accept', sourceSha256: report.rows[1]!.sourceSha256, pictures: report.rows[1]!.draft!.outputs.map(item => item.sha256), decidedAt: '2026-01-01T00:00:00.000Z' }]);
    expect(await packageCatalogueRelease({ release: out, dir: join(root, 'two') })).toMatchObject({ packagedPhotos: 2, byRoute: { prepare: 1, 'second-outline': 1 } });
  });

  it('never replaces a draft a person has accepted', async () => {
    const { input, out, prepare, method } = await shop(), { model } = maker(); quiet();
    const plain = await runCatalogueRelease({ input, out }, { prepare, method });
    await recordReleaseDecisions(out, [{ source: 'b.png', decision: 'accept', sourceSha256: plain.rows[1]!.sourceSha256, pictures: plain.rows[1]!.draft!.outputs.map(item => item.sha256), decidedAt: '2026-01-01T00:00:00.000Z' }]);
    const report = await runCatalogueRelease({ input, out }, { prepare, method, secondOutlines: async () => [model] });
    expect(report.rows[1]!.draft).toEqual(plain.rows[1]!.draft);
    expect(report.secondOutline?.photos.map(photo => photo.source)).toEqual(['c.png']);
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
    await photo('c.png', 80);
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
  it('asks IS-Net only where a busy reading or a person mask closed it, and never when the object model is off', async () => {
    const env = { GIMPSHOP_ENGINE_SETTINGS: join((await shop()).root, 'none.json') }, [model, ...rest] = await secondOutlineModels(env);
    expect([model!.name, rest]).toEqual(['is-net', []]);
    expect([row('a', ['not-separated'], 'busy-scene'), row('a', ['person-or-animal'], 'local-object-model'), row('a', ['not-separated'], 'smooth-backdrop'),
      row('a', ['cropped-at-source-frame'], 'busy-scene'), row('a', ['person-or-animal'], 'busy-scene', { outputs: [{ path: 'x.png', sha256: 'b', verified: true }] })]
      .map(item => model!.asks(item))).toEqual([true, true, false, false, false]);
  });
  it('a saved-Look run lists its pictures beside the receipt, and does nothing when outlines were supplied', async () => {
    const { input, out, method, sha } = await shop(), { model } = maker(); quiet(); await mkdir(out);
    const rows = [row('b.png', ['not-separated'], 'contrast', { sourceSha256: sha.get('b.png')! })];
    const run = async (options: MethodRunOptions) => ({ rows: await method(options) }), options = { method: {}, input, out };
    expect(await secondOutlineForMethodRun({ ...options, mattes: '/m' }, { methodDigest: 'd', rows }, { models: [model], runMethod: run })).toBeNull();
    expect(await secondOutlineForMethodRun(options, { methodDigest: 'd', rows }, { models: [model], runMethod: run })).toMatchObject({ asked: 1, shown: 1 });
    const report = JSON.parse(await readFile(join(out, 'second-outline.json'), 'utf8')) as { verdict: string; pictures: { outputs: { path: string }[] }[] };
    expect(report.verdict).toBe('look');
    expect(await readFile(join(out, report.pictures[0]!.outputs[0]!.path), 'utf8')).toBe('second b.png');
    await secondOutlineForMethodRun(options, { methodDigest: 'd', rows: [] }, { models: [model], runMethod: run });
    expect(await readdir(out)).not.toContain('second-outline.json');
  });
});
