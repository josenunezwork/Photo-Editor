import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { prepareProjectRoleSample, synthesizeProjectRoleMethod } from '@/lib/automation/generalImage/projectMethodSynthesis';
import { runProjectRoleBatch, type ProjectRoleBatchRow } from '@/lib/automation/generalImage/projectRoleBatch';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import { runProjectRoleMethodFiles as runFiles } from './projectRoleMethodFiles';

async function runProjectRoleMethodFiles(options: Parameters<typeof runFiles>[0]) {
  const result = await runFiles(options);
  if (!('rows' in result)) throw new Error('Expected a full run.');
  return result;
}

vi.mock('./projectRoleMethodFilesPeople', () => ({
  openRoleMethodPeopleCheck: () => ({ check: async () => 'clear', close: async () => undefined }),
}));

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

const program: RoleProgram = {
  schema: 'layer-program-role-template-v1', templateId: 'tone-set', name: 'Match brightness',
  description: 'Match the set brightness.', execution: 'device-local', parameters: [],
  pre: [{ id: 'sync', kind: 'adjust', intent: 'Match exposure to the set median.', where: { role: 'subject' },
    node: { type: 'exposure', params: { exposure: 0.25 } }, toneSync: { mode: 'set-median', maxExposureEv: 1, matchWhiteBalance: false } }],
  post: [], reframe: null, policies: { personProtection: 'fail-closed', browserFallback: 'degrade', toneSync: 'set-median' },
};

function product(rgb: readonly [number, number, number]): Raster {
  const width = 96, height = 96, data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inside = x >= 24 && x < 72 && y >= 24 && y < 72;
    data.set(inside ? [...rgb, 255] : [250, 250, 250, 255], (y * width + x) * 4);
  }
  return { width, height, data };
}

const photos: Record<string, Raster> = {
  'a.png': product([155, 140, 130]), 'b.png': product([160, 145, 135]), 'c.png': product([105, 90, 80]),
};

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'role-tone-set-')); roots.push(root);
  const input = join(root, 'in'), out = join(root, 'out');
  await mkdir(input);
  for (const [name, image] of Object.entries(photos)) await writeFile(join(input, name), encodeRgba8Png(image));
  const sample = await prepareProjectRoleSample(program, { photoId: 'sample.png', source: product([110, 95, 85]), peopleChecked: 'clear' });
  const method = await synthesizeProjectRoleMethod(program, [sample]);
  if (!method) throw new Error('Fixture failed sample approval.');
  return { input, out, method };
}

it('gives every photo of a 3-photo set the same set-median summary and output the app produces', async () => {
  const { input, out, method } = await setup();
  const app: ProjectRoleBatchRow[] = [];
  await runProjectRoleBatch(method, Object.keys(photos), async id => ({ source: photos[id]!, peopleChecked: 'clear' }), row => { app.push(row); });
  expect(app.every(row => row.setSummary?.exposureLog2 !== undefined)).toBe(true);
  const cli = await runProjectRoleMethodFiles({ method, input, out });
  expect(cli.rows.map(row => ({ id: row.photoId, tier: row.confidence.tier, output: row.output, setSummary: row.setSummary })))
    .toEqual(app.map(row => ({ id: row.photoId, tier: row.confidence.tier, output: row.output, setSummary: row.setSummary })));
  const names = await readdir(out);
  for (const row of cli.rows) if (row.output) expect(names.some(name => name.endsWith(`${row.photoId.replace('.png', '')}-result.png`))).toBe(true);
});

it('keeps the summary in run.json and a resume reuses it, including after a stop before any photo was written', async () => {
  const { input, out, method } = await setup();
  const first = await runProjectRoleMethodFiles({ method, input, out });
  const run = JSON.parse(await readFile(join(out, 'run.json'), 'utf8'));
  expect(run.toneSet).toEqual(first.rows[0]!.setSummary);
  expect(await runProjectRoleMethodFiles({ method, input, out, resume: true })).toEqual(first);
  // The stored summary is what a resume renders the remaining photos with.
  const original = await readFile(join(out, 'run.json'), 'utf8');
  const saved = JSON.parse(original);
  saved.toneSet.exposureLog2.median += 0.5;
  await writeFile(join(out, 'run.json'), JSON.stringify(saved, null, 2) + '\n');
  await rm(join(out, '003.json'));
  await rm(join(out, 'receipt.json'));
  for (const name of await readdir(out)) if (name.startsWith('003-')) await rm(join(out, name));
  const resumed = await runProjectRoleMethodFiles({ method, input, out, resume: true });
  expect(resumed.rows[2]!.setSummary!.exposureLog2!.median).toBe(saved.toneSet.exposureLog2.median);
  expect(saved.toneSet.exposureLog2.median).not.toBe(first.rows[2]!.setSummary!.exposureLog2!.median);
  await rm(out, { recursive: true });
  await runProjectRoleMethodFiles({ method, input, out });
  // A stop right after run.json: no photo receipts yet, the next start recovers with the stored summary.
  for (const name of await readdir(out)) if (name !== 'run.json') await rm(join(out, name));
  expect(await runProjectRoleMethodFiles({ method, input, out, resume: true })).toEqual(first);
});

it('reads a run.json written before the summary was stored (old shape) on resume', async () => {
  const { input, out, method } = await setup();
  const first = await runProjectRoleMethodFiles({ method, input, out });
  const run = JSON.parse(await readFile(join(out, 'run.json'), 'utf8'));
  delete run.toneSet;
  await writeFile(join(out, 'run.json'), JSON.stringify(run, null, 2) + '\n');
  expect(await runProjectRoleMethodFiles({ method, input, out, resume: true })).toEqual(first);
});
