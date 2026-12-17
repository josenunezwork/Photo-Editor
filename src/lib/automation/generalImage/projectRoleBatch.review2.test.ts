import { expect, it } from 'vitest';
import type { Raster, Rgb } from './layerProgramTypes';
import { prepareProjectRoleSample, runProjectRoleMethodPhoto, synthesizeProjectRoleMethod } from './projectMethodSynthesis';
import { reproduceApprovedRoleOutput, runProjectRoleBatch, type ProjectRoleBatchRow } from './projectRoleBatch';
import { buildCatalogueFramingRoleProgram } from './roleProgram';
import type { RoleProgram } from './roleProgramTypes';

const base = buildCatalogueFramingRoleProgram({ name: 'Tone', width: 400, height: 400, margin: 0.08, removeCornerMarks: false });
const tone: RoleProgram = {
  ...base, templateId: 'tone-sync', pre: [],
  policies: { ...base.policies, toneSync: 'set-median' },
  post: [{ id: 'tone', kind: 'adjust', intent: 'Match brightness.', where: { role: 'subject' },
    node: { type: 'exposure', params: { exposure: 0, blackLevel: 0 } },
    toneSync: { mode: 'set-median', maxExposureEv: 1, matchWhiteBalance: false, direction: 'neutral' } }],
};
/** The set-median policy is on, but the only exposure layer is a plain recorded one: nothing matches brightness. */
const plain: RoleProgram = {
  ...tone, templateId: 'tone-plain',
  post: [{ id: 'lift', kind: 'adjust', intent: 'Lift.', where: { role: 'subject' },
    node: { type: 'exposure', params: { exposure: 0.3, blackLevel: 0 } } }],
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

async function attack(program: RoleProgram, outlierLevel: number) {
  const samples = [photo(60, 0), photo(64, 1), photo(68, 2)];
  const approvals = await Promise.all(samples.map((p, i) => prepareProjectRoleSample(program, { photoId: `d${i}`, ...p })));
  const method = (await synthesizeProjectRoleMethod(program, approvals))!;
  expect(method).toBeTruthy();
  const pool: Record<string, Photo> = { q0: photo(62, 0), q1: photo(66, 1), q2: photo(64, 2), q3: photo(63, 3), out: photo(outlierLevel, 4) };
  const set = Object.keys(pool);
  const reader = async (id: string) => pool[id]!;
  const recorded = await runProjectRoleMethodPhoto(method, { photoId: 'out', ...pool.out! });
  const rows: ProjectRoleBatchRow[] = [];
  await runProjectRoleBatch(method, set, reader, row => { rows.push(row); });
  const row = rows[4]!;
  const exported = await reproduceApprovedRoleOutput(method, row, reader);
  return { recorded, row, exported };
}

it('F: a photo Match brightness could not bring to the set (clamped) is still held, as the recorded run held it', async () => {
  const { recorded, row, exported } = await attack(tone, 4);
  expect(recorded.confidence.reasons).toContain('outside-approved-range:exposureLog2');
  expect(row.confidence.tier).not.toBe('auto-pass');
  expect(exported).toBeNull();
});

it('F2: the same for a far brighter photo', async () => {
  const { recorded, row } = await attack(tone, 215);
  expect(recorded.confidence.reasons).toContain('outside-approved-range:exposureLog2');
  expect(row.confidence.tier).not.toBe('auto-pass');
});

it('G: with no brightness-matching layer the exposure check still runs in a batch', async () => {
  const { recorded, row } = await attack(plain, 215);
  expect(recorded.confidence.reasons).toContain('outside-approved-range:exposureLog2');
  expect(row.confidence.tier).not.toBe('auto-pass');
});
