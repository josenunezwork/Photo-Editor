import { mkdtemp, mkdir, writeFile, readFile, realpath, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import * as completion from '../campaignEditions/core/io';
import * as source from './source';
import * as workers from './workerClient';
import * as io from './io';
import { prepare, checkPrepared } from './prepare';
import { reviewSubset } from './review';
import { json, sha256, type Manifest, type Scope } from './contract';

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
