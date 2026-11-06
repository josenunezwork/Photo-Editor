import { stopped } from './producerRuntime';
import { constants } from 'node:fs';
import { lstat, open, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { createOutput, checkedOutput, writeExclusive, type OutputFolder } from '../../graphicsPack/files';
import { read, exactFiles } from '../../catalogCards/io';
import { snapshot, unchanged, outputPath, localPath, type Snapshot } from '../../graphicsIntake/paths';
import { CAPS, json, requireThat } from './contract';

export { read, exactFiles, writeExclusive };
export async function child(root: OutputFolder, name: string): Promise<OutputFolder> { return createOutput(await checkedOutput(root, name), 0); }
export async function fresh(destination: string, sources: string[]): Promise<OutputFolder> {
  const path = localPath(destination);
  requireThat(!basename(path).startsWith('.'), 'hidden-output-refused');
  for (const source of sources) await outputPath(path, source);
  for (let parent = dirname(path);;) {
    const git = await lstat(join(parent, '.git')).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    requireThat(!git, 'campaign-artifacts-must-stay-outside-git');
    const next = dirname(parent); if (next === parent) break; parent = next;
  }
  return createOutput(path, CAPS.disk);
}
export async function readJson(path: string): Promise<unknown> { return JSON.parse((await read(path, CAPS.json)).toString('utf8')); }
export async function assertJson(path: string, value: unknown): Promise<void> {
  requireThat((await read(path, CAPS.json)).equals(Buffer.from(json(value))), 'private-record-mismatch');
}
export interface Tree { directories: { path: string; state: Snapshot }[] }
/** Capture a bounded tree before content reads, then fence every directory after the pass. */
export async function tree(root: string, cap = CAPS.sourceBytes): Promise<Tree> {
  const directories: Tree['directories'] = []; let count = 0, bytes = 0;
  async function walk(relative: string, depth: number): Promise<void> {
    requireThat(depth <= 4, 'tree-depth-cap');
    const state = await snapshot(join(root, relative));
    count += state.entries.length; requireThat(count <= CAPS.sourceEntries, 'tree-entry-cap');
    directories.push({ path: relative, state });
    for (const entry of state.entries) {
      if (entry.directory) await walk(relative ? `${relative}/${entry.name}` : entry.name, depth + 1);
      else { bytes += entry.size; requireThat(bytes <= cap, 'tree-byte-cap'); }
    }
  }
  await walk('', 0); return { directories };
}
export async function fence(root: string, before: Tree): Promise<void> {
  for (const dir of before.directories) await unchanged(join(root, dir.path), dir.state);
}
/** Only the completion entry and its parent's entry-count metadata may differ from the checked tree. */
export async function fenceCompleted(root: string, before: Tree): Promise<void> {
  for (const dir of before.directories) {
    if (dir.path) { await unchanged(join(root, dir.path), dir.state); continue; }
    const after = await snapshot(root), entries = after.entries.filter(entry => entry.name !== 'COMPLETE.json');
    const originalIdentity = dir.state.rootIdentity.split(':'), currentIdentity = after.rootIdentity.split(':');
    // APFS counts the added regular entry in directory nlink; other filesystems leave it unchanged.
    const addedLinks = BigInt(currentIdentity[3]!) - BigInt(originalIdentity[3]!);
    requireThat(after.entries.length === entries.length + 1
      && currentIdentity.slice(0, 3).join(':') === originalIdentity.slice(0, 3).join(':')
      && (addedLinks === 0n || addedLinks === 1n)
      && JSON.stringify(entries) === JSON.stringify(dir.state.entries), 'completion-tree-changed');
  }
}
/** A failed final fence retracts only the marker opened by this operation. */
export async function complete<T>(root: OutputFolder, marker: unknown, validate: () => Promise<T>): Promise<T> {
  const path = await checkedOutput(root, 'COMPLETE.json');
  const file = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  const owned = await file.stat({ bigint: true });
  async function sameMarker(): Promise<boolean> {
    await checkedOutput(root, 'COMPLETE.json');
    const current = await lstat(path, { bigint: true }).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    return !!current && current.isFile() && current.dev === owned.dev && current.ino === owned.ino;
  }
  try {
    await file.writeFile(json(marker)); await file.sync();
    const sealed = await file.stat({ bigint: true });
    requireThat(await sameMarker(), 'completion-marker-replaced');
    const result = await validate();
    requireThat(await sameMarker(), 'completion-marker-replaced');
    const current = await lstat(path, { bigint: true });
    requireThat(current.nlink === 1n && current.mode === sealed.mode && current.size === sealed.size
      && current.mtimeNs === sealed.mtimeNs && current.ctimeNs === sealed.ctimeNs, 'completion-marker-changed');
    stopped(); return result;
  } catch (error) {
    if (await sameMarker().catch(() => false)) await unlink(path);
    throw error;
  } finally { await file.close(); }
}
export async function exactPublic(root: string, paths: string[]): Promise<void> {
  const folders = ['square', 'story', 'banner'].filter(c => paths.some(p => p.startsWith(c + '/')));
  await exactFiles(root, [...folders, ...(paths.includes('buyer-line-sheet.pdf') ? ['buyer-line-sheet.pdf'] : [])]);
  for (const folder of folders) await exactFiles(join(root, folder), paths.filter(p => p.startsWith(folder + '/')).map(p => p.slice(folder.length + 1)));
}
export async function publicFolders(root: OutputFolder, channels: string[]): Promise<Map<string, OutputFolder>> {
  const folders = new Map<string, OutputFolder>(); folders.set('', root);
  for (const channel of channels) folders.set(channel, await child(root, channel));
  return folders;
}
export async function writePublic(folders: Map<string, OutputFolder>, path: string, bytes: Buffer): Promise<void> {
  const parts = path.split('/'), name = parts.pop()!, folder = folders.get(parts.join('/'));
  requireThat(folder, 'unknown-public-folder'); await writeExclusive(folder, name, bytes);
}
