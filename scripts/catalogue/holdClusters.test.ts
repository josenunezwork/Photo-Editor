import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ImageRow } from './report';
import type { MethodRunRow } from './methodRun';
import { combineReleaseReport, combineReleaseTree } from './release';
import { holdClusters, holdClustersForTree } from './holdClusters';
import { holdClustersCommand } from './holdClustersCli';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
// The row shapes of release.test.ts, restated: every Prepare reason is a blocking exception.
const prepared = (source: string, status: ImageRow['status'], reasons: string[] = []) => ({
  sourceImage: source, listingId: source, imageId: source, status, complete: true,
  approvedForRelease: status === 'prepared', sourceSha256: 'a'.repeat(64),
  outputs: status === 'prepared' ? [{ path: source, sha256: 'b'.repeat(64) }] : [],
  exceptions: reasons.map(reason => ({ reason, blocking: true })),
});
const method = (source: string, status: MethodRunRow['status'], failures: string[] = [], execution?: unknown): MethodRunRow => ({
  source, status, failures, execution, sourceSha256: 'a'.repeat(64), originalUnchanged: true,
  outputs: status === 'written' ? [{ path: source + '.png', sha256: 'c'.repeat(64), verified: true }] : [],
});

const sixPhotos = () => combineReleaseReport([
  prepared('a.jpg', 'prepared'),
  prepared('b.jpg', 'held', ['vendor-mark-present']),
  prepared('c.jpg', 'held', ['vendor-mark-present', 'qualification:framing(fill=0.85)']),
  prepared('d.jpg', 'held', ['segmentation:fail']),
  prepared('e.jpg', 'error', ['Unable to decode image "source.jpg".']),
  prepared('f.jpg', 'held', ['qualification:enlargement(needs=1.60x)']),
], [
  method('b.jpg', 'needs-check', ['margin-text']),
  method('c.jpg', 'needs-check', ['margin-text']),
  method('d.jpg', 'needs-check'),
  method('f.jpg', 'needs-check', ['source-enlargement-required'], { requiredEnlargement: 1.6 }),
]);

async function folderWith(files: Record<string, unknown>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'hold-clusters-'));
  roots.push(root);
  for (const [name, value] of Object.entries(files)) {
    const file = join(root, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(value));
  }
  return root;
}
async function run(argv: string[]) {
  let out = '';
  let err = '';
  const code = await holdClustersCommand(argv, { out: text => { out += text; }, err: text => { err += text; } });
  return { code, out, err };
}

