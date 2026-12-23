import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink, link, stat, realpath, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { runAssets } from '../studioAssets/main';
import * as studioAssets from '../studioAssets/main';
import { prepare, checkPrepared, intake } from './prepare';
import { reviewSubset, parseDecisions } from './review';
import { publish, verify } from './delivery';
import { json, sha256, type Row, type Scope, type Manifest } from './contract';
import { runRow } from './row';
import * as workers from './workerClient';
import * as completion from '../campaignEditions/core/io';
import * as source from './source';
import * as io from './io';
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
  it('refuses omitted higher profiles and unknown policy identities even with newly computed scope pins', async () => {
    const f = await fixture(), p = await prepare(f.manifest, f.inputPin, f.prepared);
    const path = join(f.prepared, 'scope.json'), raw = JSON.parse(await readFile(path, 'utf8')) as Scope;
    const changed = { ...raw, policy: { ...raw.policy, whole: 0 } }, bytes = json(changed);
    await writeFile(path, bytes);
    await expect(checkPrepared(f.prepared, sha256(bytes))).rejects.toThrow('unsupported-quality-or-profile-policy');
    for (const patch of [{ trials: raw.results[0]!.trials.slice(1) }, { selected: 'q88.jpg' }, { notAttempted: [] }]) {
      const forged = json({ ...raw, results: [{ ...raw.results[0], ...patch }, ...raw.results.slice(1)] });
      await writeFile(path, forged);
      await expect(checkPrepared(f.prepared, sha256(forged))).rejects.toThrow('prepared-scope-or-source-changed');
    }
    await writeFile(path, json(raw));
    await rm(join(f.prepared, 'items', 'photo', 'q98.jpg'));
    await expect(checkPrepared(f.prepared, p.scopePin)).rejects.toThrow();
  });
  it('runs four real 4:4:4 trials, retains alpha bytes, publishes exact subset and verifies the strict ZIP', async () => {
    const f = await fixture(), p = await prepare(f.manifest, f.inputPin, f.prepared, 'all');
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
    const upstream = vi.spyOn(studioAssets, 'verifyAssets');
    try {
      const p = await prepare(result.manifest, result.inputPin, f.prepared);
      expect(upstream).toHaveBeenCalledTimes(1);
      await checkPrepared(f.prepared, p.scopePin); expect(upstream).toHaveBeenCalledTimes(2);
      await reviewSubset(f.prepared, p.scopePin, ['001-mark'], join(f.root, 'review'));
      expect(upstream).toHaveBeenCalledTimes(3);
    } finally { upstream.mockRestore(); }
    await writeFile(join(studio, 'deliverables', '001-mark.png'), f.png);
    await expect(prepare(result.manifest, result.inputPin, join(f.root, 'bad-prepare'))).rejects.toThrow();
    await expect(stat(join(f.root, 'bad-prepare'))).rejects.toThrow();
    await expect(intake(studio, 4000, join(f.root, 'bad-intake'))).rejects.toThrow();
  }, 30000);

});

