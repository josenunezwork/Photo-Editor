import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink, link, open, stat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { crc32 } from '../graphicsPack/decode';
import { runAssets } from '../studioAssets/main';
import { prepare, checkPrepared, intake } from './prepare';
import { reviewSubset, parseDecisions } from './review';
import { publish, verify } from './delivery';
import { json, sha256, LIMIT, type Row, type Scope } from './contract';
import { runRow } from './row';
import { inputs } from './source';
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
async function fixture() {
  const root = await mkdtemp(join(process.env.WEB_DELIVERY_TEST_ROOT ?? await realpath(tmpdir()), 'web-test-')); roots.push(root);
  const source = join(root, 'sources'); await mkdir(source);
  const data = new Uint8Array(64 * 64 * 4);
  let state = 17; const noise = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state >>> 29; };
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) data.set([x * 3 + noise(), y * 3 + noise(), (x + y) * 1.9 + noise(), 255], (y * 64 + x) * 4);
  const png = encodeRgba8Png({ width: 64, height: 64, data }); await writeFile(join(source, 'photo.png'), png);
  const alpha = encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([153, 27, 241, 0]) }); await writeFile(join(source, 'alpha.png'), alpha);
  const rows: Row[] = [
    { id: 'photo', name: 'photo', path: join(source, 'photo.png'), sha256: sha256(png), colorSpace: 'srgb', role: 'photo', maxBytes: 6000, rois: [{ name: 'gradient', kind: 'photo', x: 5, y: 5, width: 20, height: 20 }] },
    { id: 'alpha', name: 'alpha', path: join(source, 'alpha.png'), sha256: sha256(alpha), colorSpace: 'srgb', role: 'lossless-artwork', maxBytes: 1000, rois: [{ name: 'hidden', kind: 'exact', x: 0, y: 0, width: 1, height: 1 }] },
  ];
  const manifest = join(root, 'input.json'), bytes = json({ version: 1, kind: 'web-delivery-input', studio: null, rows });
  await writeFile(manifest, bytes); return { root, source, png, alpha, rows, manifest, inputPin: sha256(bytes), prepared: join(root, 'prepared') };
}
describe('sealed local workflow', () => {
  it('runs four real 4:4:4 trials, retains alpha bytes, publishes exact subset and verifies the strict ZIP', async () => {
    const f = await fixture(), p = await prepare(f.manifest, f.inputPin, f.prepared);
    expect(p.ready).toBe(2); const scope = await checkPrepared(f.prepared, p.scopePin);
    expect(scope.results[0]!.trials).toHaveLength(4); expect(scope.results[0]!.trials.every(t => t.sampling === '4:4:4')).toBe(true);
    expect(scope.results[1]!.trials).toHaveLength(1); expect(scope.results[1]!.selected).toBe('source.png');
    const review = join(f.root, 'review'), r = await reviewSubset(f.prepared, p.scopePin, ['alpha'], review);
    const decisions = join(f.root, 'decisions.json'); await writeFile(decisions, json({ version: 1, kind: 'web-delivery-decisions', scopePin: p.scopePin, reviewPin: r.reviewPin,
      examiner: 'Automated test; no human or client consent', acceptance: 'local-qa', items: [{ id: 'alpha', candidateSha256: f.rows[1]!.sha256, decision: 'accept', fitted: true, native: true, rois: true, note: 'Test-only simulated decision.' }] }));
    const returned = JSON.parse(await readFile(decisions, 'utf8'));
    for (const patch of [{ candidateSha256: '0'.repeat(64) }, { native: false }, { rois: false }, { id: 'other' }]) {
      expect(() => parseDecisions({ ...returned, items: [{ ...returned.items[0], ...patch }] }, { version: 1, kind: 'web-delivery-review', prepared: f.prepared, scopePin: p.scopePin, ids: ['alpha'] }, r.reviewPin, scope)).toThrow();
    }
    const out = join(f.root, 'delivery'), pub = await publish(review, p.scopePin, r.reviewPin, decisions, out);
    expect(pub.accepted).toBe(1); expect((await verify(out, pub.deliveryPin)).acceptedIds).toEqual(['alpha']);
    expect(await readdir(join(out, 'public'))).toEqual(['alpha.png']); expect(await readFile(join(out, 'public', 'alpha.png'))).toEqual(Buffer.from(f.alpha));
    await expect(publish(review, p.scopePin, r.reviewPin, decisions, out)).rejects.toThrow('exists');
    await writeFile(join(out, 'public', 'leak.txt'), 'private'); await expect(verify(out, pub.deliveryPin)).rejects.toThrow();
    await rm(join(out, 'public', 'leak.txt'));
    await writeFile(join(f.source, 'photo.png'), f.png); await expect(verify(out, pub.deliveryPin)).rejects.toThrow('changed');
  }, 60000);
  it('refuses stale pins, counterfeit output+records, incomplete sets, STOP and link surfaces', async () => {
    const f = await fixture(), p = await prepare(f.manifest, f.inputPin, f.prepared);
    await expect(checkPrepared(f.prepared, '0'.repeat(64))).rejects.toThrow('pin');
    const input = await readFile(f.manifest, 'utf8');
    for (const patch of [{ maxBytes: 5999 }, { role: 'lossless-artwork' }, { rois: [{ name: 'exact', kind: 'exact', x: 0, y: 0, width: 1, height: 1 }] }]) {
      const changed = JSON.parse(input); Object.assign(changed.rows[0], patch); await writeFile(f.manifest, json(changed));
      await expect(checkPrepared(f.prepared, p.scopePin)).rejects.toThrow('input-pin');
    }
    await writeFile(f.manifest, input);
    await writeFile(join(f.prepared, 'STOP'), ''); await expect(checkPrepared(f.prepared, p.scopePin)).rejects.toThrow('STOP'); await rm(join(f.prepared, 'STOP'));
    await rm(join(f.prepared, 'COMPLETE.json')); await expect(checkPrepared(f.prepared, p.scopePin)).rejects.toThrow();
    const jpegPath = join(f.prepared, 'items', 'photo', 'q98.jpg');
    const encoded = await readFile(jpegPath), forged = Buffer.from(encoded);
    for (let p = 2; p < forged.length;) {
      if (forged[p + 1] === 0xc0) { forged.writeUInt16BE(3000, p + 5); forged.writeUInt16BE(4000, p + 7); break; }
      p += forged.readUInt16BE(p + 2) + 2;
    }
    await writeFile(jpegPath, forged);
    await expect(runRow(f.rows[0]!, join(f.prepared, 'items', 'photo'), 'verify')).rejects.toThrow('decoded-pixel');
    await writeFile(jpegPath, f.png);
    await expect(runRow(f.rows[0]!, join(f.prepared, 'items', 'photo'), 'verify')).rejects.toThrow('expected-jpeg');
    const saved = JSON.parse(await readFile(join(f.prepared, 'scope.json'), 'utf8')) as Scope;
    saved.manifest.rows[0]!.maxBytes++; await writeFile(join(f.prepared, 'scope.json'), json(saved));
    await writeFile(join(f.prepared, 'items', 'photo', 'q98.jpg'), f.png); await expect(checkPrepared(f.prepared, p.scopePin)).rejects.toThrow('pin');
    const linked = join(f.root, 'linked.png'); await symlink(f.rows[0]!.path, linked);
    await expect(runRow({ ...f.rows[0]!, path: linked }, f.prepared, 'prepare')).rejects.toThrow('symlink');
    await rm(linked); await link(f.rows[0]!.path, linked);
    await expect(runRow(f.rows[0]!, f.prepared, 'prepare')).rejects.toThrow('link');
  }, 60000);
  it('keeps unsupported metadata, transparency, bit depth and impossible caps held', async () => {
    const f = await fixture();
    for (const [id, row] of [['alpha-photo', { ...f.rows[1]!, role: 'photo' as const }], ['impossible', { ...f.rows[0]!, maxBytes: 1 }]] as const) {
      const dir = join(f.root, id); await mkdir(dir); const result = await runRow(row, dir, 'prepare'); expect(result.status).toBe('held'); expect(result.selected).toBeNull();
    }
    for (const type of ['iCCP', 'gAMA', 'cHRM', 'acTL', 'cICP', 'eXIf']) {
      const chunk = Buffer.alloc(13); chunk.writeUInt32BE(1); chunk.write(type, 4, 'ascii'); chunk.writeUInt32BE(crc32(chunk.subarray(4, 9)), 9);
      const bad = Buffer.concat([f.png.subarray(0, 33), chunk, f.png.subarray(33)]), path = join(f.source, type + '.png'); await writeFile(path, bad);
      const dir = join(f.root, type); await mkdir(dir);
      const r = await runRow({ ...f.rows[0]!, path, sha256: sha256(bad), maxBytes: 100000 }, dir, 'prepare'); expect(r.reason).toContain('unsupported'); expect(r.trials).toHaveLength(0);
    }
    const bad = Buffer.from(f.png); bad[24] = 16; bad.writeUInt32BE(crc32(bad.subarray(12, 29)), 29);
    const path = join(f.source, 'depth.png'); await writeFile(path, bad); const dir = join(f.root, 'depth'); await mkdir(dir);
    expect((await runRow({ ...f.rows[0]!, path, sha256: sha256(bad) }, dir, 'prepare')).reason).toContain('8-bit');
  }, 30000);
  it('admits pixel and byte limits before decoding and honors STOP during preparation without a seal', async () => {
    const f = await fixture();
    const huge = Buffer.from(f.png); huge.writeUInt32BE(3000, 16); huge.writeUInt32BE(3000, 20); huge.writeUInt32BE(crc32(huge.subarray(12, 29)), 29);
    const pixelPath = join(f.source, 'huge.png'); await writeFile(pixelPath, huge); const dir = join(f.root, 'huge'); await mkdir(dir);
    const result = await runRow({ ...f.rows[0]!, path: pixelPath, sha256: sha256(huge) }, dir, 'prepare');
    expect(result.reason).toContain('decoded-pixel'); expect(await readdir(dir)).toEqual([]);
    const big = join(f.root, 'oversize.png'), handle = await open(big, 'wx'); await handle.truncate(LIMIT.image + 1); await handle.close();
    await expect(runRow({ ...f.rows[0]!, path: big }, dir, 'prepare')).rejects.toThrow('size');
    let injected = false;
    const timer = setInterval(() => {
      if (injected) return;
      void stat(join(f.prepared, 'items', 'photo')).then(async () => {
        if (injected) return; injected = true; await writeFile(join(f.prepared, 'STOP'), 'operator stop');
      }).catch(() => undefined);
    }, 10);
    try { await expect(prepare(f.manifest, f.inputPin, f.prepared)).rejects.toThrow('STOP'); }
    finally { clearInterval(timer); }
    expect(injected).toBe(true); await expect(stat(join(f.prepared, 'COMPLETE.json'))).rejects.toThrow();
  }, 30000);

  it('calculates a non-authoritative manifest from an actually verified mark batch and refuses altered upstream output', async () => {
    const f = await fixture(), source = join(f.root, 'studio-source'); await mkdir(source); await writeFile(join(source, 'photo.png'), f.png);
    const pixels = new Uint8Array(8 * 8 * 4);
    for (let y = 2; y < 6; y++) for (let x = 2; x < 6; x++) pixels[(y * 8 + x) * 4 + 3] = 255;
    const logo = join(f.root, 'logo.png'); await writeFile(logo, encodeRgba8Png({ width: 8, height: 8, data: pixels }));
    const studio = join(f.root, 'studio');
    await runAssets({ input: source, out: studio, assumeSrgb: true, allowHeld: false,
      job: { mode: 'mark', logo, anchor: 'bottom-right', inset: 1, opacity: 100 } });
    const result = await intake(studio, 4000, join(f.root, 'intake'));
    expect(result.consent).toBe('none'); expect(result.rows).toBe(1);
    const m = JSON.parse(await readFile(result.manifest, 'utf8'));
    expect(m.rows[0].sha256).toBe(sha256(await readFile(join(studio, 'deliverables', '001-mark.png'))));
    expect(m.studio.receiptSha256).toBe(sha256(await readFile(join(studio, 'receipt.json'))));
    await writeFile(join(studio, 'deliverables', '001-mark.png'), f.png);
    await expect(intake(studio, 4000, join(f.root, 'bad-intake'))).rejects.toThrow();
  }, 30000);

  it('retains upstream original-file checks after the technical studio verification returns', async () => {
    const f = await fixture(), source = join(f.root, 'studio-source'); await mkdir(source);
    const original = join(source, 'photo.png'); await writeFile(original, f.png);
    const logo = join(f.root, 'logo.png'); await writeFile(logo, encodeRgba8Png({ width: 2, height: 1, data: new Uint8Array([0, 0, 0, 255, 0, 0, 0, 0]) }));
    const studio = join(f.root, 'studio');
    await runAssets({ input: source, out: studio, assumeSrgb: true, allowHeld: false,
      job: { mode: 'mark', logo, anchor: 'bottom-right', inset: 1, opacity: 100 } });
    const intakeResult = await intake(studio, 4000, join(f.root, 'intake'));
    const bound = await inputs(intakeResult.manifest, intakeResult.inputPin); await bound.fence();
    await writeFile(original, f.png);
    await expect(bound.fence()).rejects.toThrow();
  }, 30000);

});
