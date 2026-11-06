import { extname, join } from 'node:path';
import { sha256 } from '../graphicsPack/contract';
import { assertOutsideOutput } from '../graphicsPack/files';
import { fold, snapshot, unchanged, type Snapshot } from '../graphicsIntake/paths';
import { fileIdentity, readFile } from '../studioAssets/io';
import { BOUNDS, Refusal, deadline, parseOptions, refuse, type Options } from './contract';
import { admitAppearance, type AppearanceAdmission } from './appearanceAdmission';

export const APPEARANCE_METHOD = 'camera-appearance-v1-srgb-native';
export interface AppearanceSource {
  id: string; name: string; identity: string; size: number; sha256: string | null;
  status: 'candidate' | 'held' | 'skipped'; reason: string | null; admission: AppearanceAdmission | null;
}
export interface AppearancePlan {
  method: string; options: Options; snapshot: Snapshot; sources: AppearanceSource[]; diskBound: number;
}
export async function appearanceBytes(plan: AppearancePlan, s: AppearanceSource): Promise<Buffer> {
  const path = join(plan.options.input, s.name);
  const b = s.size ? await readFile(path, BOUNDS.sourceBytes, s.identity) : Buffer.alloc(0);
  if (await fileIdentity(path) !== s.identity || sha256(b) !== s.sha256) refuse('original-changed');
  return b;
}
export async function appearanceFence(plan: AppearancePlan): Promise<void> {
  await unchanged(plan.options.input, plan.snapshot);
  for (const s of plan.sources) if (s.sha256) await appearanceBytes(plan, s);
  await unchanged(plan.options.input, plan.snapshot);
}
export async function appearancePlan(raw: Options, started: number): Promise<AppearancePlan> {
  const options = parseOptions(raw), before = await snapshot(options.input);
  assertOutsideOutput(options.out, options.input);
  if (before.entries.length > BOUNDS.entries) refuse('source-count-limit');
  const sources: AppearanceSource[] = [], names = new Set<string>();
  let bytes = 0, pixels = 0, work = 0, diskBound = BOUNDS.receiptBytes * 4;
  for (const [index, e] of before.entries.entries()) {
    deadline(started);
    const s: AppearanceSource = { id: `photo-${String(index + 1).padStart(3, '0')}`, name: e.name, identity: e.identity, size: e.size,
      sha256: null, status: 'skipped', reason: e.directory ? 'subfolder-not-traversed' : 'non-jpeg-extension', admission: null };
    if (!e.directory && /\.jpe?g$/iu.test(e.name)) {
      const stem = fold(e.name.slice(0, -extname(e.name).length));
      if (names.has(stem) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(stem)) refuse('unsafe-or-colliding-source-stem');
      names.add(stem); bytes += e.size;
      if (e.size > BOUNDS.sourceBytes || bytes > BOUNDS.totalBytes) refuse('source-byte-limit');
      const b = e.size ? await readFile(join(options.input, e.name), BOUNDS.sourceBytes, e.identity) : Buffer.alloc(0);
      s.sha256 = sha256(b);
      try {
        s.admission = admitAppearance(b, options.assumeSrgb); s.status = 'candidate'; s.reason = null;
        const area = s.admission.width * s.admission.height;
        pixels += area; work += area * (s.admission.scans + 6); diskBound += area * 10;
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        s.status = 'held'; s.reason = error.category;
      }
    }
    sources.push(s);
  }
  if (pixels > BOUNDS.pixels || work > BOUNDS.work || diskBound > BOUNDS.disk) refuse('aggregate-resource-limit');
  if (!sources.some(s => s.status !== 'skipped')) refuse('no-jpeg-candidates');
  await unchanged(options.input, before);
  return { method: APPEARANCE_METHOD, options, snapshot: before, sources, diskBound };
}
