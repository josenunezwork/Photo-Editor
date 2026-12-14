import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { prepareProjectRoleSample, synthesizeProjectRoleMethod } from '@/lib/automation/generalImage/projectMethodSynthesis';
import type { RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';

const exec = promisify(execFile);
const roots: string[] = [];
afterAll(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

async function cli(args: string[]) {
  try {
    const result = await exec(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/method.ts', ...args],
      { env: { ...process.env, GIMPSHOP_LOCAL_OBJECT_MODEL: 'off' } });
    return { ...result, code: 0 };
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    if (typeof failure.code !== 'number' || failure.stderr === undefined) throw error;
    return { code: failure.code, stdout: failure.stdout ?? '', stderr: failure.stderr };
  }
}

const program: RoleProgram = {
  schema: 'layer-program-role-template-v1', templateId: 'tone', name: 'Tone', description: 'Darken.',
  execution: 'device-local', parameters: [],
  pre: [{ id: 'tone', kind: 'adjust', intent: 'Reduce exposure.', where: { role: 'full-frame' },
    node: { type: 'exposure', params: { exposure: -0.5, blackLevel: 0 } } }],
  post: [], reframe: null, policies: { personProtection: 'fail-closed', browserFallback: 'degrade' },
};

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'method-errors-'));
  roots.push(root);
  const input = join(root, 'in');
  await mkdir(input);
  const data = new Uint8Array(48 * 64 * 4).fill(128);
  await writeFile(join(input, 'a.png'), encodeRgba8Png({ width: 48, height: 64, data }));
  const sample = await prepareProjectRoleSample(program, { photoId: 's', source: { width: 48, height: 64, data }, peopleChecked: 'clear' });
  const method = await synthesizeProjectRoleMethod(program, [sample]);
  if (!method) throw new Error('Fixture failed sample approval.');
  const write = async (name: string, value: unknown, padTo = 0) => {
    const text = JSON.stringify(value, null, 2);
    await writeFile(join(root, name), text + ' '.repeat(Math.max(0, padTo - Buffer.byteLength(text))));
    return join(root, name);
  };
  return { root, input, method, write, out: join(root, 'out') };
}

it('names the unknown option', async () => {
  const { input, out, write } = await setup();
  const file = await write('x.json', {});
  const result = await cli(['run', '--method', file, '--in', input, '--out', out, '--job', '2']);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain('Unknown option --job.');
}, 60_000);

it('names older looks and recorded automation files plainly', async () => {
  const { input, out, write } = await setup();
  const old = await cli(['run', '--method', await write('old.json', { schema: 'general-image-method-v5' }), '--in', input, '--out', out]);
  expect(old.stderr).toMatch(/older look \(general-image-method-v5\).*read-only.*general-image-method-v6/);
  expect(old.stderr).not.toContain('invalid-local-method');
  const recorded = await cli(['run', '--method', await write('r.json', { schema: 'recorded-automation-v1' }), '--in', input, '--out', out]);
  expect(recorded.stderr).toMatch(/recorded automation.*automation:run/);
}, 60_000);

it('names the flag a role method cannot be combined with, and the missing one', async () => {
  const { input, out, method, write } = await setup();
  const file = await write('r.role-method.json', method);
  const combined = await cli(['run', '--method', file, '--in', input, '--out', out, '--layer-program', '--jobs', '1', '--brand-marks', 'off']);
  expect(combined.stderr).toContain('A role method cannot be combined with --brand-marks.');
  const bare = await cli(['run', '--method', file, '--in', input, '--out', out]);
  expect(bare.stderr).toContain('A role method needs --layer-program.');
  const jobs = await cli(['run', '--method', file, '--in', input, '--out', out, '--layer-program', '--jobs', '2']);
  expect(jobs.stderr).toContain('--jobs 1 only');
}, 60_000);

it('accepts a role method up to 250,000 bytes and still limits looks to 200,000', async () => {
  const { input, out, method, write } = await setup();
  const big = await write('big.role-method.json', method, 205_000);
  const dry = await cli(['run', '--method', big, '--in', input, '--out', out, '--layer-program', '--dry-run']);
  expect(dry.stderr).not.toContain('size limit');
  expect(dry.code).toBe(0);
  const tooBig = await cli(['run', '--method', await write('huge.role-method.json', method, 250_100), '--in', input, '--out', out, '--layer-program', '--dry-run']);
  expect(tooBig.stderr).toContain('Method file exceeds the size limit.');
  const look = await cli(['run', '--method', await write('big.look.json', { schema: 'general-image-method-v6' }, 205_000), '--in', input, '--out', out]);
  expect(look.stderr).toContain('Method file exceeds the size limit.');
}, 60_000);