describe('hold clusters over a release report', () => {
  it('pins main: hold groups count a photo once per group, so they overlap', () => {
    const report = sixPhotos();
    expect(report.held).toBe(5);
    expect(report.holdGroups.reduce((sum, group) => sum + group.count, 0)).toBeGreaterThan(report.held);
    const groupOf = (reason: string) => report.holdGroups.find(group => group.reason === reason)?.photos ?? [];
    expect(groupOf('vendor-mark-present')).toContain('b.jpg');
    expect(groupOf('margin-text')).toContain('b.jpg');
  });

  it('counts each held photo once, by the last stage that held it', () => {
    const result = holdClusters(sixPhotos());
    expect(result).toEqual({ schema: 'catalogue-hold-clusters-v1', complete: true, count: 6, held: 5, clusters: [
      { groups: ['margin-text'], count: 2, photos: ['b.jpg', 'c.jpg'] },
      { groups: ['segmentation:fail'], count: 1, photos: ['d.jpg'] },
      { groups: ['source-too-small'], count: 1, photos: ['f.jpg'] },
      { groups: ['source-unreadable'], count: 1, photos: ['e.jpg'] },
    ] });
    const photos = result.clusters.flatMap(cluster => cluster.photos);
    expect(result.clusters.reduce((sum, cluster) => sum + cluster.count, 0)).toBe(result.held);
    expect(new Set(photos).size).toBe(photos.length);
  });

  it('puts every photo of an unfinished run in one run-incomplete cluster', async () => {
    const report = combineReleaseReport([prepared('a.jpg', 'prepared'), prepared('b.jpg', 'held', ['vendor-mark-present']),
      prepared('c.jpg', 'held', ['segmentation:fail'])], [], 'Release in progress.');
    const result = holdClusters(report);
    expect(result.complete).toBe(false);
    expect(result.clusters).toEqual([{ groups: ['run-incomplete'], count: 2, photos: ['b.jpg', 'c.jpg'] }]);
    const { code, out } = await run(['--report', join(await folderWith({ 'report.json': report }), 'report.json')]);
    expect(code).toBe(0);
    expect(out.split('\n')[0]).toBe('INCOMPLETE report (the run did not finish): held 2 of 3 photos, each counted once by the last stage that held it:');
    expect(out).toContain('  2: run-incomplete');
  });

  it('gives no clusters when every photo was released', () => {
    const result = holdClusters(combineReleaseReport([prepared('a.jpg', 'prepared'), prepared('b.jpg', 'held', ['mark'])], [method('b.jpg', 'written')]));
    expect(result).toMatchObject({ complete: true, count: 2, held: 0, clusters: [] });
  });

  it('refuses bare tree objects, older rows, missing folder reports, and a cluster outside the photo\'s own groups', async () => {
    const tree = { schema: 'catalogue-release-tree-v1', folders: [{ folder: '.', report: 'report.json' }, { folder: 'x', report: 'x/report.json' }] };
    expect(() => holdClusters(tree)).toThrow('Run it on each folder\'s report: report.json, x/report.json');
    expect(() => holdClusters({ schema: 'catalogue-parity-v2' })).toThrow('Expected a catalogue-release-v1 report');
    const report = sixPhotos();
    const old = { ...report, rows: report.rows.map(row => row.source === 'b.jpg' ? { ...row, methodReasons: undefined } : row) };
    expect(() => holdClusters(old)).toThrow('b.jpg has no prepareReasons/methodReasons list');
    const moved = { ...report, rows: report.rows.map(row => row.source === 'd.jpg' ? { ...row, methodReasons: ['margin-text'] } : row) };
    expect(() => holdClusters(moved)).toThrow('d.jpg: cluster margin-text is not one of its hold groups');
    // A tree whose folder report is missing fails instead of quietly falling back to the root report.json.
    const folder = await folderWith({ 'release-tree.json': tree, 'report.json': report });
    const missingFolder = await run(['--report', folder]);
    expect(missingFolder.code).toBe(1);
    expect(missingFolder.out).toBe('');
    expect(missingFolder.err).toContain('Hold clusters refused:');
    expect((await run(['--report', join(folder, 'heldout')])).err).toContain('held-out');
    expect((await run([])).code).toBe(1);
  });

  it('aggregates hold clusters across a recursive release tree with folder-prefixed paths', async () => {
    const rootReport = combineReleaseReport([
      prepared('a.jpg', 'prepared'),
      prepared('b.jpg', 'held', ['vendor-mark-present']),
    ], [method('b.jpg', 'needs-check', ['margin-text'])]);
    const subReport = combineReleaseReport([
      prepared('b.jpg', 'held', ['vendor-mark-present']),
      prepared('d.jpg', 'held', ['segmentation:fail']),
    ], [method('b.jpg', 'needs-check', ['margin-text']), method('d.jpg', 'needs-check')]);
    const deepReport = combineReleaseReport([
      prepared('e.jpg', 'error', ['Unable to decode image "source.jpg".']),
      prepared('ok.jpg', 'prepared'),
    ], []);
    const tree = combineReleaseTree([
      { folder: '', report: rootReport },
      { folder: 'sub', report: subReport },
      { folder: 'sub/deep', report: deepReport },
    ], []);
    const folder = await folderWith({
      'release-tree.json': tree,
      'report.json': rootReport,
      'sub/report.json': subReport,
      'sub/deep/report.json': deepReport,
    });
    const expected = {
      schema: 'catalogue-hold-clusters-v1',
      complete: true,
      count: 6,
      held: 4,
      clusters: [
        { groups: ['margin-text'], count: 2, photos: ['b.jpg', 'sub/b.jpg'] },
        { groups: ['segmentation:fail'], count: 1, photos: ['sub/d.jpg'] },
        { groups: ['source-unreadable'], count: 1, photos: ['sub/deep/e.jpg'] },
      ],
    };
    expect(holdClustersForTree([
      { folder: '.', report: rootReport },
      { folder: 'sub', report: subReport },
      { folder: 'sub/deep', report: deepReport },
    ])).toEqual(expected);
    for (const target of [folder, join(folder, 'release-tree.json')]) {
      const json = await run(['--report', target, '--json']);
      expect(json.code).toBe(0);
      expect(json.err).toBe('');
      expect(JSON.parse(json.out)).toEqual(expected);
    }
    const text = await run(['--report', folder]);
    expect(text.code).toBe(0);
    expect(text.out).toBe(['Held 4 of 6 photos, each counted once by the last stage that held it:',
      '  2: margin-text', '  1: segmentation:fail', '  1: source-unreadable', ''].join('\n'));
  });

  it('marks an aggregated tree incomplete if any folder report or the tree itself is incomplete', async () => {
    const done = combineReleaseReport([prepared('a.jpg', 'prepared')], []);
    const partial = combineReleaseReport([prepared('b.jpg', 'held', ['vendor-mark-present'])], [], 'Release in progress.');
    const tree = combineReleaseTree([{ folder: 'a', report: done }, { folder: 'b', report: partial }], []);
    const folder = await folderWith({ 'release-tree.json': tree, 'a/report.json': done, 'b/report.json': partial });
    const result = await run(['--report', folder, '--json']);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out)).toEqual({
      schema: 'catalogue-hold-clusters-v1',
      complete: false,
      count: 2,
      held: 1,
      clusters: [{ groups: ['run-incomplete'], count: 1, photos: ['b/b.jpg'] }],
    });
    const text = await run(['--report', folder]);
    expect(text.code).toBe(0);
    expect(text.out.split('\n')[0]).toBe('INCOMPLETE report (the run did not finish): held 1 of 2 photos, each counted once by the last stage that held it:');
    // Each source alone is enough: an unfinished folder report under a tree marked complete, and the reverse.
    expect(holdClustersForTree([{ folder: 'a', report: done }, { folder: 'b', report: partial }], true).complete).toBe(false);
    expect(holdClustersForTree([{ folder: 'a', report: done }], false).complete).toBe(false);
    expect(holdClustersForTree([{ folder: 'a', report: done }], true).complete).toBe(true);
  });

  it('refuses tree folder reports that escape the release directory, name held-out paths, or nest trees', async () => {
    const clean = combineReleaseReport([prepared('a.jpg', 'prepared')], []);
    const outside = await folderWith({ 'escape.json': clean });

    const traversal = await folderWith({
      'release-tree.json': { schema: 'catalogue-release-tree-v1', folders: [{ folder: 'a', report: '../escape.json' }] },
    });
    const traversalResult = await run(['--report', traversal]);
    expect(traversalResult.code).toBe(1);
    expect(traversalResult.err).toContain('escapes the release folder');

    const badFolder = await folderWith({
      'release-tree.json': { schema: 'catalogue-release-tree-v1', folders: [{ folder: '../outside', report: 'report.json' }] },
      'report.json': clean,
    });
    expect((await run(['--report', badFolder])).err).toContain('escapes the release folder');

    const linked = await folderWith({
      'release-tree.json': { schema: 'catalogue-release-tree-v1', folders: [{ folder: 'a', report: 'link/escape.json' }] },
    });
    await symlink(outside, join(linked, 'link'));
    expect((await run(['--report', linked])).err).toContain('escapes the release folder');

    const heldoutEntry = await folderWith({
      'release-tree.json': { schema: 'catalogue-release-tree-v1', folders: [{ folder: 'heldout', report: 'heldout/report.json' }] },
    });
    expect((await run(['--report', heldoutEntry])).err).toContain('held-out');

    const nested = await folderWith({
      'release-tree.json': { schema: 'catalogue-release-tree-v1', folders: [{ folder: 'a', report: 'a/report.json' }] },
      'a/report.json': { schema: 'catalogue-release-tree-v1', folders: [] },
    });
    expect((await run(['--report', nested])).code).toBe(1);
    expect((await run(['--report', nested])).err).toContain('recursive release');
  });

  it('prints usage to stdout on --help and -h', async () => {
    for (const flag of ['--help', '-h']) {
      const result = await run([flag]);
      expect(result.code).toBe(0);
      expect(result.out).toContain('npm run catalogue:holds -- --report REPORT.json|RELEASE_OUT_DIR [--json]');
      expect(result.err).toBe('');
    }
  });

  it('prints the clusters for a report file or a release folder, and the object with --json', async () => {
    const folder = await folderWith({ 'report.json': sixPhotos() });
    const text = await run(['--', '--report', folder]);
    expect(text.code).toBe(0);
    expect(text.out).toBe(['Held 5 of 6 photos, each counted once by the last stage that held it:', '  2: margin-text',
      '  1: segmentation:fail', '  1: source-too-small', '  1: source-unreadable', ''].join('\n'));
    const json = await run(['--report', join(folder, 'report.json'), '--json']);
    expect(json.code).toBe(0);
    expect(JSON.parse(json.out)).toEqual(holdClusters(sixPhotos()));
  });
});
