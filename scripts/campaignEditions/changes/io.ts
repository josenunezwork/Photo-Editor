import { join, dirname } from 'node:path';
import { read } from '../../catalogCards/io';
import { snapshot, unchanged, type Snapshot } from '../../graphicsIntake/paths';
import { createOutput, outputIdentity, writeExclusive, type OutputFolder } from '../../graphicsPack/files';
import { demand, hash, LIMITS, portable, type ReleaseFile } from './contract';

export { read, writeExclusive, outputIdentity };
export type Tree = Map<string, Snapshot>;
export async function tree(root: string, files: readonly string[]): Promise<Tree> {
  const directories = new Set<string>(['']);
  for (const file of files) {
    portable(file);
    for (let dir = dirname(file); dir !== '.'; dir = dirname(dir)) directories.add(dir);
  }
  demand(files.length <= LIMITS.files + 12 && new Set(files).size === files.length, 'tree-entry-cap-or-duplicates');
  const result: Tree = new Map();
  for (const dir of [...directories].sort()) {
    const state = await snapshot(join(root, dir));
    const wanted = [...files.filter(file => dirname(file) === (dir || '.')).map(file => file.slice(dir ? dir.length + 1 : 0)),
      ...[...directories].filter(child => child !== '' && dirname(child) === (dir || '.')).map(child => child.slice(dir ? dir.length + 1 : 0))].sort();
    demand(JSON.stringify(state.entries.map(entry => entry.name)) === JSON.stringify(wanted), 'unexpected-or-missing-package-files');
    for (const entry of state.entries) demand(entry.directory === directories.has(dir ? `${dir}/${entry.name}` : entry.name), 'unexpected-package-file-type');
    result.set(join(root, dir), state);
  }
  return result;
}
export async function stableTree(state: Tree): Promise<void> {
  for (const [dir, before] of state) await unchanged(dir, before);
}
export async function checkedFile(root: string, file: ReleaseFile): Promise<Buffer> {
  portable(file.path);
  const bytes = await read(join(root, 'public', file.path), LIMITS.fileBytes);
  demand(bytes.length === file.bytes && hash(bytes) === file.sha256, 'admitted-file-digest-changed');
  return bytes;
}
export async function writePath(root: OutputFolder, path: string, bytes: Buffer): Promise<void> {
  portable(path);
  const parent = dirname(path);
  const checked = await outputIdentity(root.path);
  demand(checked.dev === root.dev && checked.ino === root.ino, 'output-root-replaced');
  await writeExclusive(parent === '.' ? root : await outputIdentity(join(root.path, parent)), path.slice(parent === '.' ? 0 : parent.length + 1), bytes);
}
export async function makeFolders(root: OutputFolder, files: readonly string[]): Promise<void> {
  const dirs = new Set<string>();
  for (const file of files) for (let dir = dirname(file); dir !== '.'; dir = dirname(dir)) dirs.add(dir);
  for (const dir of [...dirs].sort()) await createOutput(join(root.path, dir), 0);
}
