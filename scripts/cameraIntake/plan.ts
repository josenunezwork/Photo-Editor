import { extname, join } from 'node:path';
import { sha256 } from '../graphicsPack/contract';
import { assertOutsideOutput } from '../graphicsPack/files';
import { fold, snapshot, unchanged, type Snapshot } from '../graphicsIntake/paths';
import { fileIdentity, readFile } from '../studioAssets/io';
import { BOUNDS, METHOD, Refusal, deadline, parseOptions, refuse, type Options } from './contract';
import { admitJpeg, type Admission } from './jpeg';

export type Evidence = Omit<Admission, 'carrier'>;
export interface Source {
  name: string; identity: string; size: number; sha256: string | null;
  status: 'candidate' | 'held' | 'skipped'; reason: string | null; admission: Evidence | null;
}
export interface Plan {
  method: string; options: Options; snapshot: Snapshot; sources: Source[];
  totalBytes: number; totalPixels: number; workBound: number; diskBound: number;
}
export function outputName(source: Source): string { return source.name.slice(0, -extname(source.name).length) + '.png'; }

async function readSource(path: string, size: number, identity: string): Promise<Buffer> {
  if (size !== 0) return readFile(path, BOUNDS.sourceBytes, identity);
  if (await fileIdentity(path) !== identity) refuse('original-changed');
  return Buffer.alloc(0);
}

export async function buildPlan(raw: Options, started: number): Promise<Plan> {
  const options = parseOptions(raw), before = await snapshot(options.input);
  assertOutsideOutput(options.out, options.input);
  if (before.entries.length > BOUNDS.entries) refuse('source-count-limit');
  const sources: Source[] = [], stems = new Set<string>();
  let totalBytes = 0, totalPixels = 0, workBound = 0, diskBound = BOUNDS.receiptBytes * 4;
  for (const entry of before.entries) {
    deadline(started);
    const source: Source = { name: entry.name, identity: entry.identity, size: entry.size, sha256: null,
      status: 'skipped', reason: entry.directory ? 'subfolder-not-traversed' : 'non-jpeg-extension', admission: null };
    if (!entry.directory && /\.jpe?g$/iu.test(entry.name)) {
      const name = outputName(source), key = fold(name);
      if (stems.has(key)) refuse('output-basename-collision');
      if (Buffer.byteLength(name) > 255 || !/^[\p{L}\p{N}][\p{L}\p{N}\p{M}._() -]*\.png$/u.test(name)
        || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(name)) refuse('unsafe-output-basename');
      stems.add(key);
      totalBytes += entry.size;
      if (entry.size > BOUNDS.sourceBytes || totalBytes > BOUNDS.totalBytes) refuse('source-byte-limit');
      const bytes = await readSource(join(options.input, entry.name), entry.size, entry.identity);
      source.sha256 = sha256(bytes);
      try {
        const { carrier: _carrier, ...admission } = admitJpeg(bytes, options.assumeSrgb);
        source.admission = admission; source.status = 'candidate'; source.reason = null;
        const pixels = admission.info.width * admission.info.height;
        totalPixels += pixels; workBound += pixels * 6 + 640 * 640;
        diskBound += pixels * 5 + 640 * 640 * 5;
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        source.status = 'held'; source.reason = error.category;
      }
    }
    sources.push(source);
  }
  if (!sources.some(s => s.status !== 'skipped')) refuse('no-jpeg-candidates');
  if (totalPixels > BOUNDS.pixels || workBound > BOUNDS.work || diskBound > BOUNDS.disk) refuse('aggregate-resource-limit');
  await unchanged(options.input, before);
  return { method: METHOD, options, snapshot: before, sources, totalBytes, totalPixels, workBound, diskBound };
}
export async function sourceBytes(plan: Plan, source: Source): Promise<Buffer> {
  const bytes = await readSource(join(plan.options.input, source.name), source.size, source.identity);
  if (sha256(bytes) !== source.sha256) refuse('original-changed');
  return bytes;
}
export async function sourceFence(plan: Plan): Promise<void> {
  await unchanged(plan.options.input, plan.snapshot);
  for (const source of plan.sources) if (source.sha256) await sourceBytes(plan, source);
  await unchanged(plan.options.input, plan.snapshot);
}
