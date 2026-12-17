import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createMethodFile } from './methodCreate';
import { runRoleProgramMethodFiles } from './methodRun';
import { STALE_METHOD_FILE } from './methodSubjectAdmission';

const dirs: string[] = [];
afterEach(async () => {
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});

it('--layer-program names a stale look with the same message as a normal run', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'method-stale-'));
  dirs.push(dir);
  const input = join(dir, 'in');
  const file = join(dir, 'stale.look.json');
  await mkdir(input);
  await createMethodFile({ file, name: 'Stale look', size: '1000x1000', removeLogo: false });
  const look = JSON.parse(await readFile(file, 'utf8'));
  look.artifact.helpers[0].digest = '0'.repeat(64);
  await expect(runRoleProgramMethodFiles({ method: look, input, out: join(dir, 'out') })).rejects.toThrow(STALE_METHOD_FILE);
});
