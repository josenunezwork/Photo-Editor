// Review 3 round 3 (fable, finding B): a lone Match on the whole subject worded with selection 'one' or 'all' is a
// plain set-median program, so a consistent run releases every row instead of holding them as tone-check-unsupported.
import { expect, it } from 'vitest';
import type { Raster, Rgb } from './layerProgramTypes';
import { prepareProjectRoleSample, synthesizeProjectRoleMethod } from './projectMethodSynthesis';
import { runProjectRoleBatch, type ProjectRoleBatchRow } from './projectRoleBatch';
import { buildCatalogueFramingRoleProgram } from './roleProgram';
import type { RoleProgram } from './roleProgramTypes';

const base = buildCatalogueFramingRoleProgram({ name: 'Tone', width: 400, height: 400, margin: 0.08, removeCornerMarks: false });
const match = { id: 'tone', kind: 'adjust', intent: 'Match brightness.', where: { role: 'subject' },
  node: { type: 'exposure', params: { exposure: 0, blackLevel: 0 } },
  toneSync: { mode: 'set-median', maxExposureEv: 1, matchWhiteBalance: false, direction: 'neutral' } } as const;
const lifted: RoleProgram = {
  ...base, templateId: 'tone-lift', pre: [],
  policies: { ...base.policies, toneSync: 'set-median' },
  post: [match, { id: 'lift', kind: 'adjust', intent: 'Lift.', where: { role: 'subject' },
    node: { type: 'exposure', params: { exposure: 0.6, blackLevel: 0 } } }],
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
async function run(program: RoleProgram, levels: number[]) {
  const samples = [photo(60, 0), photo(64, 1), photo(68, 2)];
  const approvals = await Promise.all(samples.map((p, i) => prepareProjectRoleSample(program, { photoId: `d${i}`, ...p })));
  const method = await synthesizeProjectRoleMethod(program, approvals);
  if (!method) return null;
  const pool: Record<string, Photo> = Object.fromEntries(levels.map((l, i) => [`q${i}`, photo(l, i)]));
  const rows: ProjectRoleBatchRow[] = [];
  await runProjectRoleBatch(method, Object.keys(pool), async id => pool[id]!, row => { rows.push(row); });
  return rows;
}
const near = [62, 66, 64, 63, 65];
/** A fresh object per use: the parser refuses a program whose layers share one object (Fable's w1b did, so it never ran). */
const one = () => ({ role: 'subject', selection: 'one' }) as const;
const lift = { ...lifted.post[1]!, id: 'lifta', where: one() } as RoleProgram['post'][number];
const cases: Array<[string, RoleProgram['post']]> = [
  ['w1 lone match selection one', [{ ...match, where: one() }]],
  ['w1b lift + match selection one', [lift, { ...match, where: one() }]],
  ['w1c lone match selection all', [{ ...match, where: { role: 'subject', selection: 'all' } }]],
];
for (const [name, post] of cases) {
  it(name, async () => {
    const rows = await run({ ...lifted, templateId: `t-${name.split(' ')[0]}`, pre: [], post }, near);
    expect(rows, 'method refused').not.toBeNull();
    expect(rows!.map(r => r.confidence.tier)).toEqual(near.map(() => 'auto-pass'));
  });
}