describe('prepare.admission.process', () => {
  const roots: string[] = [];
  afterEach(async () => {
    vi.restoreAllMocks();
    for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
  });
  async function fixture() {
    const root = await mkdtemp(join(process.env.WEB_DELIVERY_TEST_ROOT ?? await realpath(tmpdir()), 'admission-test-'));
    roots.push(root);
    const images = join(root, 'images'); await mkdir(images);
    const image = join(images, 'photo.png');
    const png = encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([153, 27, 241, 0]) });
    await writeFile(image, png);
    const manifest: Manifest = { version: 1, kind: 'web-delivery-input', studio: null, rows: [{
      id: 'photo', name: 'photo', path: image, sha256: sha256(png), colorSpace: 'srgb',
      maxBytes: 1000, role: 'lossless-artwork', rois: [],
    }] };
    const path = join(root, 'input.json'), bytes = json(manifest);
    await writeFile(path, bytes);
    return { root, images, image, png, manifest, path, bytes, pin: sha256(bytes), out: join(root, 'prepared') };
  }

  describe('private same-operation admission', () => {
    it('admits exactly once per prepare and never carries context into public checking or another operation', async () => {
      const f = await fixture(), admitted = vi.spyOn(source, 'inputs');
      const p = await prepare(f.path, f.pin, f.out);
      expect(admitted).toHaveBeenCalledTimes(1);
      const saved = await admitted.mock.results[0]!.value;
      const scope = await checkPrepared(f.out, p.scopePin);
      expect(scope.manifest).toEqual(f.manifest); expect(admitted).toHaveBeenCalledTimes(2);
      const second = await prepare(f.path, f.pin, join(f.root, 'second'));
      expect(second.scopePin).toBe(p.scopePin); expect(admitted).toHaveBeenCalledTimes(3);
      admitted.mockRejectedValue(new Error('external-admission-required'));
      // Extra JavaScript arguments cannot inject the former replay flag or a saved admission.
      await expect(Reflect.apply(checkPrepared, undefined, [f.out, p.scopePin, false, false, { source: saved, inputPin: f.pin }]))
        .rejects.toThrow('external-admission-required');
      await expect(reviewSubset(f.out, p.scopePin, ['photo'], join(f.root, 'review'))).rejects.toThrow('external-admission-required');
      await expect(prepare(f.path, f.pin, join(f.root, 'third'))).rejects.toThrow('external-admission-required');
    });

    it.each(['manifest-content', 'manifest-replacement', 'image-replacement', 'source-inventory', 'stop'] as const)(
      'refuses %s after worker completion and admits a fresh retry', async (mutation) => {
        const f = await fixture(), execute = workers.executeRow, admitted = vi.spyOn(source, 'inputs');
        const worker = vi.spyOn(workers, 'executeRow').mockImplementation(async (...args) => {
          const result = await execute(...args);
          if (mutation === 'manifest-content') await writeFile(f.path, json({ ...f.manifest, studio: { root: f.images, receiptSha256: f.pin, reportSha256: f.pin } }));
          if (mutation === 'manifest-replacement' || mutation === 'image-replacement') {
            const target = mutation === 'manifest-replacement' ? f.path : f.image;
            const replacement = join(f.root, 'replacement'); await writeFile(replacement, await readFile(target)); await rename(replacement, target);
          }
          if (mutation === 'source-inventory') await writeFile(join(f.images, 'added.txt'), 'changed inventory');
          if (mutation === 'stop') await writeFile(join(f.out, 'STOP'), 'stop');
          return result;
        });
        await expect(prepare(f.path, f.pin, f.out)).rejects.toThrow(/changed|STOP/u);
        expect(admitted).toHaveBeenCalledTimes(1);
        await expect(stat(join(f.out, 'COMPLETE.json'))).rejects.toThrow();
        worker.mockRestore();
        if (mutation === 'manifest-content') await writeFile(f.path, f.bytes);
        if (mutation === 'source-inventory') await rm(join(f.images, 'added.txt'));
        await expect(prepare(f.path, f.pin, f.out)).rejects.toThrow('exists');
        const p = await prepare(f.path, f.pin, join(f.root, 'retry'));
        expect(admitted).toHaveBeenCalledTimes(3);
        expect((await checkPrepared(join(f.root, 'retry'), p.scopePin)).manifest).toEqual(f.manifest);
        expect(admitted).toHaveBeenCalledTimes(4);
      },
    );

    it.each(['path', 'pin'] as const)(
      'binds completion to the admitted %s even across a raced scope read', async (mutation) => {
        const f = await fixture(), read = io.readJson;
        const alias = join(f.root, 'other-input.json'); await writeFile(alias, f.bytes);
        vi.spyOn(io, 'readJson').mockImplementation(async (path) => {
          const raw = await read(path);
          if (path !== join(f.out, 'scope.json')) return raw;
          const scope = raw as Scope;
          if (mutation === 'path') return { ...scope, manifestPath: alias };
          return { ...scope, inputPin: '0'.repeat(64) };
        });
        // The pinned first read stays genuine; the parsed second read is the raced, untrusted record.
        await expect(prepare(f.path, f.pin, f.out)).rejects.toThrow('prepared-input-context-mismatch');
        await expect(stat(join(f.out, 'COMPLETE.json'))).rejects.toThrow();
      },
    );

    it.each(['manifest', 'image'] as const)('rehashes admitted %s bytes at completion', async (target) => {
      const f = await fixture(), read = io.readFile;
      const path = target === 'manifest' ? f.path : f.image;
      let reads = 0;
      vi.spyOn(io, 'readFile').mockImplementation(async (...args) => {
        const bytes = await read(...args);
        if (args[0] === path && args[2] !== undefined && ++reads === 2) {
          const altered = Buffer.from(bytes); altered[altered.length - 1] = altered[altered.length - 1]! ^ 1; return altered;
        }
        return bytes;
      });
      await expect(prepare(f.path, f.pin, f.out)).rejects.toThrow(target === 'manifest' ? 'input-pin-mismatch' : 'approved-source-sha256-changed');
      expect(reads).toBe(2);
      await expect(stat(join(f.out, 'COMPLETE.json'))).rejects.toThrow();
    });

    it.each(['source', 'identity', 'tree', 'wire-context'] as const)('refuses a replaced %s in the scope file', async (mutation) => {
      const f = await fixture(), write = io.writeExclusive;
      vi.spyOn(io, 'writeExclusive').mockImplementation(async (root, name, bytes) => {
        if (name === 'scope.json') {
          const scope = JSON.parse(bytes.toString()) as Scope;
          const changed = mutation === 'source' ? { ...scope, manifest: { ...scope.manifest, studio: { root: f.images, receiptSha256: f.pin, reportSha256: f.pin } } }
            : mutation === 'identity' ? { ...scope, identities: [] }
              : mutation === 'tree' ? { ...scope, sourceTrees: [] }
                : { ...scope, admission: { inputPin: f.pin } };
          return write(root, name, json(changed));
        }
        return write(root, name, bytes);
      });
      await expect(prepare(f.path, f.pin, f.out)).rejects.toThrow('scope-pin-mismatch');
      await expect(stat(join(f.out, 'COMPLETE.json'))).rejects.toThrow();
    });

    it('does not retain an aborted admission and refuses incomplete public checking', async () => {
      const f = await fixture(), admitted = vi.spyOn(source, 'inputs');
      const worker = vi.spyOn(workers, 'executeRow').mockRejectedValue(new Error('worker-deadline'));
      await expect(prepare(f.path, f.pin, f.out)).rejects.toThrow('worker-deadline');
      await expect(stat(join(f.out, 'COMPLETE.json'))).rejects.toThrow();
      worker.mockRestore();
      const p = await prepare(f.path, f.pin, join(f.root, 'retry'));
      expect(admitted).toHaveBeenCalledTimes(2);
      await rm(join(f.root, 'retry', 'COMPLETE.json'));
      await expect(checkPrepared(join(f.root, 'retry'), p.scopePin)).rejects.toThrow();
      expect(admitted).toHaveBeenCalledTimes(3);
    });

    it.each(['checker-exit', 'final-seal'] as const)('keeps the %s source fence and retracts a failed seal', async (phase) => {
      const f = await fixture();
      if (phase === 'checker-exit') {
        const inventory = io.inventory;
        vi.spyOn(io, 'inventory').mockImplementation(async (...args) => {
          await inventory(...args);
          if (args[0] === f.out) await writeFile(f.image, f.png);
        });
      } else {
        const complete = completion.complete;
        vi.spyOn(completion, 'complete').mockImplementation(async (root, marker, validate) => complete(root, marker, async () => {
          await writeFile(f.image, f.png); return validate();
        }));
      }
      await expect(prepare(f.path, f.pin, f.out)).rejects.toThrow('immutable-input-changed');
      await expect(stat(join(f.out, 'COMPLETE.json'))).rejects.toThrow();
    });
  });
});
