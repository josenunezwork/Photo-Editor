import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ImageRow } from './report';
import type { MethodRunRow } from './methodRun';
import { combineReleaseReport } from './release';
import { holdClusters } from './holdClusters';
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
  for (const [name, value] of Object.entries(files)) await writeFile(join(root, name), JSON.stringify(value));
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

  it('refuses tree reports, older rows and a cluster outside the photo\'s own groups', async () => {
    const tree = { schema: 'catalogue-release-tree-v1', folders: [{ folder: '.', report: 'report.json' }, { folder: 'x', report: 'x/report.json' }] };
    expect(() => holdClusters(tree)).toThrow('Run it on each folder\'s report: report.json, x/report.json');
    expect(() => holdClusters({ schema: 'catalogue-parity-v2' })).toThrow('Expected a catalogue-release-v1 report');
    const report = sixPhotos();
    const old = { ...report, rows: report.rows.map(row => row.source === 'b.jpg' ? { ...row, methodReasons: undefined } : row) };
    expect(() => holdClusters(old)).toThrow('b.jpg has no prepareReasons/methodReasons list');
    const moved = { ...report, rows: report.rows.map(row => row.source === 'd.jpg' ? { ...row, methodReasons: ['margin-text'] } : row) };
    expect(() => holdClusters(moved)).toThrow('d.jpg: cluster margin-text is not one of its hold groups');
    const folder = await folderWith({ 'release-tree.json': tree, 'report.json': report });
    const refused = await run(['--report', folder]);
    expect(refused.code).toBe(1);
    expect(refused.out).toBe('');
    expect(refused.err).toContain('Run it on each folder\'s report: report.json, x/report.json');
    expect((await run(['--report', join(folder, 'heldout')])).err).toContain('held-out');
    expect((await run([])).code).toBe(1);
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
