import os from 'node:os';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { developmentPath, PHYSICS_CASE_COUNT, readPhysicsCases } from './removalPhysicsBank';

it('refuses held-out paths before reading a redirected manifest', async () => {
  const root = await mkdtemp(join(os.tmpdir(), 'removal-physics-'));
  try {
    await symlink(join(root, 'heldout.json'), join(root, 'cases.json'));
    await expect(developmentPath(`${root}/cached-holdout-fixtures/../photo.png`, true)).rejects.toThrow(/development paths/);
    await expect(readPhysicsCases(root)).rejects.toThrow();
    await expect(developmentPath(join(root, 'cases.json'), true)).rejects.toThrow(/development paths/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('requires the complete separate bank without repeated or traversal IDs', async () => {
  const root = await mkdtemp(join(os.tmpdir(), 'removal-physics-'));
  try {
    const records = Array.from({ length: PHYSICS_CASE_COUNT }, (_, i) => ({ id: `v2-case-${i}` }));
    const manifest = join(root, 'cases.json');
    await writeFile(manifest, JSON.stringify(records.slice(1)));
    await expect(readPhysicsCases(root)).rejects.toThrow(/unique physics-v2 cases/);
    await writeFile(manifest, JSON.stringify(records));
    await expect(readPhysicsCases(root)).resolves.toEqual(records);
    records[0] = { id: 'v2-../case' };
    await writeFile(manifest, JSON.stringify(records));
    await expect(readPhysicsCases(root)).rejects.toThrow(/unique physics-v2 cases/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
