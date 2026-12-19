import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ImageRow } from './report';
import type { MethodRunRow } from './methodRun';
import { combineReleaseReport, combineReleaseTree, RELEASE_TREE_REPORT } from './release';
import { compareCatalogueReleases } from './catalogueReleaseCompare';
import { catalogueReleaseCompareCommand, RELEASE_COMPARE_TREE_FILE } from './catalogueReleaseCompareCli';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

// release.test.ts's builders, with a byte hash and an output hash per photo (that builder shares one hash across photos).
const sha = (tag: string) => tag.repeat(64).slice(0, 64);
const prepared = (source: string, status: ImageRow['status'], source256: string | null, output = '', reasons: string[] = []) => ({
  sourceImage: source, listingId: source, imageId: source, status, complete: true,
  approvedForRelease: status === 'prepared', sourceSha256: source256 as string,
  outputs: status === 'prepared' ? [{ path: source, sha256: sha(output) }] : [],
  exceptions: reasons.map(reason => ({ reason, blocking: true })),
});
const method = (source: string, status: MethodRunRow['status'], source256: string, output = '', failures: string[] = []): MethodRunRow => ({
  source, status, failures, sourceSha256: source256, originalUnchanged: true,
  outputs: status === 'written' ? [{ path: source + '.png', sha256: sha(output), verified: true }] : [],
});

const A = sha('a'), B = sha('b'), C = sha('c'), D = sha('d'), E = sha('e'), G = sha('9'), H = sha('8'), X = sha('7');
const reportA = () => combineReleaseReport([
  prepared('a.jpg', 'prepared', A, '1'),
  prepared('b.jpg', 'held', B, '', ['vendor-mark-present']),
  prepared('c.jpg', 'held', C, '', ['vendor-mark-present']),
  prepared('d.jpg', 'prepared', D, '4'),
  prepared('g.jpg', 'prepared', G, '5'),
  prepared('h.jpg', 'held', H, '', ['qualification:framing(fill=0.85)']),
  prepared('x.jpg', 'prepared', X, '2'),
  prepared('y.jpg', 'prepared', X, '2'),
], [method('b.jpg', 'needs-check', B, '', ['margin-text']), method('c.jpg', 'written', C, '3'), method('h.jpg', 'needs-check', H)]);
const reportB = (error?: string) => combineReleaseReport([
  prepared('a-2.jpg', 'prepared', A, '1'),
  prepared('b.jpg', 'held', B, '', ['vendor-mark-present']),
  prepared('c.jpg', 'held', C, '', ['vendor-mark-present']),
  prepared('d.jpg', 'prepared', D, '6'),
  prepared('e.jpg', 'prepared', E, '7'),
  prepared('h.jpg', 'held', H, '', ['qualification:framing(fill=0.91)']),
  prepared('x.jpg', 'prepared', X, '2'),
  prepared('z.jpg', 'prepared', X, '2'),
], [method('b.jpg', 'written', B, '8'), method('c.jpg', 'needs-check', C, '', ['margin-text']), method('h.jpg', 'needs-check', H)], error);

const photo = (result: ReturnType<typeof compareCatalogueReleases>, source: string) => result.photos.find(entry => entry.b.source === source)!;

