import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { prepareProjectRoleSample, synthesizeProjectRoleMethod } from '@/lib/automation/generalImage/projectMethodSynthesis';
import { readMethodReviewQueue } from '@/lib/automation/generalImage/methodEscalation';
import type { RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import { listRoleMethodImages, roleMethodDevelopmentPath, runProjectRoleMethodFiles } from './projectRoleMethodFiles';

vi.mock('./projectRoleMethodFilesPeople', () => ({
  openRoleMethodPeopleCheck: () => ({ check: async () => 'clear', close: async () => undefined }),
}));

const roots: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

const program: RoleProgram = {
  schema: 'layer-program-role-template-v1', templateId: 'tone', name: 'Tone',
  description: 'Darken the photo by half a stop.', execution: 'device-local', parameters: [],
  pre: [{ id: 'tone', kind: 'adjust', intent: 'Reduce exposure.', where: { role: 'full-frame' },
    node: { type: 'exposure', params: { exposure: -0.5, blackLevel: 0 } } }],
  post: [], reframe: null, policies: { personProtection: 'fail-closed', browserFallback: 'degrade' },
};

function raster(level: number) {
  const data = new Uint8Array(48 * 64 * 4);
  for (let index = 0; index < data.length; index += 4) data.set([level, level, level, 255], index);
  return { width: 48, height: 64, data };
}

async function approved() {
  const samples = await Promise.all([90, 93, 96].map((value, index) => prepareProjectRoleSample(program, {
    photoId: `sample-${index}`, source: raster(value), peopleChecked: 'clear',
  })));
  const method = await synthesizeProjectRoleMethod(program, samples);
  if (!method) throw new Error('Fixture failed sample approval.');
  return method;
}

it('writes only ready photos and verifies the same completed run with its offline queue and contact sheet', async () => {
  const root = await mkdtemp(join(tmpdir(), 'project-role-files-')); roots.push(root);
  const input = join(root, 'in'), out = join(root, 'out');
  await mkdir(input);
  const expected = encodeRgba8Png(raster(94));
  await writeFile(join(input, 'normal.png'), expected);
  await writeFile(join(input, 'outlier.png'), encodeRgba8Png(raster(210)));
  const network = vi.fn(() => { throw new Error('An offline batch must not fetch.'); });
  vi.stubGlobal('fetch', network);

  const method = await approved();
  const request = { method, input, out, proofSheet: join(out, 'contact.html'), recordQueue: true };
  const result = await runProjectRoleMethodFiles(request);
  expect(result).toMatchObject({ count: 2, written: 1, needsCheck: 1, providerCalls: 0, spendMicros: 0 });
  expect(await readdir(out)).toContain('001-normal-result.png');
  expect(await readdir(out)).not.toContain('002-outlier-result.png');
  const queue = readMethodReviewQueue(JSON.parse(await readFile(join(out, 'engine-queue.json'), 'utf8')));
  expect(queue).toMatchObject({ methodDigest: method.contentDigest, sent: 0, requests: [{ photo: 'outlier.png' }] });
  expect(await readFile(join(out, 'contact.html'), 'utf8')).toContain('Original on the left');
  expect(await runProjectRoleMethodFiles({ ...request, resume: true })).toEqual(result);
  await writeFile(join(out, 'contact.html'), 'Different contents.');
  await expect(runProjectRoleMethodFiles({ ...request, resume: true })).rejects.toThrow(/existing method output|byte limit/);
  expect(await readFile(join(input, 'normal.png'))).toEqual(Buffer.from(expected));
  expect(network).not.toHaveBeenCalled();
});

it('refuses held-out lexical paths and aliases before any image read', async () => {
  const root = await mkdtemp(join(tmpdir(), 'project-role-paths-')); roots.push(root);
  const target = join(root, 'heldout');
  await mkdir(target);
  await symlink(target, join(root, 'alias'));
  await expect(roleMethodDevelopmentPath(join(root, 'holdout-fixtures', 'never-open.jpg')))
    .rejects.toThrow('development paths only');
  await expect(roleMethodDevelopmentPath(join(root, 'alias'))).rejects.toThrow('development paths only');
});

it('skips dotfiles such as AppleDouble sidecars when listing role-method images', async () => {
  const root = await mkdtemp(join(tmpdir(), 'project-role-dotfiles-')); roots.push(root);
  const input = join(root, 'in');
  await mkdir(input);
  await writeFile(join(input, 'normal.png'), encodeRgba8Png(raster(94)));
  await writeFile(join(input, '._normal.png'), 'appledouble');
  await writeFile(join(input, '.hidden.jpg'), 'hidden');
  await writeFile(join(input, '.DS_Store'), 'junk');
  const listed = await listRoleMethodImages(input);
  expect(listed.names).toEqual(['normal.png']);
});
