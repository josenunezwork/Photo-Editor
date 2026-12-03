import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';

const heldOutPath = /hold[-_]?out|held[-_]?out/iu;
const repositoryPhotoFixtures = /(?:^|\/)tests\/fixtures\/photos(?:\/|$)/iu;

function isRepositoryPhotoFixture(path: string): boolean {
  return repositoryPhotoFixtures.test(path.replaceAll('\\', '/'));
}

export function globMatches(path: string, glob: string): boolean {
  const brace = /^(.*?)\{([^{}]+)\}(.*)$/u.exec(glob);
  if (brace) return brace[2]!.split(',').some(part => globMatches(path, brace[1]! + part + brace[3]!));
  let pattern = '^';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*' && glob[i + 1] === '*') { i++; if (glob[i + 1] === '/') { i++; pattern += '(?:.*/)?'; } else pattern += '.*'; }
    else if (c === '*') pattern += '[^/]*';
    else if (c === '?') pattern += '[^/]';
    else pattern += c.replace(/[|\\{}()[\]^$+?.]/g, '\\$&');
  }
  return new RegExp(pattern + '$', 'u').test(path);
}
export async function discoverPhotos(root: string, match = '**/*', warn = console.warn): Promise<string[]> {
  if (heldOutPath.test(root)) throw Error('Photo discovery refuses held-out paths.');
  if (isRepositoryPhotoFixture(resolve(root))) throw Error('Use --list to name photos in the repository fixture tree.');
  const physicalRoot = await realpath(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (physicalRoot === null) return [];
  if (heldOutPath.test(physicalRoot)) throw Error('Photo discovery refuses held-out paths.');
  if (isRepositoryPhotoFixture(physicalRoot)) throw Error('Use --list to name photos in the repository fixture tree.');
  const result: string[] = [];
  async function visit(dir: string) {
    if (isRepositoryPhotoFixture(resolve(dir)) || heldOutPath.test(dir)) return;
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT' && dir === root) return; throw error; }
    for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const path = join(dir, entry.name);
      if (heldOutPath.test(path)) continue;
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile() && globMatches(relative(root, path).split('\\').join('/'), match)) {
        if (/\.(jpe?g|png|webp)$/iu.test(entry.name)) result.push(path);
        else if (/\.avif$/iu.test(entry.name)) warn('Skipping unsupported AVIF photo (the automation bridge accepts PNG, JPEG and WebP): ' + path);
      }
    }
  }
  await visit(root); return result;
}
export async function readPhotoList(root: string, listFile: string, match = '**/*'): Promise<string[]> {
  if (heldOutPath.test(root) || heldOutPath.test(listFile)) throw Error('Photo lists refuse held-out paths.');
  const resolvedRoot = resolve(root);
  let physicalRoot: string;
  try {
    physicalRoot = await realpath(resolvedRoot);
    if (heldOutPath.test(physicalRoot)) throw Error('Photo lists refuse held-out paths.');
    if (!(await stat(physicalRoot)).isDirectory()) return [];
  }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
  const physicalList = await realpath(listFile);
  if (heldOutPath.test(physicalList)) throw Error('Photo lists refuse held-out paths.');
  const text = await readFile(physicalList, 'utf8');
  const seen = new Set<string>(), result: string[] = [];
  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (heldOutPath.test(line)) throw Error('Photo lists refuse held-out paths.');
    const full = resolve(resolvedRoot, line);
    const normalized = relative(resolvedRoot, full).split('\\').join('/');
    if (!normalized || normalized.startsWith('..') || isAbsolute(normalized) || isAbsolute(line)) {
      throw Error('Listed photo must stay inside the library root: ' + line);
    }
    if (!/\.(jpe?g|png|webp)$/iu.test(normalized)) throw Error('Unsupported listed photo format: ' + line);
    if (!globMatches(normalized, match) || seen.has(full)) continue;
    let info;
    try {
      const physicalPath = await realpath(full);
      if (heldOutPath.test(physicalPath)) throw Error('Photo lists refuse held-out paths.');
      const physicalRelative = relative(physicalRoot, physicalPath);
      if (physicalRelative.startsWith('..') || isAbsolute(physicalRelative)) {
        throw Error('Listed photo must stay inside the library root: ' + line);
      }
      info = await stat(physicalPath);
    }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw Error('Listed photo not found: ' + normalized); throw error; }
    if (!info.isFile()) throw Error('Listed photo is not a file: ' + normalized);
    seen.add(full); result.push(full);
  }
  return result;
}
export async function withLibrary<T>(
  root: string,
  match: string,
  limit: number | undefined,
  run: (files: string[]) => Promise<T>,
  log = console.log,
  list?: string,
): Promise<T | null> {
  const discovered = list ? await readPhotoList(root, list, match) : await discoverPhotos(root, match);
  const files = discovered.slice(0, limit);
  if (!files.length) { log('No supported PNG, JPEG or WebP photos found; skipped (no browser started).'); return null; }
  return run(files);
}
