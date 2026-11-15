import { mkdtemp, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { judge } from './pipeline';
vi.mock('./browser', () => ({ startJudge: vi.fn(() => { throw Error('Empty runs must not start Chromium'); }) }));
it('returns success for an empty library before creating output or launching the app', async () => {
  const root = await mkdtemp(join(tmpdir(), 'photo-judge-empty-'));
  try {
    const out = join(root, 'output');
    expect(await judge({ library: join(root, 'missing'), out })).toBeNull();
    await expect(stat(out)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally { await rm(root, { recursive: true, force: true }); }
});
