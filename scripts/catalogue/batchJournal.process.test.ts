import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { BatchJournal, SeparationCheckpoints, batchLock, refuseHeldOutPath, type BatchRow } from './batchJournal';
import { hash } from './identity';
import type { Manifest } from './report';
import { example } from './sharedOverlayTestFixture';

const execute = promisify(execFile);
const names = ['a.png', 'b.png', 'c.png', 'd.png', 'e.png', 'f.png', 'g.png', 'h.png'];
const cli = resolve('scripts/catalogue/consistencyCli.ts');
const viteNode = resolve('node_modules/vite-node/vite-node.mjs');

const readRows = async (destination: string): Promise<BatchRow<unknown>[]> =>
  (await readFile(join(destination, 'rows.ndjson'), 'utf8')).trim().split('\n').map(line => JSON.parse(line) as BatchRow<unknown>);

it('refuses an oversized checkpoint before reading and adds no bytes to a full campaign', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = refuseHeldOutPath(await mkdtemp(resolve('.tmp/catalogue-checkpoint-budget-')));
  try {
    const large = 'a'.repeat(64), next = 'b'.repeat(64);
    const initial = new SeparationCheckpoints(root);
    await initial.write(large, { saved: true });
    await expect(initial.read(large)).resolves.toEqual({ saved: true });
    await truncate(join(root, '.separation-checkpoints', large + '.bin'), 256 * 1024 ** 2);
    const resumed = new SeparationCheckpoints(root);
    await expect(resumed.read(large)).resolves.toBeUndefined();
    await resumed.write(next, { saved: true });
    expect(await readdir(join(root, '.separation-checkpoints'))).toEqual([large + '.bin']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

describe('resumes a CPU catalogue after interruption on either side of checkpoint publication', () => {
  // One clean run is shared; the two kill/resume scenarios use their own output folders and run side by side.
  let prepared = null as Promise<{ root: string; command: string[]; expected: Manifest['rows'][number] }> | null;
  const readRow = async (out: string) => {
    const manifest = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8')) as Manifest;
    return manifest.rows[0]!;
  };
  const prepare = () => prepared ??= (async () => {
    await mkdir('.tmp', { recursive: true });
    const root = refuseHeldOutPath(await mkdtemp(resolve('.tmp/catalogue-checkpoint-crash-')));
    const inputs = join(root, 'inputs'), spec = join(root, 'spec.json'), listings = join(root, 'listings.json');
    await mkdir(inputs);
    const width = 240, height = 240;
    const data = new Uint8Array(width * height * 4).fill(255);
    for (let y = 35; y < 205; y++) for (let x = 75; x < 165; x++) data.set([28, 50, 75, 255], (y * width + x) * 4);
    await writeFile(join(inputs, 'product.png'), encodeRgba8Png({ width, height, data }));
    await writeFile(listings, JSON.stringify({ listings: [{ id: 'p', title: 'Product', images: [{ path: 'product.png' }] }] }));
    await writeFile(spec, JSON.stringify({
      version: 1, background: '#ffffff', format: 'png', quality: 95, mark: null,
      sizes: [{ name: 'shop', width, height }], framing: { rule: 'centre', margin: 0.08 },
      filename: '{sku}-{size}.{ext}', blockingQc: [],
    }));
    const command = [viteNode, resolve('scripts/catalogue/cli.ts'), '--assets', inputs, '--listings', listings,
      '--spec', spec, '--local-only', '--on-error', 'report-and-continue'];
    const clean = join(root, 'clean');
    await execute(process.execPath, [...command, '--out', clean], { timeout: 90_000 });
    const expected = await readRow(clean);
    expect(expected.outputs).toHaveLength(1);
    return { root, command, expected };
  })();
  beforeAll(() => prepare(), 90_000);
  afterAll(async () => {
    if (prepared) await rm((await prepared.catch(() => ({ root: '' }))).root || '.tmp/none-', { recursive: true, force: true });
  });

  for (const point of ['before', 'after'] as const) {
    it.concurrent('resumes after a SIGKILL ' + point + ' checkpoint publication', async () => {
      const { root, command, expected } = await prepare();
      const hook = join(root, point + '.mjs'), out = join(root, point);
      await writeFile(hook, `
        import fs from 'node:fs/promises';
        import { syncBuiltinESMExports } from 'node:module';
        const rename = fs.rename;
        fs.rename = async (source, destination) => {
          if (!destination.includes('/.separation-checkpoints/')) return rename(source, destination);
          if (${JSON.stringify(point)} === 'after') await rename(source, destination);
          process.kill(process.pid, 'SIGKILL');
        };
        syncBuiltinESMExports();
      `);
      const args = [...command, '--out', out];
      await expect(execute(process.execPath, ['--import', hook, ...args], { timeout: 90_000 })).rejects.toMatchObject({ signal: 'SIGKILL' });
      expect(await readdir(join(out, '.batch-pending'))).toHaveLength(point === 'before' ? 1 : 0);
      expect(await readdir(join(out, '.separation-checkpoints'))).toHaveLength(point === 'before' ? 0 : 1);
      await expect(stat(join(out, 'manifest.json'))).rejects.toMatchObject({ code: 'ENOENT' });
      // The same command continues the run; it needs no flag.
      await execute(process.execPath, args, { timeout: 90_000 });
      const row = await readRow(out);
      expect(row.marketplace?.verdict).toEqual(expected.marketplace?.verdict);
      expect(row.outputs.map(output => output.sha256)).toEqual(expected.outputs.map(output => output.sha256));
      const report = JSON.parse(await readFile(join(out, row.evidenceDirectory, 'marketplace/report.json'), 'utf8'));
      expect(Object.hasOwn(report.images[0].timingsMs, 'segment')).toBe(point === 'before');
      expect(await readdir(join(out, '.batch-pending'))).toEqual([]);
      expect(await readdir(join(out, '.batch-locks'))).toEqual([]);
    }, 240_000);
  }
});

async function interruptedRun(root: string, input: string, clean: string, checkpoint: string) {
  const hook = join(root, checkpoint + '.mjs');
  await writeFile(hook, `
    import fs from 'node:fs/promises';
    import { syncBuiltinESMExports } from 'node:module';
    const checkpoint = ${JSON.stringify(checkpoint)};
    const rename = fs.rename;
    fs.rename = async (source, destination) => {
      if (!destination.endsWith('/images/b.png')) return rename(source, destination);
      if (checkpoint === 'before-rename') process.kill(process.pid, 'SIGKILL');
      await rename(source, destination);
      if (checkpoint === 'after-rename') process.kill(process.pid, 'SIGKILL');
    };
    const open = fs.open;
    fs.open = async (file, ...rest) => {
      const handle = await open(file, ...rest);
      if (checkpoint !== 'after-sync' || !String(file).endsWith('/rows.ndjson')) return handle;
      const writeFile = handle.writeFile.bind(handle);
      const sync = handle.sync.bind(handle);
      let target = false;
      handle.writeFile = (value, ...options) => {
        target = JSON.parse(String(value)).key === 'render:b.png';
        return writeFile(value, ...options);
      };
      handle.sync = async () => {
        await sync();
        if (target) process.kill(process.pid, 'SIGKILL');
      };
      return handle;
    };
    syncBuiltinESMExports();
  `);
  const out = join(root, checkpoint);
  const args = [viteNode, cli, '--input', input, '--out', out, '--remove-shared-overlay'];
  await expect(execute(process.execPath, ['--import', hook, ...args])).rejects.toMatchObject({ signal: 'SIGKILL' });
  expect(await readdir(join(out, '.batch-locks'))).toHaveLength(1);
  const first = await stat(join(out, 'images', 'a.png'));
  const b = await stat(join(out, 'images', 'b.png')).catch(() => null);
  expect(Boolean(b)).toBe(checkpoint !== 'before-rename');
  const prior = await readRows(out);
  expect(prior.map(row => row.key)).toEqual([
    ...names.map(name => 'sample:' + name), 'render:a.png',
    ...(checkpoint === 'after-sync' ? ['render:b.png'] : []),
  ]);
  await execute(process.execPath, [...args, '--resume']);
  expect((await stat(join(out, 'images', 'a.png'))).ino).toBe(first.ino);
  if (checkpoint === 'after-sync') expect((await stat(join(out, 'images', 'b.png'))).ino).toBe(b!.ino);
  const final = await readRows(out);
  expect(final.map(row => row.key)).toEqual([...names.map(name => 'sample:' + name), ...names.map(name => 'render:' + name)]);
  expect(final.filter(row => row.stage === 'render-overlay' && row.status === 'completed')).toHaveLength(6);
  expect(await readdir(join(out, '.batch-locks'))).toEqual([]);
  expect(await readdir(join(out, '.batch-pending'))).toEqual([]);
  expect((await readdir(join(out, 'images'))).sort()).toEqual(names);
  for (const name of names) {
    expect(hash(await readFile(join(out, 'images', name)))).toBe(hash(await readFile(join(clean, 'images', name))));
  }
  expect(await readFile(join(out, 'shared-overlay.json'), 'utf8')).toBe(await readFile(join(clean, 'shared-overlay.json'), 'utf8'));
}

describe('resumes the overlay CLI after three SIGKILL points around atomic publish and row sync', () => {
  // One clean run is shared; the three kill/resume scenarios use their own output folders and run side by side.
  let prepared = null as Promise<{ root: string; input: string; clean: string }> | null;
  const prepare = () => prepared ??= (async () => {
    await mkdir('.tmp', { recursive: true });
    const root = await mkdtemp(resolve('.tmp/batch-crash-'));
    const input = join(root, 'input'), clean = join(root, 'clean');
    await mkdir(input);
    for (const [index, name] of names.entries()) {
      const fault = index === 6 ? 'touch' : index === 7 ? 'covered' : undefined;
      const photo = example(index, 135 + (index % 6) * 20, index === 1 ? 1 : index === 2 ? -2 : 0, index === 1 ? .62 : .60, fault);
      await writeFile(join(input, name), photo.png);
    }
    await execute(process.execPath, [viteNode, cli, '--input', input, '--out', clean, '--remove-shared-overlay']);
    for (const name of names.slice(0, 6)) {
      expect(hash(await readFile(join(clean, 'images', name)))).not.toBe(hash(await readFile(join(input, name))));
    }
    return { root, input, clean };
  })();
  beforeAll(() => prepare(), 60_000);
  afterAll(async () => {
    if (prepared) await rm((await prepared.catch(() => ({ root: '' }))).root || '.tmp/none-', { recursive: true, force: true });
  });

  for (const point of ['before-rename', 'after-rename', 'after-sync']) {
    it.concurrent('resumes the overlay CLI after SIGKILL at ' + point, async () => {
      const { root, input, clean } = await prepare();
      await interruptedRun(root, input, clean, point);
    }, 60_000);
  }
});

it('excludes a live writer, repairs a torn append, and invalidates a changed or damaged row', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = await mkdtemp(resolve('.tmp/batch-rows-'));
  try {
    const legacy = join(root, 'catalogue.lock');
    await writeFile(legacy, JSON.stringify({ pid: process.pid }));
    await expect(batchLock(root)).rejects.toThrow('legacy catalogue process');
    const exited = await execute(process.execPath, ['-p', 'process.pid']);
    await writeFile(legacy, JSON.stringify({ pid: Number(exited.stdout) }));
    const unlock = await batchLock(root);
    await expect(batchLock(root)).rejects.toThrow('locked');
    const artifact = join(root, 'image.png');
    await writeFile(artifact, 'published');
    const journal = await BatchJournal.read(root);
    await journal.append({
      key: 'a', inputSha256: 'in', configSha256: 'config', stage: 'render', status: 'completed',
      durationMs: 1, reason: null, outputs: [{ path: basename(artifact), sha256: hash(Buffer.from('published')) }], result: true,
    });
    await writeFile(join(root, 'rows.ndjson'), '{"partial":', { flag: 'a' });
    const repaired = await BatchJournal.read(root);
    await expect(repaired.reuse('a', 'in', 'config')).resolves.toMatchObject({ result: true });
    await expect(repaired.reuse('a', 'changed', 'config')).resolves.toBeUndefined();
    await expect(repaired.reuse('a', 'in', 'changed')).resolves.toBeUndefined();
    await writeFile(artifact, 'damaged');
    await expect(repaired.reuse('a', 'in', 'config')).resolves.toBeUndefined();
    expect(await readRows(root)).toHaveLength(1);
    await unlock();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
