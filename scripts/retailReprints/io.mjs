/** Fixed inventories and byte/identity fences for the local reprint stages. */
import path from 'node:path';
import { open, opendir, lstat, link, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sha, requireThat } from '../dataMerge/core.mjs';
import { safeDirectory, publish, publishJson } from '../dataMerge/files.mjs';
export { sha, requireThat, safeDirectory, publish, publishJson };
export const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
export const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const same = (a, b) => a.dev === b.dev && a.ino === b.ino;
export const identity = stat => ({ dev: stat.dev, ino: stat.ino });
export async function get(file, cap = 16 * 1024 * 1024) {
  await safeDirectory(path.dirname(path.resolve(file)));
  const before = await lstat(file);
  requireThat(before.isFile() && !before.isSymbolicLink(), 'Expected a regular file');
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | constants.O_NONBLOCK);
  try {
    const opened = await handle.stat();
    requireThat(opened.isFile() && same(before, opened) && opened.size > 0 && opened.size <= cap, 'Invalid file size, type or identity');
    const bytes = Buffer.alloc(opened.size); let at = 0;
    while (at < bytes.length) {
      const { bytesRead } = await handle.read(bytes, at, bytes.length - at, at);
      requireThat(bytesRead > 0, 'File changed during read'); at += bytesRead;
    }
    const extra = Buffer.alloc(1), ended = await handle.read(extra, 0, 1, bytes.length), after = await handle.stat();
    requireThat(ended.bytesRead === 0 && opened.size === after.size && opened.ctimeMs === after.ctimeMs && opened.mtimeMs === after.mtimeMs && same(opened, await lstat(file)), 'File changed during read');
    return bytes;
  } finally { await handle.close(); }
}
export const readJson = async file => JSON.parse((await get(file)).toString('utf8'));
export async function inventory(dir, shape) {
  await safeDirectory(dir);
  const before = await lstat(dir), expected = Object.keys(shape), actual = [];
  const iterator = await opendir(dir, { bufferSize: 4 });
  for await (const item of iterator) {
    actual.push(item.name);
    requireThat(actual.length <= expected.length && expected.includes(item.name), 'Unexpected directory inventory');
    const stat = await lstat(path.join(dir, item.name));
    requireThat(!stat.isSymbolicLink() && (shape[item.name] === null ? stat.isFile() : stat.isDirectory()), 'Invalid directory inventory');
  }
  requireThat(actual.length === expected.length, 'Missing directory inventory');
  const result = { '.': { identity: identity(before) } };
  let total = 0;
  for (const name of expected.sort()) {
    const file = path.join(dir, name);
    if (shape[name] !== null) {
      const nested = await inventory(file, shape[name]);
      for (const [key, value] of Object.entries(nested)) { result[`${name}/${key}`] = value; total += value.bytes || 0; }
    } else {
      const stat = await lstat(file), bytes = await get(file, name.endsWith('.pdf') ? 32 * 1024 * 1024 : 16 * 1024 * 1024);
      requireThat(same(stat, await lstat(file)), 'Inventory file changed');
      result[name] = { identity: identity(stat), bytes: bytes.length, sha256: sha(bytes) }; total += bytes.length;
    }
    requireThat(total <= 128 * 1024 * 1024, 'Inventory exceeds 128 MiB');
  }
  requireThat(same(before, await lstat(dir)), 'Inventory directory changed');
  return result;
}
export const shapeOf = names => Object.fromEntries(names.map(name => [name, null]));
const execute = promisify(execFile);
export async function tickets(...args) {
  const env = { ...process.env }; delete env.NODE_OPTIONS;
  try {
    await execute(process.execPath, [path.resolve(import.meta.dirname, '../retailTickets/cli.mjs'), ...args], {
      cwd: path.resolve(import.meta.dirname, '../..'), env, shell: false, timeout: 120000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024,
    });
  } catch (error) { throw Error(`Normal retail:tickets command failed: ${String(error.stderr || error.message).slice(0, 2000)}`); }
}
// Open handles keep captured inodes alive throughout the publication fence.
export async function holdIdentities(paths) {
  const handles = [];
  try {
    for (const file of [...new Set(paths)]) {
      const stat = await lstat(file);
      requireThat(!stat.isSymbolicLink() && (stat.isFile() || stat.isDirectory()), 'Invalid fenced path');
      const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | constants.O_NONBLOCK); handles.push({ file, handle, stat: await handle.stat() });
      requireThat(same(stat, handles.at(-1).stat), 'Fenced path changed');
    }
    return {
      async check() { for (const item of handles) requireThat(same(item.stat, await lstat(item.file)), 'Publication identity changed'); },
      async close() { await Promise.all(handles.map(item => item.handle.close())); },
    };
  } catch (error) { await Promise.all(handles.map(item => item.handle.close())); throw error; }
}
export async function marker(dir, approval, verify) {
  const directory = await lstat(dir), temp = path.join(dir, '.completed.json.pending'), final = path.join(dir, 'completed.json');
  const handle = await open(temp, 'wx', 0o600); const owned = await handle.stat(); let linked = false;
  try {
    await handle.writeFile(json({ version: 1, approval })); await handle.sync(); await verify(false);
    requireThat(same(directory, await lstat(dir)) && same(owned, await lstat(temp)), 'Publication directory changed');
    await link(temp, final); linked = true; await verify(true);
    requireThat(same(directory, await lstat(dir)) && same(owned, await lstat(temp)), 'Publication directory changed');
    requireThat(same(owned, await lstat(final)), 'Publication marker changed');
    // Removing the pending link is the commit point, after all fallible validation.
    // Interruption before it leaves an extra entry that standalone verification rejects.
    await unlink(temp);
  } catch (error) {
    // The open inode can be invalidated even if another process archives its directory.
    // Only our inode is touched; a replacement marker is never overwritten.
    if (linked) {
      const failed = json({ version: 1, failed: true });
      await handle.truncate(0); await handle.write(failed, 0, failed.length, 0); await handle.sync();
    }
    if (linked) { try { if (same(directory, await lstat(dir)) && same(owned, await lstat(final))) await unlink(final); } catch { /* A replaced marker belongs to another writer. */ } }
    throw error;
  } finally {
    try { if (same(directory, await lstat(dir)) && same(owned, await lstat(temp))) await unlink(temp); } catch { /* Completed or replaced temporary links are retained by their owner. */ }
    try { await handle.close(); } catch { /* Publication state is already determined; the descriptor owns no further work. */ }
  }
}