describe('compareCatalogueReleases', () => {
  it('joins two releases by original bytes and classes every pair', () => {
    const result = compareCatalogueReleases(reportA(), reportB());
    expect(result.schema).toBe('catalogue-release-compare-v1');
    expect(result.a).toEqual({ count: 8, released: 6, held: 2, complete: true });
    expect(result.b).toEqual({ count: 8, released: 6, held: 2, complete: true });
    expect(photo(result, 'a-2.jpg')).toMatchObject({ change: 'unchanged', renamed: true, joinedBy: 'bytes', a: { source: 'a.jpg' } });
    expect(photo(result, 'b.jpg').change).toBe('newly-released');
    expect(photo(result, 'c.jpg').change).toBe('newly-held');
    expect(photo(result, 'd.jpg').change).toBe('output-changed');
    expect(photo(result, 'h.jpg')).toMatchObject({ change: 'unchanged',
      reasonDetail: { onlyA: ['qualification:framing(fill=0.85)'], onlyB: ['qualification:framing(fill=0.91)'] } });
    expect(photo(result, 'h.jpg').renamed).toBeUndefined();
    expect(photo(result, 'x.jpg')).toMatchObject({ change: 'unchanged', a: { source: 'x.jpg' } });
    expect(photo(result, 'z.jpg')).toMatchObject({ change: 'unchanged', renamed: true, a: { source: 'y.jpg' } });
    expect(result.onlyInA).toEqual(['g.jpg']);
    expect(result.onlyInB).toEqual(['e.jpg']);
    expect(result.ambiguous).toEqual([]);
    expect(result.counts).toEqual({ 'newly-released': 1, 'newly-held': 1, 'route-changed': 0, 'output-changed': 1,
      'groups-changed': 0, unchanged: 4, renamed: 2, onlyInA: 1, onlyInB: 1, ambiguous: 0 });
    expect(result.photos.map(entry => entry.change)).toEqual(['newly-released', 'newly-held', 'output-changed', 'unchanged', 'unchanged', 'unchanged', 'unchanged']);
    expect(result.photos.filter(entry => entry.change === 'unchanged').map(entry => entry.b.source)).toEqual(['a-2.jpg', 'h.jpg', 'x.jpg', 'z.jpg']);
  });

  it('classes a route swap and a hold-group change', () => {
    const one = combineReleaseReport([prepared('r.jpg', 'prepared', A, '1'), prepared('s.jpg', 'held', B, '', ['vendor-mark-present'])],
      [method('s.jpg', 'needs-check', B)]);
    const two = combineReleaseReport([prepared('r.jpg', 'held', A, '', ['vendor-mark-present']), prepared('s.jpg', 'held', B, '', ['room-scene'])],
      [method('r.jpg', 'written', A, '1'), method('s.jpg', 'needs-check', B)]);
    const result = compareCatalogueReleases(one, two);
    expect(photo(result, 'r.jpg').change).toBe('route-changed');
    expect(photo(result, 's.jpg')).toMatchObject({ change: 'groups-changed', reasonDetail: { onlyA: ['vendor-mark-present'], onlyB: ['room-scene'] } });
  });

  it('sends two leftovers against one to ambiguous', () => {
    const three = combineReleaseReport([prepared('x.jpg', 'prepared', X, '2'), prepared('q.jpg', 'prepared', X, '2'), prepared('y.jpg', 'prepared', X, '2')], []);
    const four = combineReleaseReport([prepared('x.jpg', 'prepared', X, '2'), prepared('z.jpg', 'prepared', X, '2')], []);
    const result = compareCatalogueReleases(three, four);
    expect(result.photos.map(entry => entry.b.source)).toEqual(['x.jpg']);
    expect(result.ambiguous).toEqual([{ sha256: X, a: ['q.jpg', 'y.jpg'], b: ['z.jpg'] }]);
    expect(result.counts).toMatchObject({ ambiguous: 3, onlyInA: 0, onlyInB: 0 });
  });

  it('joins a row with no byte hash only by its source name', () => {
    const one = combineReleaseReport([prepared('n.jpg', 'prepared', null, '1'), prepared('m.jpg', 'prepared', null, '1')], []);
    const two = combineReleaseReport([prepared('n.jpg', 'prepared', null, '1'), prepared('k.jpg', 'prepared', null, '1')], []);
    const result = compareCatalogueReleases(one, two);
    expect(result.photos).toEqual([expect.objectContaining({ change: 'unchanged', joinedBy: 'source', b: expect.objectContaining({ source: 'n.jpg' }) })]);
    expect(result.onlyInA).toEqual(['m.jpg']);
    expect(result.onlyInB).toEqual(['k.jpg']);
  });

  it('refuses a tree report and any other schema', () => {
    const tree = combineReleaseTree([{ folder: '', report: reportA() }], []);
    expect(() => compareCatalogueReleases(tree, reportB())).toThrow(/each folder's report\.json/u);
    expect(() => compareCatalogueReleases(reportA(), { schema: 'campaign-edition-v1' })).toThrow(/catalogue-release-v1/u);
    expect(() => compareCatalogueReleases(reportA(), { ...reportB(), rows: 'no' })).toThrow(/catalogue-release-v1/u);
  });
});

describe('catalogueReleaseCompareCommand', () => {
  async function folder() {
    const root = await mkdtemp(join(tmpdir(), 'release-compare-'));
    roots.push(root);
    return root;
  }
  async function run(argv: string[]) {
    const out: string[] = [];
    const err: string[] = [];
    const code = await catalogueReleaseCompareCommand(argv, line => out.push(line), line => err.push(line));
    return { code, text: out.join('\n'), err: err.join('\n') };
  }

  it('prints usage to stdout on --help and -h', async () => {
    for (const flag of ['--help', '-h']) {
      const result = await run([flag]);
      expect(result.code).toBe(0);
      expect(result.text).toContain('npm run catalogue:compare -- --a PATH --b PATH [--json]');
      expect(result.err).toBe('');
    }
  });

  it('prints a few lines for two report files, and the object with --json', async () => {
    const root = await folder();
    await writeFile(join(root, 'a.json'), JSON.stringify(reportA()));
    await writeFile(join(root, 'b.json'), JSON.stringify(reportB()));
    const plain = await run(['--', '--a', join(root, 'a.json'), '--b', join(root, 'b.json')]);
    expect(plain.code).toBe(0);
    expect(plain.err).toBe('');
    expect(plain.text).toBe([
      'A: 8 photos, 6 released, 2 held.',
      'B: 8 photos, 6 released, 2 held.',
      'Joined by bytes: 7 (2 renamed); by name: 0; only in A: 1; only in B: 1; ambiguous: 0.',
      '  newly-released: 1',
      '  newly-held: 1',
      '  output-changed: 1',
      '  unchanged: 4',
    ].join('\n'));
    const json = await run(['--a=' + join(root, 'a.json'), '--b=' + join(root, 'b.json'), '--json']);
    expect(json.code).toBe(0);
    expect(json.err).toBe('');
    expect(JSON.parse(json.text)).toEqual(compareCatalogueReleases(reportA(), reportB()));
  });

  it('reads a flat release folder, names an incomplete side first, and refuses a tree folder', async () => {
    const root = await folder();
    await writeFile(join(root, 'a.json'), JSON.stringify(reportA()));
    const flat = join(root, 'flat');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(flat);
    await writeFile(join(flat, 'report.json'), JSON.stringify(reportB('Release in progress.')));
    const incomplete = await run(['--a', join(root, 'a.json'), '--b', flat]);
    expect(incomplete.code).toBe(0);
    expect(incomplete.err).toBe('');
    expect(incomplete.text.split('\n')[0]).toMatch(/^INCOMPLETE: B /u);
    expect(incomplete.text.split('\n')[2]).toBe('B: 8 photos, 6 released, 2 held (incomplete).');
    expect(RELEASE_COMPARE_TREE_FILE).toBe(RELEASE_TREE_REPORT);
    await writeFile(join(flat, RELEASE_TREE_REPORT), '{}');
    const tree = await run(['--a', join(root, 'a.json'), '--b', flat]);
    expect(tree.code).toBe(1);
    expect(tree.text).toBe('');
    expect(tree.err).toMatch(/each folder's report\.json/u);
  });

  it('exits 1 on invalid input and sends refusals to stderr with empty stdout', async () => {
    const root = await folder();
    await writeFile(join(root, 'a.json'), JSON.stringify(reportA()));
    const missingB = await run(['--a', join(root, 'a.json')]);
    expect(missingB.code).toBe(1);
    expect(missingB.text).toBe('');
    expect(missingB.err).toContain('Catalogue release compare refused:');
    const missingFile = await run(['--a', join(root, 'a.json'), '--b', join(root, 'missing.json')]);
    expect(missingFile.code).toBe(1);
    expect(missingFile.text).toBe('');
    expect(missingFile.err).toContain('Catalogue release compare refused:');
    const held = await run(['--a', join(root, 'a.json'), '--b', join(root, 'holdout', 'report.json')]);
    expect(held).toMatchObject({ code: 1, text: '' });
    expect(held.err).toMatch(/held-out/u);
    await writeFile(join(root, 'bad.json'), 'not json');
    const bad = await run(['--a', join(root, 'a.json'), '--b', join(root, 'bad.json')]);
    expect(bad.code).toBe(1);
    expect(bad.text).toBe('');
    expect(bad.err).toContain('Catalogue release compare refused:');
  });
});
