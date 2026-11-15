import { readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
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
export async function withLibrary<T>(root: string, match: string, limit: number | undefined, run: (files: string[]) => Promise<T>, log = console.log): Promise<T | null> {
  const files = (await discoverPhotos(root, match)).slice(0, limit);
  if (!files.length) { log('No supported PNG, JPEG or WebP photos found; skipped (no browser started).'); return null; }
  return run(files);
}
