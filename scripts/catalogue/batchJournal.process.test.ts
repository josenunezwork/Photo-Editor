import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { BatchJournal, batchLock, type BatchRow } from './batchJournal';
import { hash } from './identity';
import { example } from './sharedOverlayTestFixture';

const execute = promisify(execFile);
const names = ['a.png', 'b.png', 'c.png', 'd.png', 'e.png', 'f.png', 'g.png', 'h.png'];
const cli = resolve('scripts/catalogue/consistencyCli.ts');
const viteNode = resolve('node_modules/vite-node/vite-node.mjs');

const readRows = async (destination: string): Promise<BatchRow<unknown>[]> =>
  (await readFile(join(destination, 'rows.ndjson'), 'utf8')).trim().split('\n').map(line => JSON.parse(line) as BatchRow<unknown>);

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

it('resumes the overlay CLI after three SIGKILL points around atomic publish and row sync', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = await mkdtemp(resolve('.tmp/batch-crash-'));
  try {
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
    for (const point of ['before-rename', 'after-rename', 'after-sync']) await interruptedRun(root, input, clean, point);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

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
