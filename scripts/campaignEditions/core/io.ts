import { lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createOutput, checkedOutput, writeExclusive, type OutputFolder } from '../../graphicsPack/files';
import { read, exactFiles } from '../../catalogCards/io';
import { snapshot, unchanged, outputPath, localPath, type Snapshot } from '../../graphicsIntake/paths';
import { CAPS, json, requireThat } from './contract';

export { read, exactFiles, writeExclusive };
export async function child(root: OutputFolder, name: string): Promise<OutputFolder> { return createOutput(await checkedOutput(root, name), 0); }
export async function fresh(destination: string, sources: string[]): Promise<OutputFolder> {
  const path = localPath(destination);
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
