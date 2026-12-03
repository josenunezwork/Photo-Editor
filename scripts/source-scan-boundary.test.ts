import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { readScannedFiles } from './check-comment-conventions';
import { readSourceFiles } from './check-ui-contract';

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, readdirSync: vi.fn(fs.readdirSync) };
});

it.each([
  ['UI contract', readSourceFiles],
  ['comment conventions', readScannedFiles],
] as const)('%s scans actual source without following a symbolic link to synthetic photo fixtures', (_name, scan) => {
  const root = mkdtempSync(join(tmpdir(), 'gimpshop-source-scan-'));
  try {
    const fixture = join(root, 'tests/fixtures/photos');
    const linked = join(root, 'src/linked');
    mkdirSync(join(fixture, 'heldout'), { recursive: true });
    mkdirSync(join(root, 'src'));
    mkdirSync(join(root, 'scripts'));
    writeFileSync(join(fixture, 'heldout/fixture.ts'), 'synthetic fixture');
    writeFileSync(join(root, 'src/actual.ts'), 'export {};');
    symlinkSync(fixture, linked, 'dir');

    vi.mocked(readdirSync).mockClear();
    const files = scan(root);
    const directories = vi.mocked(readdirSync).mock.calls.map(([path]) => path);
    expect(directories).toContain(join(root, 'src'));
    expect(directories).not.toContain(linked);
    expect(files).toEqual([{ file: 'src/actual.ts', source: 'export {};' }]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
