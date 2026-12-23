import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { prepareProjectRoleSample, synthesizeProjectRoleMethod } from '@/lib/automation/generalImage/projectMethodSynthesis';
import { runProjectRoleBatch, type ProjectRoleBatchRow } from '@/lib/automation/generalImage/projectRoleBatch';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import { encodePngBytes } from '../engine-eval/imageIo';
import { ROLE_RUN_CODE_DIGEST } from '../methodLocalDigest/runCode';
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
  // A stop right after run.json: no photo receipts yet, the next start recovers with the stored summary.
  for (const name of await readdir(out)) if (name !== 'run.json') await rm(join(out, name));
  expect(await runProjectRoleMethodFiles({ method, input, out, resume: true })).toEqual(first);
});

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const text = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

/** Writes a set-median run without a tone summary in run.json: one runProjectRoleBatch call per photo. */
async function writeMainRun(ctx: Awaited<ReturnType<typeof setup>>, count = 3, code: string | undefined = ROLE_RUN_CODE_DIGEST) {
  const names = Object.keys(photos);
  await mkdir(ctx.out);
  const root = await realpath(ctx.input);
  await writeFile(join(ctx.out, 'run.json'), text({ schema: 'project-role-run-v1', methodDigest: ctx.method.contentDigest, code, input: root, photos: names }));
  for (const [index, name] of names.slice(0, count).entries()) {
    await runProjectRoleBatch(ctx.method, [name], async id => ({ source: photos[id]!, peopleChecked: 'clear' }), async (row, raster) => {
      const key = String(index + 1).padStart(3, '0');
      const resultName = `${key}-${name.replace('.png', '')}-result.png`;
      const png = raster && encodePngBytes(raster);
      if (png) await writeFile(join(ctx.out, resultName), png);
      const original = sha(await readFile(join(ctx.input, name)));
      await writeFile(join(ctx.out, `${key}.json`), text({ ...row, originalSha256: original, file: png ? { name: resultName, sha256: sha(png) } : null }));
    });
  }
}

it('resumes a completed main-written set-median run with a proof sheet without changing any receipt', async () => {
  const ctx = await setup();
  await writeMainRun(ctx);
  const before = await Promise.all(['001', '002', '003'].map(key => readFile(join(ctx.out, `${key}.json`), 'utf8')));
  const result = await runProjectRoleMethodFiles({ ...ctx, resume: true, proofSheet: join(ctx.out, 'contact.html') });
  expect(result.rows.every(row => row.setSummary === undefined)).toBe(true);
  expect(await Promise.all(['001', '002', '003'].map(key => readFile(join(ctx.out, `${key}.json`), 'utf8')))).toEqual(before);
});

it('resumes a partial main-written run with no tone summary on any row', async () => {
  const ctx = await setup();
  await writeMainRun(ctx, 1);
  const result = await runProjectRoleMethodFiles({ ...ctx, resume: true });
  expect(result.rows).toHaveLength(3);
  expect(result.rows.every(row => row.setSummary === undefined)).toBe(true);
});

it('refuses to resume a run made by other code, or one that does not say which, and changes nothing', async () => {
  for (const code of ['0'.repeat(64), '']) {
    const ctx = await setup();
    await writeMainRun(ctx, 1, code);
    if (!code) await writeFile(join(ctx.out, 'run.json'), (await readFile(join(ctx.out, 'run.json'), 'utf8')).replace('  "code": "",\n', ''));
    const before = (await readdir(ctx.out)).sort();
    await expect(runProjectRoleMethodFiles({ ...ctx, resume: true })).rejects.toThrow(/code that renders role methods changed.*new --out/);
    expect((await readdir(ctx.out)).sort()).toEqual(before);
  }
});

