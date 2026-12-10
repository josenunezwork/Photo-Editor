import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ImageRow } from './report';
import type { MethodRunRow } from './methodRun';
import { LIFESTYLE_SOURCE_HOLD } from './lifestyleSource';
import { combineReleaseReport, runCatalogueRelease } from './release';
import type { ReleasePersonReading } from './releasePersonCheck';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
const prepared = (source: string, status: ImageRow['status']) => ({
  sourceImage: source, listingId: source, imageId: source, status, complete: true,
  approvedForRelease: status === 'prepared', sourceSha256: 'a'.repeat(64),
  outputs: status === 'prepared' ? [{ path: source, sha256: 'b'.repeat(64) }] : [], exceptions: [],
});
const method = (source: string, status: MethodRunRow['status']): MethodRunRow => ({
  source, status, failures: status === 'written' ? [] : ['not-separated'], sourceSha256: 'a'.repeat(64), originalUnchanged: true,
  outputs: status === 'written' ? [{ path: source + '.png', sha256: 'c'.repeat(64), verified: true }] : [],
});
async function fixture(names: string[]) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/release-person-')); roots.push(root);
  const input = join(root, 'input'); await mkdir(input);
  for (const name of names) await writeFile(join(input, name), name);
  return { input, out: join(root, 'out') };
}
const PREPARE = async () => [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'held'), prepared('c.jpg', 'held'), prepared('d.jpg', 'prepared')];
const METHOD = async () => [method('b.jpg', 'written'), method('c.jpg', 'needs-check')];

describe('release person check', () => {
  it('holds a person photo as lifestyle whichever stage released it, and checks only rows about to be released', async () => {
    const options = await fixture(['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg']);
    const readings = new Map<string, ReleasePersonReading>([
      ['a.jpg', { verdict: 'person', personShare: 0.2 }], ['b.jpg', { verdict: 'person', personShare: 0.3, samSeesPerson: true }],
      ['d.jpg', { verdict: 'set-aside', personShare: 0.1, samSeesPerson: false }]]);
    const personCheck = vi.fn(async () => readings);
    const report = await runCatalogueRelease(options, { prepare: PREPARE, method: METHOD, personCheck });
    expect(personCheck).toHaveBeenCalledTimes(1);
    expect(personCheck).toHaveBeenCalledWith(expect.objectContaining({ input: expect.any(String), sources: ['a.jpg', 'b.jpg', 'd.jpg'], jobs: expect.any(Number) }));
    expect(report).toMatchObject({ count: 4, released: 1, held: 3, exitCode: 2 });
    const [a, b, c, d] = report.rows;
    expect(a).toMatchObject({ status: 'held', route: null, outputs: [], reasons: [LIFESTYLE_SOURCE_HOLD], personCheck: { verdict: 'person' } });
    expect(b).toMatchObject({ status: 'held', route: null, outputs: [], reasons: [LIFESTYLE_SOURCE_HOLD] });
    expect(c).toMatchObject({ status: 'held', reasons: ['prepare:held', 'not-separated'] });
    expect(c).not.toHaveProperty('personCheck');
    // SAM set the person-model mask aside: released as before, with the reading on the row.
    expect(d).toMatchObject({ status: 'released', route: 'prepare', outputs: [{ path: 'prepared/d.jpg' }], personCheck: { verdict: 'set-aside' } });
    expect(report.holdGroups.find(group => group.reason === 'room-scene')?.photos).toEqual(['a.jpg', 'b.jpg']);
  });
  it('holds every row about to be released when the check fails, or has no reading for a row', async () => {
    const options = await fixture(['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg']);
    const failing = await runCatalogueRelease(options, { prepare: PREPARE, method: METHOD, personCheck: async () => { throw new Error('model gone\n at x'); } });
    expect(failing).toMatchObject({ released: 0, held: 4 });
    expect(failing.rows[0]).toMatchObject({ reasons: ['person-check-unavailable'], personCheck: { verdict: 'unavailable', error: 'model gone' } });
    const partial = combineReleaseReport(await PREPARE(), await METHOD(), undefined, [], undefined, undefined, new Map([['a.jpg', { verdict: 'clear' }]]));
    expect(partial.rows.map(row => row.status)).toEqual(['released', 'held', 'held', 'held']);
    expect(partial.rows[0]).not.toHaveProperty('personCheck');
    expect(partial.rows[3]?.reasons).toEqual(['person-check-unavailable']);
  });
  it('leaves the report exactly as before when every photo reads clear or no check runs', async () => {
    const before = combineReleaseReport(await PREPARE(), await METHOD());
    const clear = new Map<string, ReleasePersonReading>(['a.jpg', 'b.jpg', 'd.jpg'].map(source => [source, { verdict: 'clear' }]));
    expect(combineReleaseReport(await PREPARE(), await METHOD(), undefined, [], undefined, undefined, clear)).toEqual(before);
    const options = await fixture(['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg']);
    const personCheck = vi.fn(async () => clear);
    expect(await runCatalogueRelease(options, { prepare: PREPARE, method: METHOD, personCheck })).toEqual(before);
    const none = await fixture(['a.jpg', 'b.jpg']);
    const skipped = vi.fn(async () => new Map());
    await runCatalogueRelease(none, { prepare: async () => [prepared('a.jpg', 'held'), prepared('b.jpg', 'held')],
      method: async () => [method('a.jpg', 'needs-check'), method('b.jpg', 'needs-check')], personCheck: skipped });
    expect(skipped).not.toHaveBeenCalled();
  });
});
