import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtemp, writeFile, readFile, unlink, symlink, mkdir, rename } from 'node:fs/promises';
import { inventory, marker, shapeOf, holdIdentities } from './io.mjs';
const base = process.env.RETAIL_REPRINT_TEST_OUT;
const temporary = label => mkdtemp(path.join(base, `${label}-`));
test('inventory refuses extras and non-regular entries before reading', { skip: !base }, async () => {
  const dir = await temporary('inventory'), file = path.join(dir, 'report.json');
  await writeFile(file, '{}');
  const expected = shapeOf(['report.json']);
  const initial = await inventory(dir, expected);
  assert.equal(initial['report.json'].bytes, 2);
  await writeFile(path.join(dir, '.extra'), 'private');
  await assert.rejects(inventory(dir, expected), /Unexpected directory inventory/);
  await unlink(path.join(dir, '.extra')); await unlink(file); await mkdir(file);
  await assert.rejects(inventory(dir, expected), /Invalid directory inventory/);
  const linkDir = await temporary('symlink');
  await symlink(file, path.join(linkDir, 'report.json'));
  await assert.rejects(inventory(linkDir, expected), /Invalid directory inventory/);
});
test('late completion failure withdraws only its own marker and retains evidence', { skip: !base }, async () => {
  const dir = await temporary('marker-failure');
  await assert.rejects(marker(dir, '0'.repeat(64), async () => {
    await writeFile(path.join(dir, 'evidence.txt'), 'retain'); throw Error('late refusal');
  }), /late refusal/);
  await assert.rejects(readFile(path.join(dir, 'completed.json')), { code: 'ENOENT' });
  assert.equal(await readFile(path.join(dir, 'evidence.txt'), 'utf8'), 'retain');
});
test('late completion failure retains a marker replaced by another writer', { skip: !base }, async () => {
  const dir = await temporary('marker-replaced'), file = path.join(dir, 'completed.json');
  await assert.rejects(marker(dir, '0'.repeat(64), async completed => {
    if (!completed) return;
    await unlink(file); await writeFile(file, 'other writer'); throw Error('late refusal');
  }), /late refusal/);
  assert.equal(await readFile(file, 'utf8'), 'other writer');
});
test('publication fence rejects a same-byte inode replacement', { skip: !base }, async () => {
  const dir = await temporary('identity'), file = path.join(dir, 'source'); await writeFile(file, 'same');
  const fence = await holdIdentities([dir, file]);
  try { await unlink(file); await writeFile(file, 'same'); await assert.rejects(fence.check(), /identity changed/); }
  finally { await fence.close(); }
});
test('failed publication invalidates its marker even after the directory is archived', { skip: !base }, async () => {
  const dir = await temporary('archive'), archived = `${dir}-moved`;
  await assert.rejects(marker(dir, '0'.repeat(64), async completed => {
    if (!completed) return;
    await rename(dir, archived); throw Error('directory archived');
  }), /directory archived/);
  assert.deepEqual(JSON.parse(await readFile(path.join(archived, 'completed.json'), 'utf8')), { version: 1, failed: true });
});
