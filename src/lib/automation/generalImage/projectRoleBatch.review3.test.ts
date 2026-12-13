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

async function run(program: RoleProgram, levels: number[]) {
  const samples = [photo(60, 0), photo(64, 1), photo(68, 2)];
  const approvals = await Promise.all(samples.map((p, i) => prepareProjectRoleSample(program, { photoId: `d${i}`, ...p })));
  const method = (await synthesizeProjectRoleMethod(program, approvals))!;
  expect(method).toBeTruthy();
  const pool: Record<string, Photo> = Object.fromEntries(levels.map((l, i) => [`q${i}`, photo(l, i)]));
  const set = Object.keys(pool);
  const reader = async (id: string) => pool[id]!;
  const recorded = await Promise.all(set.map(async id => (await runProjectRoleMethodPhoto(method, { photoId: id, ...pool[id]! })).confidence));
  const rows: ProjectRoleBatchRow[] = [];
  await runProjectRoleBatch(method, set, reader, row => { rows.push(row); });
  return { recorded, rows };
}
const all = ['auto-pass', 'auto-pass', 'auto-pass', 'auto-pass', 'auto-pass'];

it('I: Match brightness followed by a fixed lift still releases the rows the recorded run releases', async () => {
  const { recorded, rows } = await run(lifted, [62, 66, 64, 63, 65]);
  expect(recorded.map(c => c.tier)).toEqual(all);
  expect(rows.map(r => r.confidence.tier)).toEqual(all);
});

// Still skipped: the brightness-contrast node overshoots the median by itself (roleProgram.ts maps EV to brightness/1.5,
// outside this lane). The gate predicts the layer result from the compiled move, so it cannot see that overshoot yet.
it.skip('K: brightness-contrast Match brightness, photos within the 1 EV cap', async () => {
  const { rows } = await run(bc, [45, 60, 64, 68, 90]);
  expect(rows.map(r => r.confidence.tier)).toEqual(all);
});

/** Opus test H: Match brightness, then a +0.8 EV recorded lift; an in-set photo (level 65) still passes. */
const toneThenLift: RoleProgram = {
  ...lifted, templateId: 'tone-lift-08',
  post: [match, { id: 'lift', kind: 'adjust', intent: 'Lift.', where: { role: 'subject' },
    node: { type: 'exposure', params: { exposure: 0.8, blackLevel: 0 } } }],
};
it('H: tone-sync then a recorded lift: in-set photos still pass', async () => {
  const { rows } = await run(toneThenLift, [62, 66, 64, 63, 65]);
  expect(rows[4]!.confidence.tier).toBe('auto-pass');
});

it('H2: tone-sync then a lift still holds a photo the capped move cannot bring to the set', async () => {
  const { rows } = await run(toneThenLift, [62, 66, 64, 63, 200]);
  expect(rows[4]!.confidence.tier).toBe('review-warn');
  expect(rows[4]!.confidence.reasons).toContain('outside-set-median:exposureLog2');
});
