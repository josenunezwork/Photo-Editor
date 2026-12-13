// Review 3 (fable): a lift that is not at full effect cannot be added to the expected output, so off-set rows hold.
import { expect, it } from 'vitest';
import type { Raster, Rgb } from './layerProgramTypes';
import { prepareProjectRoleSample, runProjectRoleMethodPhoto, synthesizeProjectRoleMethod } from './projectMethodSynthesis';
import { runProjectRoleBatch, type ProjectRoleBatchRow } from './projectRoleBatch';
import { buildCatalogueFramingRoleProgram } from './roleProgram';
import type { RoleProgram } from './roleProgramTypes';

const base = buildCatalogueFramingRoleProgram({ name: 'Tone', width: 400, height: 400, margin: 0.08, removeCornerMarks: false });
const match = { id: 'tone', kind: 'adjust', intent: 'Match brightness.', where: { role: 'subject' },
  node: { type: 'exposure', params: { exposure: 0, blackLevel: 0 } },
  toneSync: { mode: 'set-median', maxExposureEv: 1, matchWhiteBalance: false, direction: 'neutral' } } as const;
/** Match brightness, then a fixed recorded lift on top of it (a second tone step the person did not sync). */
const lifted: RoleProgram = {
  ...base, templateId: 'tone-lift', pre: [],
  policies: { ...base.policies, toneSync: 'set-median' },
  post: [match, { id: 'lift', kind: 'adjust', intent: 'Lift.', where: { role: 'subject' },
    node: { type: 'exposure', params: { exposure: 0.6, blackLevel: 0 } } }],
};
/** Match brightness on a brightness-contrast step (recordedCompile binds set-median to any tone node type). */
const bc: RoleProgram = {
  ...lifted, templateId: 'tone-bc',
  post: [{ ...match, node: { type: 'brightness-contrast', params: { brightness: 0, contrast: 0 } } }],
};
type Photo = Readonly<{ source: Raster; subjectMask: Uint8Array; peopleChecked: 'clear' }>;
function photo(level: number, index: number): Photo {
  const width = 300 + index * 20;
  const height = 280 + index * 10;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([248, 249, 250, 255], i * 4);
  const subjectMask = new Uint8Array(width * height);
  const product: Rgb = [level, level + 12, Math.min(255, level + 30)];
  for (let y = Math.round(height * 0.2); y < Math.round(height * 0.8); y++) {
    for (let x = Math.round(width * 0.25); x < Math.round(width * 0.7); x++) {
      subjectMask[y * width + x] = 255;
      data.set([...product, 255], (y * width + x) * 4);
    }
  }
  return { source: { width, height, data }, subjectMask, peopleChecked: 'clear' };
}
async function run(program: RoleProgram, levels: number[], must = true) {
  const samples = [photo(60, 0), photo(64, 1), photo(68, 2)];
  const approvals = await Promise.all(samples.map((p, i) => prepareProjectRoleSample(program, { photoId: `d${i}`, ...p })));
  const method = (await synthesizeProjectRoleMethod(program, approvals))!;
  if (!method) return null;
  const pool: Record<string, Photo> = Object.fromEntries(levels.map((l, i) => [`q${i}`, photo(l, i)]));
  const set = Object.keys(pool);
  const reader = async (id: string) => pool[id]!;
  const recorded = await Promise.all(set.map(async id => (await runProjectRoleMethodPhoto(method, { photoId: id, ...pool[id]! })).confidence));
  const rows: ProjectRoleBatchRow[] = [];
  await runProjectRoleBatch(method, set, reader, row => { rows.push(row); });
  const outs = rows.map(r => r.confidence.metrics.exposureLog2!);
  const sorted = [...outs].sort((a, b) => a - b);
  const outMedian = sorted[Math.floor(sorted.length / 2)]!;
  return { recorded, rows, outMedian };
}
const lift = lifted.post[1]!;
const fixedBc = { id: 'bcfix', kind: 'adjust', intent: 'Brighten.', where: { role: 'subject' },
  node: { type: 'brightness-contrast', params: { brightness: 0.3, contrast: 0 } } } as const;


const wide = [30, 60, 64, 68, 120];
const mk = (id: string, ev: number, extra: object = {}, opacity?: number) => ({ ...lift, id, where: { role: 'subject' }, node: { type: 'exposure', params: { exposure: ev, blackLevel: 0 }, ...(opacity === undefined ? {} : { opacity }) }, ...extra }) as RoleProgram['post'][number];
const bcMatch = bc.post[0]!;
const cases: Array<[string, Partial<RoleProgram>, number[], string?, boolean?]> = [
  // Finding 1: a faded lift before or after a brightness-contrast Match must not release an off-set photo.
  ['u1 faded lift 0.8 op0 before bcMatch', { post: [mk('lifta', 0.8, {}, 0), bcMatch] }, [45, 60, 64, 68, 62]],
  ['u2 faded lift 0.8 op0.05 before bcMatch', { post: [mk('lifta', 0.8, {}, 0.05), bcMatch] }, [45, 60, 64, 68, 62, 40, 50]],
  ['u5 bcMatch then faded lift', { post: [bcMatch, mk('lifta', 0.8, {}, 0)] }, [45, 60, 64, 68, 62]],
  // Finding 2 (follow-up, fails closed): a fixed step that is not a plain lift before a plain Match holds every row.
  ['r protect lift then match', { post: [mk('lifta', 0.6, { protect: { role: 'backdrop' } }), match] }, [62, 66, 64, 63, 65], 'all', true],
  ['s fixedBc then match', { post: [fixedBc, match] }, [62, 66, 64, 63, 65], 'all', true],
];
for (const [name, patch, levels, want, skip] of cases) {
  (skip ? it.skip : it)(name, async () => {
    const out = await run({ ...lifted, templateId: `t-${name.split(" ")[0]}`, pre: [], ...patch } as RoleProgram, levels);
    expect(out).not.toBeNull();
    if (!out) return;
    const { rows, recorded } = out;
    const outs = rows.map(r => r.confidence.metrics.exposureLog2!).filter(v => v !== undefined).sort((a, b) => a - b);
    const med = outs[Math.floor(outs.length / 2)]!;
    if (want === 'all') {
      expect(recorded.map(c => c.tier)).toEqual(levels.map(() => 'auto-pass'));
      expect(rows.map(r => r.confidence.tier)).toEqual(levels.map(() => 'auto-pass'));
    }
    for (const row of rows.filter(r => r.confidence.tier === 'auto-pass')) {
      expect(Math.abs(row.confidence.metrics.exposureLog2! - med), `${row.photoId} off the set`).toBeLessThanOrEqual(0.35);
    }
  });
}