it('rejects a run.json tone summary that is malformed, unexpected, or disagrees with a saved receipt', async () => {
  const ctx = await setup();
  await runProjectRoleMethodFiles(ctx);
  const original = await readFile(join(ctx.out, 'run.json'), 'utf8');
  const tamper = async (change: (run: { toneSet?: unknown; toneSetFailed?: boolean }) => void) => {
    const run = JSON.parse(original);
    change(run);
    await writeFile(join(ctx.out, 'run.json'), JSON.stringify(run, null, 2) + '\n');
    await expect(runProjectRoleMethodFiles({ ...ctx, resume: true })).rejects.toThrow();
  };
  await tamper(run => { (run.toneSet as { exposureLog2: { median: number } }).exposureLog2.median += 0.5; });
  for (const bad of [[], {}, 'corrupt', { schema: 'catalogue-set-summary-v1', templateDigest: 'x', count: 3, exposureLog2: { median: 'n', count: 3 } }]) {
    await tamper(run => { run.toneSet = bad; });
  }
  await tamper(run => { delete run.toneSet; });
  await tamper(run => { run.toneSetFailed = true; });
  await writeFile(join(ctx.out, 'run.json'), 'null');
  await expect(runProjectRoleMethodFiles({ ...ctx, resume: true })).rejects.toThrow('Resume requires');
});

it('does not accept a tone summary in run.json for a method without tone sync', async () => {
  const ctx = await setup();
  const plain: RoleProgram = { ...program, templateId: 'plain', name: 'Plain',
    pre: [{ id: 'tone', kind: 'adjust', intent: 'Reduce exposure.', where: { role: 'full-frame' },
      node: { type: 'exposure', params: { exposure: -0.5, blackLevel: 0 } } }],
    policies: { personProtection: 'fail-closed', browserFallback: 'degrade' } };
  const flat = (level: number): Raster => ({ width: 48, height: 64, data: new Uint8Array(48 * 64 * 4).fill(level) });
  const samples = await Promise.all([90, 93, 96].map((level, index) =>
    prepareProjectRoleSample(plain, { photoId: `s${index}`, source: flat(level), peopleChecked: 'clear' })));
  const method = await synthesizeProjectRoleMethod(plain, samples);
  if (!method) throw new Error('Fixture failed sample approval.');
  await runProjectRoleMethodFiles({ ...ctx, method });
  const run = JSON.parse(await readFile(join(ctx.out, 'run.json'), 'utf8'));
  expect(run.toneSet).toBeUndefined();
  run.toneSet = { bogus: true };
  await writeFile(join(ctx.out, 'run.json'), JSON.stringify(run, null, 2) + '\n');
  await rm(join(ctx.out, '003.json'));
  await expect(runProjectRoleMethodFiles({ ...ctx, method, resume: true })).rejects.toThrow();
});

it('records a failed tone summary in run.json so a resume after a stop stays consistent', async () => {
  const ctx = await setup();
  const failing = vi.spyOn(await import('@/lib/automation/generalImage/projectRoleBatch'), 'projectRoleToneSet').mockRejectedValueOnce(new Error('transient'));
  const first = await runProjectRoleMethodFiles(ctx);
  failing.mockRestore();
  expect(first.rows.every(row => row.output === null && row.confidence.reasons.includes('tone-set-unavailable'))).toBe(true);
  expect(JSON.parse(await readFile(join(ctx.out, 'run.json'), 'utf8')).toneSetFailed).toBe(true);
  for (const name of ['002.json', '003.json', 'receipt.json']) await rm(join(ctx.out, name));
  for (const proofSheet of [undefined, join(ctx.out, 'contact.html')]) {
    const resumed = await runProjectRoleMethodFiles({ ...ctx, resume: true, ...(proofSheet ? { proofSheet } : {}) });
    expect(resumed.rows.every(row => row.output === null && row.confidence.reasons.includes('tone-set-unavailable'))).toBe(true);
    for (const name of ['receipt.json', '002.json', '003.json']) await rm(join(ctx.out, name), { force: true });
  }
});
