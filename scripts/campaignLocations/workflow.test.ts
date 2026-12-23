import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fixture } from './fixtures.test-support';
import { prepare, review, publish, verify } from './workflow';
import { buildPlan } from './contract';

const roots: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
// Building the released-evidence fixture (full-size PNGs, ZIP, verifier) dominates the run, so build it once
// and give every test a byte-for-byte copy in its own temp root (timestamps kept, no path is embedded in it).
let template = null as Awaited<ReturnType<typeof fixture>> | null;
beforeAll(async () => { template = await fixture(); }, 120_000);
afterAll(async () => { if (template) await rm(template.root, { recursive: true, force: true }); });
async function freshFixture() {
  const tpl = template!, root = await mkdtemp(join(await realpath(tmpdir()), 'locations-'));
  await cp(tpl.root, root, { recursive: true, preserveTimestamps: true });
  return { root, release: join(root, 'release'), releaseApproval: tpl.releaseApproval, map: join(root, 'map.csv'), plan: join(root, 'plan'), delivery: join(root, 'delivery') };
}
async function ready() {
  const f = await freshFixture(); roots.push(f.root);
  const checked = await prepare(f.release, f.releaseApproval, f.map, f.plan);
  return { ...f, checked };
}
describe('location publication and pinned verification', () => {
  it('requires the release pin and refuses all malformed routing before output creation', async () => {
    const f = await freshFixture(); roots.push(f.root);
    await expect(prepare(f.release, '0'.repeat(64), f.map, f.plan)).rejects.toThrow('release-approval-pin-mismatch');
    for (const row of ['a,unknown', 'A,offer-a', '../a,offer-a', 'a,../offer-a', 'a,offer-a\na,offer-a']) {
      await writeFile(f.map, 'location,promotion_id\n' + row + '\n');
      await expect(prepare(f.release, f.releaseApproval, f.map, f.plan)).rejects.toThrow();
      await expect(readdir(f.plan)).rejects.toThrow();
    }
  });
  it('prepares all-held private scope but refuses publication before allocating output', async () => {
    const f = await freshFixture(); roots.push(f.root);
    await writeFile(f.map, 'location,promotion_id\nheld-only,held\n');
    const checked = await prepare(f.release, f.releaseApproval, f.map, f.plan);
    expect(checked.plan.totals).toMatchObject({ assignments: 1, locations: 1, zips: 0, pngCopies: 0, transferBytes: 0 });
    await review(f.plan);
    await expect(publish(f.plan, checked.approval, f.delivery)).rejects.toThrow('no-ready-location-packets');
    await expect(readdir(f.delivery)).rejects.toThrow();
  });
  it('bounds duplicate routed asset bytes and proof/ZIP overhead before any output', async () => {
    const f = await ready(), input = structuredClone(f.checked.plan.inputs);
    for (const file of input.editionPlan.files) file.bytes = 16 * 1024 ** 2;
    input.routes = Array.from({ length: 6 }, (_, i) => ({ location: `store-${i}`, promotionId: 'offer-a' }));
    expect(() => buildPlan(input)).toThrow('aggregate-transfer-byte-cap');
    input.routes = ['offer-a', 'offer-b', 'partial'].map(promotionId => ({ location: 'store', promotionId }));
    expect(() => buildPlan(input)).toThrow('location-byte-cap');
    input.routes = [{ location: 'store', promotionId: 'offer-a' }];
    const plan = buildPlan(input);
    expect(plan.totals.transferBytes).toBeGreaterThan(plan.totals.pngBytes);
    expect(plan.totals.diskBytes).toBeGreaterThan(2 * plan.totals.transferBytes);
  });
  it('refuses interrupted prior outputs and preserves their existing bytes', async () => {
    const f = await ready();
    await mkdir(f.delivery); await writeFile(join(f.delivery, 'INCOMPLETE.json'), 'old-operation');
    await expect(publish(f.plan, f.checked.approval, f.delivery)).rejects.toThrow('output-exists');
    expect(await readFile(join(f.delivery, 'INCOMPLETE.json'), 'utf8')).toBe('old-operation');
    await expect(verify(f.delivery, f.checked.approval)).rejects.toThrow();
  });

});
