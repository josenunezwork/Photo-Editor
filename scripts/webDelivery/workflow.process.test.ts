import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, open, stat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import jpeg from 'jpeg-js';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { crc32 } from '../graphicsPack/decode';
import { runAssets } from '../studioAssets/main';
import { prepare, intake } from './prepare';
import { parseDecisions } from './review';
import { json, sha256, LIMIT, policyFor, type Row, type Scope } from './contract';
import { runRow } from './row';
import { inputs } from './source';
import * as workers from './workerClient';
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
  it('matches exhaustive bytes and metrics at every winner rank and keeps every held trial', async () => {
    const f = await fixture(), row = f.rows[0]!;
    const exhaustive = join(f.root, 'all'); await mkdir(exhaustive);
    const all = await runRow({ ...row, maxBytes: 1 }, exhaustive, 'prepare', policyFor('all'));
    expect(all.trials.map(t => t.quality)).toEqual([98, 95, 92, 88]);
    expect(all.trials.every(t => !t.accuracy.failures.length)).toBe(true);
    expect(all.notAttempted).toEqual([]);
    for (const [rank, winner] of all.trials.entries()) {
      const folder = join(f.root, 'rank-' + rank); await mkdir(folder);
      const input = { ...row, maxBytes: winner.bytes };
      const prefix = await runRow(input, folder, 'prepare');
      expect(prefix.selected).toBe(winner.file);
      expect(prefix.trials.map(t => t.file)).toEqual(all.trials.slice(0, rank + 1).map(t => t.file));
      expect(prefix.notAttempted).toEqual(all.trials.slice(rank + 1).map(t => ({ quality: t.quality, reason: 'higher-passing-choice', selected: winner.file })));
      for (const trial of prefix.trials) {
        const original = all.trials.find(t => t.file === trial.file)!;
        expect(trial).toEqual({ ...original, failures: [...(trial.bytes > input.maxBytes ? ['actual-bytes-exceed-cap'] : []), ...original.accuracy.failures] });
        expect(await readFile(join(folder, trial.file))).toEqual(await readFile(join(exhaustive, trial.file)));
      }
      expect(await runRow(input, folder, 'verify')).toEqual(prefix);
      expect((await readdir(folder)).sort()).toEqual(['source.png', ...prefix.trials.map(t => t.file)].sort());
    }
    const held = join(f.root, 'held'); await mkdir(held);
    expect(await runRow({ ...row, maxBytes: 1 }, held, 'prepare')).toEqual(all);
  });
  it('evaluates all profiles after quality-only failures and never tests a lower rank after a passing choice', async () => {
    const f = await fixture(), row = f.rows[0]!, held = join(f.root, 'quality-held'); await mkdir(held);
    const result = await runRow({ ...row, rois: [{ name: 'Exact texture', kind: 'exact', x: 0, y: 0, width: 64, height: 64 }] }, held, 'prepare');
    expect(result.selected).toBeNull(); expect(result.trials).toHaveLength(4); expect(result.notAttempted).toEqual([]);
    expect(result.trials.every(t => t.bytes <= row.maxBytes && t.failures.includes('roi-exact: Exact texture'))).toBe(true);
    const scope: Scope = { version: 1, kind: 'web-delivery-prepared', manifestPath: f.manifest, inputPin: f.inputPin,
      manifest: { version: 1, kind: 'web-delivery-input', studio: null, rows: [row] }, identities: [], sourceTrees: [], policy: policyFor('first-passing'), results: [result] };
    const pin = sha256(json(scope)), review = { version: 1 as const, kind: 'web-delivery-review' as const, prepared: held, scopePin: pin, ids: [row.id] };
    expect(() => parseDecisions({ version: 1, kind: 'web-delivery-decisions', scopePin: pin, reviewPin: pin, examiner: 'Test only', acceptance: 'local-qa',
      items: [{ id: row.id, candidateSha256: null, decision: 'accept', fitted: true, native: true, rois: true, note: 'Test attempted promotion of an inexact hold.' }] }, review, pin, scope)).toThrow('acceptance-requires-selected-candidate-and-inspection');
    // The injected failure goes through jpeg-js, so this block forces the JS encoder (encodeOutput reads the setting per call).
    vi.stubEnv('GIMPSHOP_JPEG_ENCODER', 'js');
    const originalEncode = jpeg.encode;
    const encode = vi.spyOn(jpeg, 'encode').mockImplementation((image, quality) => {
      if (quality !== 98) throw new Error('injected-lower-profile-error');
      return originalEncode(image, quality);
    });
    try {
      const prefix = join(f.root, 'prefix'); await mkdir(prefix);
      const selected = await runRow(row, prefix, 'prepare');
      expect(selected.selected).toBe('q98.jpg'); expect(encode).toHaveBeenCalledTimes(1);
      expect(selected.notAttempted?.map(t => t.quality)).toEqual([95, 92, 88]);
      const all = join(f.root, 'all-error'); await mkdir(all);
      await expect(runRow(row, all, 'prepare', policyFor('all'))).rejects.toThrow('injected-lower-profile-error');
    } finally { encode.mockRestore(); vi.unstubAllEnvs(); }
  });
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

  it('retains upstream original-file checks after the technical studio verification returns', async () => {
    const f = await fixture(), source = join(f.root, 'studio-source'); await mkdir(source);
    const original = join(source, 'photo.png'); await writeFile(original, f.png);
    const logo = join(f.root, 'logo.png'); await writeFile(logo, encodeRgba8Png({ width: 2, height: 1, data: new Uint8Array([0, 0, 0, 255, 0, 0, 0, 0]) }));
    const studio = join(f.root, 'studio');
    await runAssets({ input: source, out: studio, assumeSrgb: true, allowHeld: false,
      job: { mode: 'mark', logo, anchor: 'bottom-right', inset: 1, opacity: 100 } });
    const intakeResult = await intake(studio, 4000, join(f.root, 'intake'));
    const bound = await inputs(intakeResult.manifest, intakeResult.inputPin); await bound.fence();
    const execute = workers.executeRow;
    const worker = vi.spyOn(workers, 'executeRow').mockImplementation(async (...args) => {
      const result = await execute(...args); await writeFile(original, f.png); return result;
    });
    try { await expect(prepare(intakeResult.manifest, intakeResult.inputPin, f.prepared)).rejects.toThrow(); }
    finally { worker.mockRestore(); }
    await expect(stat(join(f.prepared, 'COMPLETE.json'))).rejects.toThrow();
    await expect(bound.fence()).rejects.toThrow();
  }, 30000);

});
