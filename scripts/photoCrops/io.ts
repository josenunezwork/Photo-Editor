import { lstat, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOutput, noSymlinks, writeExclusive, outputIdentity, assertOutsideOutput, type OutputFolder } from '../graphicsPack/files';
import { outputPath, localPath, type Entry, type Snapshot } from '../graphicsIntake/paths';
import { readFile, digest, fileIdentity, type Digest } from '../studioAssets/io';
import { hashBoundedFile } from '../studioProof/io';
import { namesIn } from '../graphicsIntake/paths';
import { CAPS, demand, exactKeys, hash, json, parse, sha256 } from './contract';
export { readFile, writeExclusive, outputIdentity, localPath, digest };
export const moduleRoot = dirname(fileURLToPath(import.meta.url));
const repo = resolve(moduleRoot, '../..');
/**
 * The photos in a flat folder. Shop downloads carry names such as `mug_600x@2x.jpg` and `cup+lid.jpg`, so any printable
 * name is taken: outputs are named by photo number, never by these. Hidden files (`.DS_Store`) are not photos.
 */
export async function snapshot(root: string): Promise<Snapshot> {
  await noSymlinks(root);
  const info = await lstat(root, { bigint: true }); demand(info.isDirectory(), 'source-root-must-be-directory');
  const entries: Entry[] = [];
  for (const name of (await namesIn(root, false)).filter(n => !n.startsWith('.'))) {
    demand(name.length <= 255 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name), 'name-has-control-characters: ' + JSON.stringify(name));
    demand(!(await lstat(join(root, name))).isDirectory(), 'subfolder-in-input: ' + JSON.stringify(name) + '. Put the photos directly in one folder.');
    const identity = await fileIdentity(join(root, name));
    entries.push({ name, directory: false, size: Number(identity.split(':')[4]), identity });
  }
  return { rootIdentity: [info.dev, info.ino, info.mode, info.nlink, info.size, info.mtimeNs, info.ctimeNs].join(':'), entries };
}
export async function unchanged(root: string, before: Snapshot): Promise<void> {
  demand(json(await snapshot(root)) === json(before), 'source-tree-changed-during-preparation');
}
export async function implementation(): Promise<string> {
  const files = (await readdir(moduleRoot)).filter(n => /\.(ts|js)$/u.test(n) && !/test|qualif|oracle/u.test(n)).map(n => join(moduleRoot, n));
  const seen = new Set<string>(), hashes: { file: string; sha256: string }[] = [];
  while (files.length) {
    const file = files.pop()!; if (seen.has(file)) continue; seen.add(file);
    const bytes = await readFile(file, 4 * CAPS.json); hashes.push({ file: file.slice(repo.length), sha256: sha256(bytes) });
    for (const match of bytes.toString().matchAll(/(?:from\s*|import\s*)['"]([^'"]+)['"]/gu)) {
      const spec = match[1]!;
      if (!spec.startsWith('.') && !spec.startsWith('@/')) continue;
      const base = spec.startsWith('@/') ? resolve(repo, 'src', spec.slice(2)) : resolve(dirname(file), spec);
      const choices = [base, base + '.ts', join(base, 'index.ts')];
      for (const p of choices) { const s = await lstat(p).catch(() => null); if (s?.isFile()) { files.push(p); break; } }
    }
  }
  hashes.push({ file: '/package-lock.json', sha256: sha256(await readFile(join(repo, 'package-lock.json'), 4 * CAPS.json)) });
  return hash(hashes.sort((a, b) => a.file.localeCompare(b.file)));
}
export async function fresh(path: string, roots: string[], files: string[], reservation: number): Promise<OutputFolder> {
  const out = localPath(path); demand(reservation <= CAPS.output, 'job-disk-limit');
  for (const root of roots) { await outputPath(out, root); assertOutsideOutput(out, root); }
  for (const file of files) assertOutsideOutput(out, file);
  return createOutput(out, reservation);
}
async function inventory(root: OutputFolder, files: Digest[], marker = false): Promise<void> {
  demand(json(await outputIdentity(root.path)) === json(root), 'output-folder-replaced');
  const actual: string[] = [];
  for (const name of await namesIn(root.path)) {
    const path = join(root.path, name), stat = await lstat(path);
    if (name === 'proof' || name === 'deliverables') {
      demand(stat.isDirectory() && !stat.isSymbolicLink(), 'invalid-output-subfolder');
      await outputIdentity(path);
      for (const child of await namesIn(path)) { await fileIdentity(join(path, child)); actual.push(`${name}/${child}`); }
    } else { await fileIdentity(path); actual.push(name); }
  }
  demand(json(actual.sort()) === json([...files.map(f => f.file), ...(marker ? ['COMPLETE.json'] : [])].sort()), 'unexpected-or-missing-output');
  for (const f of files) {
    const actual = await hashBoundedFile(join(root.path, f.file), f.bytes);
    demand(actual.bytes === f.bytes && actual.sha256 === f.sha256, 'output-digest-mismatch: ' + f.file);
  }
}
export async function stopped(root: string): Promise<void> {
  demand(!(await lstat(join(root, 'STOP.json')).catch(e => { if (e.code === 'ENOENT') return null; throw e; })), 'job-stopped');
}
export class Pass {
  private readonly start = performance.now();
  readonly metrics = { decodeCount: 0, decodeSeconds: 0, renderCount: 0, renderSeconds: 0, sourceBytes: 0, outputBytes: 0, wallSeconds: 0, historicalValidationCount: 0, historicalValidationSeconds: 0, historicalValidationBytes: 0 };
  readonly roots: string[] = [];
  private abort = false;
  private readonly onSignal = (): void => { this.abort = true; };
  constructor() { process.on('SIGINT', this.onSignal); process.on('SIGTERM', this.onSignal); }
  async check(): Promise<void> {
    await new Promise<void>(r => setImmediate(r));
    demand(!this.abort, 'operator-stopped');
    demand(process.memoryUsage().rss <= CAPS.rss && (performance.now() - this.start) / 1000 <= CAPS.seconds, 'runtime-memory-or-time-limit');
    for (const root of this.roots) await stopped(root);
  }
  finish() { this.metrics.wallSeconds = (performance.now() - this.start) / 1000; return this.metrics; }
  close() { process.off('SIGINT', this.onSignal); process.off('SIGTERM', this.onSignal); }
}
export class Artifact {
  readonly files: Digest[] = [];
  constructor(readonly folder: OutputFolder, readonly pass: Pass) { pass.roots.push(folder.path); }
  async write(name: string, bytes: string | Uint8Array) {
    await this.pass.check();
    const parts = name.split('/');
    demand(parts.length <= 2 && (parts.length === 1 || ['proof', 'deliverables'].includes(parts[0]!)), 'artifact-path-refused');
    const parent = parts.length === 2 ? await outputIdentity(join(this.folder.path, parts[0]!)) : this.folder;
    await writeExclusive(parent, parts.at(-1)!, bytes); this.files.push(digest(name, bytes));
  }
  async seal(plan: unknown) {
    await this.pass.check(); await inventory(this.folder, this.files);
    const marker = { version: 1, path: this.folder, plan: hash(plan), files: this.files };
    await writeExclusive(this.folder, 'COMPLETE.json', json(marker));
  }
}
export async function openArtifact(path: string): Promise<{ root: OutputFolder; plan: unknown; files: Digest[] }> {
  const root = await outputIdentity(localPath(path)); await stopped(root.path);
  const marker = parse(await readFile(join(root.path, 'COMPLETE.json'), CAPS.json));
  exactKeys(marker, ['version', 'path', 'plan', 'files']);
  demand(marker.version === 1 && json(marker.path) === json(root) && Array.isArray(marker.files) && marker.files.length <= CAPS.pairs * 2 + CAPS.photos + 20, 'invalid-completion');
  const files = marker.files.map((d): Digest => {
    exactKeys(d, ['file', 'bytes', 'sha256']);
    demand(typeof d.file === 'string' && /^(?:(?:proof|deliverables)\/)?[a-zA-Z0-9][a-zA-Z0-9._-]*$/u.test(d.file)
      && d.file !== 'COMPLETE.json' && Number.isSafeInteger(d.bytes) && Number(d.bytes) > 0 && Number(d.bytes) <= CAPS.output
      && typeof d.sha256 === 'string' && /^[a-f0-9]{64}$/u.test(d.sha256), 'invalid-file-inventory');
    return d as unknown as Digest;
  });
  demand(new Set(files.map(f => f.file)).size === files.length, 'duplicate-inventory');
  demand(files.reduce((sum, f) => sum + f.bytes, 0) <= CAPS.output, 'inventory-byte-limit');
  await inventory(root, files, true);
  const plan = parse(await readFile(join(root.path, 'plan.json'), CAPS.json));
  demand(hash(plan) === marker.plan, 'plan-seal-mismatch'); return { root, plan, files };
}
/** `readFile` refuses empty files; here one is a held photo, not a refused folder. */
export async function readPhoto(path: string, expected?: string): Promise<Buffer> {
  return (await lstat(path)).size ? readFile(path, CAPS.file, expected) : Buffer.alloc(0);
}
export async function sourceFence(root: string, state: Snapshot, photos: { name: string; sha256: string }[]) {
  await unchanged(root, state);
  for (const p of photos) demand(sha256(await readPhoto(join(root, p.name))) === p.sha256, 'source-byte-fence');
  await unchanged(root, state);
}
