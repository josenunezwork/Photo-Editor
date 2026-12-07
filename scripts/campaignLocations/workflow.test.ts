import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cp, link, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { unzipSync } from 'fflate';
import { fixture } from './fixtures.test-support';
import { prepare, review, publish, verify, selectedProof } from './workflow';
import { buildPlan, digestBytes, json } from './contract';
import { preview } from './proof';
import * as archive from '../campaignEditions/core/archive';
import * as io from '../campaignEditions/core/io';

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
  it('keeps same-SKU prices isolated, fans out exact PNGs, retains held/unmapped scope and omits empty packets', async () => {
    const f = await ready();
    expect((await review(f.plan)).approval).toBe(f.checked.approval);
    const result = await publish(f.plan, f.checked.approval, f.delivery);
    expect(result.plan.totals).toMatchObject({ assignments: 6, locations: 4, zips: 3, pngCopies: 11 });
    expect(result.plan.unmappedRows).toEqual([5]);
    expect(await readdir(join(f.delivery, 'locations'))).toEqual(['north', 'shared', 'south']);
    const north = unzipSync(await readFile(join(f.delivery, 'locations/north/client.zip')));
    expect(Object.keys(north)).toEqual(['square/offer-a.png', 'story/offer-a.png', 'banner/offer-a.png', 'square/partial.png', 'banner/partial.png', 'proofs/index.html']);
    const html = Buffer.from(north['proofs/index.html']).toString();
    expect(html).toContain('0009.50'); expect(html).not.toContain('offer-b'); expect(html).not.toContain('raw-private-diagnostic'); expect(html).not.toContain('<Product>');
    const south = unzipSync(await readFile(join(f.delivery, 'locations/south/client.zip')));
    expect(Buffer.from(south['proofs/index.html']).toString()).toContain('$19.75'); expect(Object.keys(south)).not.toContain('square/offer-a.png');
    for (const store of result.plan.stores) if (store.proof) for (const file of store.pngs) {
      const actual = await readFile(join(f.delivery, 'locations', store.location, 'public', file.path));
      expect(actual).toEqual(await readFile(join(f.release, 'public', file.path))); expect(actual.length).toBe(file.bytes); expect(digestBytes(actual)).toBe(file.sha256);
    }
    await rm(f.release, { recursive: true }); await rm(f.map);
    await verify(f.delivery, f.checked.approval);
    expect((await selectedProof(f.delivery, f.checked.approval, 'north')).proof).toContain('/north/public/proofs/index.html');
    await expect(selectedProof(f.delivery, f.checked.approval, 'held-only')).rejects.toThrow('location-has-no-packet');
    await expect(selectedProof(f.delivery, f.checked.approval, 'unknown')).rejects.toThrow('location-has-no-packet');
  });
  it('requires the release pin and refuses all malformed routing before output creation', async () => {
    const f = await freshFixture(); roots.push(f.root);
    await expect(prepare(f.release, '0'.repeat(64), f.map, f.plan)).rejects.toThrow('release-approval-pin-mismatch');
    for (const row of ['a,unknown', 'A,offer-a', '../a,offer-a', 'a,../offer-a', 'a,offer-a\na,offer-a']) {
      await writeFile(f.map, 'location,promotion_id\n' + row + '\n');
      await expect(prepare(f.release, f.releaseApproval, f.map, f.plan)).rejects.toThrow();
      await expect(readdir(f.plan)).rejects.toThrow();
    }
  });
  it('refuses stale mapping, source replacement, plan edits and existing outputs without overwriting', async () => {
    const f = await ready();
    await expect(publish(f.plan, '0'.repeat(64), f.delivery)).rejects.toThrow('mapping-approval-pin-mismatch');
    const original = await readFile(f.map); await writeFile(f.map, Buffer.from(original.toString().replace('north,offer-a', 'north,offer-b')));
    await expect(publish(f.plan, f.checked.approval, f.delivery)).rejects.toThrow('source-or-map-changed');
    await expect(readdir(f.delivery)).rejects.toThrow();
    await writeFile(f.map, original);
    const plan2 = join(f.root, 'plan2'), c2 = await prepare(f.release, f.releaseApproval, f.map, plan2);
    await publish(plan2, c2.approval, f.delivery);
    const zip = await readFile(join(f.delivery, 'locations/north/client.zip'));
    await expect(publish(plan2, c2.approval, f.delivery)).rejects.toThrow('output-exists');
    expect(await readFile(join(f.delivery, 'locations/north/client.zip'))).toEqual(zip);
    await rename(f.release, join(f.root, 'old-release')); await cp(join(f.root, 'old-release'), f.release, { recursive: true });
    await expect(publish(plan2, c2.approval, join(f.root, 'new-delivery'))).rejects.toThrow('source-or-map-changed');
  });
  it('rejects extra/missing/changed files, global leaks, ZIP substitutions and output links', async () => {
    const f = await ready(); await publish(f.plan, f.checked.approval, f.delivery);
    for (const path of ['secret.txt', 'locations/north/public/global.pdf', 'locations/other.zip', 'locations/north/public/square/foreign.png']) {
      await writeFile(join(f.delivery, path), 'extra'); await expect(verify(f.delivery, f.checked.approval)).rejects.toThrow(); await rm(join(f.delivery, path));
    }
    for (const path of ['locations/north/public/proofs/index.html', 'locations/north/public/square/offer-a.png', 'locations/north/client.zip', 'receipt.json', 'COMPLETE.json']) {
      const full = join(f.delivery, path), bytes = await readFile(full);
      await writeFile(full, Buffer.concat([bytes, Buffer.from('extra')])); await expect(verify(f.delivery, f.checked.approval)).rejects.toThrow();
      await rm(full); await expect(verify(f.delivery, f.checked.approval)).rejects.toThrow(); await writeFile(full, bytes);
    }
    const path = join(f.delivery, 'locations/north/client.zip'), bytes = await readFile(path);
    await writeFile(path, await readFile(join(f.delivery, 'locations/south/client.zip'))); await expect(verify(f.delivery, f.checked.approval)).rejects.toThrow();
    await rm(path); await link(join(f.delivery, 'locations/south/client.zip'), path); await expect(verify(f.delivery, f.checked.approval)).rejects.toThrow();
    await rm(path); await symlink(join(f.delivery, 'locations/south/client.zip'), path); await expect(verify(f.delivery, f.checked.approval)).rejects.toThrow();
    await rm(path); await writeFile(path, bytes); await verify(f.delivery, f.checked.approval);
  });
  it('rejects coordinated local plan, preview and marker rewriting under the retained mapping pin', async () => {
    const f = await ready(); await publish(f.plan, f.checked.approval, f.delivery);
    const inputs = structuredClone(f.checked.plan.inputs); inputs.routes[0]!.location = 'renamed';
    const changed = buildPlan(inputs), bytes = json(changed);
    await writeFile(join(f.delivery, 'plan.json'), bytes); await writeFile(join(f.delivery, 'preview.html'), preview(changed));
    await writeFile(join(f.delivery, 'COMPLETE.json'), json({ version: 1, kind: 'campaign-locations-delivery', approval: digestBytes(Buffer.from(bytes)) }));
    await expect(verify(f.delivery, f.checked.approval)).rejects.toThrow('mapping-approval-pin-mismatch');
  });
  it('aborts on mutation during fanout, marks incomplete output, and refuses reuse', async () => {
    const f = await ready(), create = archive.createZip;
    vi.spyOn(archive, 'createZip').mockImplementation(async (folder, files) => {
      const result = await create(folder, files); await writeFile(f.map, 'location,promotion_id\nnorth,offer-b\n'); return result;
    });
    await expect(publish(f.plan, f.checked.approval, f.delivery)).rejects.toThrow('mapping-changed');
    await expect(readFile(join(f.delivery, 'COMPLETE.json'))).rejects.toThrow();
    expect(JSON.parse(await readFile(join(f.delivery, 'FAILED.json'), 'utf8')).share).toBe(false);
    await expect(verify(f.delivery, f.checked.approval)).rejects.toThrow();
  });
  it('retracts its completion marker on late output mutation', async () => {
    const f = await ready(), complete = io.complete;
    vi.spyOn(io, 'complete').mockImplementation((root, marker, validate) => complete(root, marker, async () => {
      await writeFile(join(root.path, 'unexpected.txt'), 'late'); return validate();
    }));
    await expect(publish(f.plan, f.checked.approval, f.delivery)).rejects.toThrow();
    await expect(readFile(join(f.delivery, 'COMPLETE.json'))).rejects.toThrow();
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
  it('refuses linked inputs, linked output ancestors, source nesting and case collisions', async () => {
    const f = await ready(), mapBytes = await readFile(f.map);
    await rename(f.map, join(f.root, 'original-map'));
    await symlink(join(f.root, 'original-map'), f.map);
    await expect(review(f.plan)).rejects.toThrow();
    await rm(f.map); await link(join(f.root, 'original-map'), f.map);
    await expect(review(f.plan)).rejects.toThrow();
    await rm(f.map); await writeFile(f.map, mapBytes);
    await symlink(f.root, join(f.root, 'alias'));
    await expect(prepare(f.release, f.releaseApproval, f.map, join(f.root, 'alias/new-plan'))).rejects.toThrow('symlink');
    await expect(prepare(f.release, f.releaseApproval, f.map, join(f.release, 'new-plan'))).rejects.toThrow('outside-source');
    await mkdir(join(f.root, 'Case-Plan'));
    await expect(prepare(f.release, f.releaseApproval, f.map, join(f.root, 'case-plan'))).rejects.toThrow('output-exists');
    await expect(prepare(f.release, f.releaseApproval, f.map, '')).rejects.toThrow('unsafe-local-path');
  });
  it('refuses interrupted prior outputs and preserves their existing bytes', async () => {
    const f = await ready();
    await mkdir(f.delivery); await writeFile(join(f.delivery, 'INCOMPLETE.json'), 'old-operation');
    await expect(publish(f.plan, f.checked.approval, f.delivery)).rejects.toThrow('output-exists');
    expect(await readFile(join(f.delivery, 'INCOMPLETE.json'), 'utf8')).toBe('old-operation');
    await expect(verify(f.delivery, f.checked.approval)).rejects.toThrow();
  });
  it('refuses source mutation during copying and after the completion marker is written', async () => {
    for (const late of [false, true]) {
      const f = await ready();
      const mutate = () => writeFile(join(f.release, 'public/square/offer-a.png'), 'changed-source');
      const create = archive.createZip, finish = io.complete;
      const intercept = late
        ? vi.spyOn(io, 'complete').mockImplementation((root, marker, validate) => finish(root, marker, async () => { await mutate(); return validate(); }))
        : vi.spyOn(archive, 'createZip').mockImplementation(async (folder, files) => { const result = await create(folder, files); await mutate(); return result; });
      await expect(publish(f.plan, f.checked.approval, f.delivery)).rejects.toThrow();
      await expect(readFile(join(f.delivery, 'COMPLETE.json'))).rejects.toThrow();
      intercept.mockRestore();
    }
  });

});
