import { readdir, readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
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
  const result: string[] = [];
  async function visit(dir: string) {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT' && dir === root) return; throw error; }
    for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const path = join(dir, entry.name);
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
  const resolvedRoot = resolve(root);
  try { if (!(await stat(resolvedRoot)).isDirectory()) return []; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
  const text = await readFile(listFile, 'utf8');
  const seen = new Set<string>(), result: string[] = [];
  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const full = resolve(resolvedRoot, line);
    const normalized = relative(resolvedRoot, full).split('\\').join('/');
    if (!normalized || normalized.startsWith('..') || isAbsolute(normalized) || isAbsolute(line)) {
      throw Error('Listed photo must stay inside the library root: ' + line);
    }
    if (!/\.(jpe?g|png|webp)$/iu.test(normalized)) throw Error('Unsupported listed photo format: ' + line);
    if (!globMatches(normalized, match) || seen.has(full)) continue;
    let info;
    try { info = await stat(full); }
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
