import { extname, join } from 'node:path';
import { reason, sha256 } from '../graphicsPack/contract';
import { inspectSource, type SourceInfo } from '../graphicsPack/decode';
import { assertOutsideOutput } from '../graphicsPack/files';
import { fold, snapshot, unchanged, type Snapshot } from '../graphicsIntake/paths';
import { BOUNDS, deadline, METHOD, parseOptions, type Options } from './contract';
import { fileIdentity, readFile } from './io';

export interface Source {
  name: string; identity: string; sha256: string | null; size: number;
  colourBasis: 'declared-srgb' | 'operator-assumed-srgb' | null;
  info: SourceInfo | null; reason: string | null; status: 'candidate' | 'held' | 'skipped';
}
export interface Logo { path: string; identity: string; sha256: string; info: SourceInfo; size: number; colourBasis: 'declared-srgb' | 'operator-assumed-srgb' }
export interface Plan {
  schemaVersion: 1; method: string; options: Options; snapshot: Snapshot; sources: Source[]; logo: Logo | null;
  totalSourceBytes: number; totalSourcePixels: number; workBound: number; diskBound: number;
}

function explicitSrgb(bytes: Buffer): boolean {
  for (let i = 8; i + 12 <= bytes.length; i += bytes.readUInt32BE(i) + 12) {
    if (bytes.toString('ascii', i + 4, i + 8) === 'sRGB') return true;
  }
  return false;
}

function admission(bytes: Buffer, extension: string, options: Options): SourceInfo {
  const info = inspectSource(bytes);
  if (info.format !== (extension === '.png' ? 'png' : 'jpeg')) throw new Error('extension-container-mismatch');
  if (!options.assumeSrgb && (info.format !== 'png' || !explicitSrgb(bytes))) throw new Error('srgb-assumption-required: --assume-srgb');
  return info;
}

export async function buildPlan(raw: Options, started: number): Promise<Plan> {
  const options = parseOptions(raw), before = await snapshot(options.input);
  if (before.entries.length > BOUNDS.entries) throw new Error('entry-count-limit');
  assertOutsideOutput(options.out, options.input);
  let logo: Logo | null = null;
  if (options.job.mode === 'mark') {
    assertOutsideOutput(options.out, options.job.logo);
    if (extname(options.job.logo).toLowerCase() !== '.png') throw new Error('logo-must-be-png');
    const identity = await fileIdentity(options.job.logo);
    const bytes = await readFile(options.job.logo, BOUNDS.sourceBytes, identity);
    const info = admission(bytes, '.png', options);
    if (info.width * info.height > 1_000_000) throw new Error('logo-pixel-limit');
    logo = { path: options.job.logo, identity, sha256: sha256(bytes), info, size: bytes.length,
      colourBasis: explicitSrgb(bytes) ? 'declared-srgb' : 'operator-assumed-srgb' };
  }
  const sources: Source[] = [], stems = new Set<string>();
  let totalSourceBytes = logo?.size ?? 0, totalSourcePixels = logo ? logo.info.width * logo.info.height : 0;
  let workBound = totalSourcePixels, diskBound = BOUNDS.receiptBytes * 3;
  for (const entry of before.entries) {
    deadline(started);
    const extension = extname(entry.name).toLowerCase(), path = join(options.input, entry.name);
    const selected = !entry.directory && ['.png', '.jpg', '.jpeg'].includes(extension);
    if (selected) {
      const stem = fold(entry.name.slice(0, -extension.length));
      if (stems.has(stem)) throw new Error('basename-collision: ' + entry.name);
      stems.add(stem);
    }
    const source: Source = { name: entry.name, identity: entry.identity, size: entry.size,
      sha256: null, info: null, colourBasis: null, status: 'skipped', reason: entry.directory ? 'subfolder-not-traversed' : 'unsupported-extension' };
    if (selected && logo?.identity !== entry.identity) {
      totalSourceBytes += entry.size;
      if (totalSourceBytes > BOUNDS.totalBytes) throw new Error('aggregate-source-byte-limit');
      const bytes = await readFile(path, BOUNDS.sourceBytes, entry.identity);
      source.sha256 = sha256(bytes); source.status = 'candidate'; source.reason = null;
      try {
        source.info = admission(bytes, extension, options);
        source.colourBasis = source.info.format === 'png' && explicitSrgb(bytes) ? 'declared-srgb' : 'operator-assumed-srgb';
        if (options.job.mode === 'trim' && source.info.format !== 'png') throw new Error('trim-requires-png');
      } catch (error) {
        if (error instanceof TypeError || error instanceof RangeError || reason(error) === 'source-dimensions-limit') throw error;
        source.status = 'held'; source.reason = reason(error);
      }
      if (source.status === 'candidate' && source.info) {
        const pixels = source.info.width * source.info.height;
        totalSourcePixels += pixels;
        const outputPixels = options.job.mode === 'trim'
          ? options.job.canvas ? options.job.canvas.width * options.job.canvas.height
            : Math.min(16_000_000, (source.info.width + 2 * options.job.padding) * (source.info.height + 2 * options.job.padding))
          : pixels;
        workBound += pixels + 2 * outputPixels + 5_000_000;
        diskBound += outputPixels * 5 + 24_000_000;
      }
    } else if (selected) source.reason = 'supplied-logo-not-a-photo';
    sources.push(source);
  }
  if (!sources.some(source => source.status !== 'skipped')) throw new Error('no-image-candidates');
  if (totalSourcePixels > BOUNDS.pixels || workBound > BOUNDS.work || diskBound > BOUNDS.disk) throw new Error('aggregate-pixel-work-or-storage-limit');
  await unchanged(options.input, before);
  if (logo && await fileIdentity(logo.path) !== logo.identity) throw new Error('logo-changed');
  return { schemaVersion: 1, method: METHOD, options, snapshot: before, sources, logo,
    totalSourceBytes, totalSourcePixels, workBound, diskBound };
}

export async function boundSource(plan: Plan, source: Source): Promise<Buffer> {
  const bytes = await readFile(join(plan.options.input, source.name), BOUNDS.sourceBytes, source.identity);
  if (sha256(bytes) !== source.sha256) throw new Error('source-sha256-changed');
  return bytes;
}

export async function boundLogo(logo: Logo): Promise<Buffer> {
  const bytes = await readFile(logo.path, BOUNDS.sourceBytes, logo.identity);
  if (sha256(bytes) !== logo.sha256) throw new Error('logo-sha256-changed');
  return bytes;
}

export async function sourceFence(plan: Plan): Promise<void> {
  await unchanged(plan.options.input, plan.snapshot);
  for (const source of plan.sources) if (source.sha256) await boundSource(plan, source);
  if (plan.logo) await boundLogo(plan.logo);
  await unchanged(plan.options.input, plan.snapshot);
}
