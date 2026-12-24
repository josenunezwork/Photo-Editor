import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { qualityWordsDigest } from '@/lib/run/quality/words';
import { answerQualityChoice } from './projectChoice';

let directory = '';
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'gimpshop-project-choice-')); });
afterEach(() => rm(directory, { recursive: true, force: true }));
const project = { id: 'p1', created: '1000' };

it('saves a yes for one project only, and only to the words this engine knows', async () => {
  const words = await qualityWordsDigest('project'), on = { directory, canSend: true };
  const yes = { quality: 'best', limitMicros: 3_000_000, words };
  expect((await answerQualityChoice({ project }, on)).body).toMatchObject({ canSend: true, standing: { standing: 'none' } });
  for (const [save, status] of [
    [{ ...yes, words: 'other' }, 409], [{ ...yes, words: await qualityWordsDigest('folder') }, 409], [{ ...yes, limitMicros: 1 }, 400],
    [{ ...yes, limitMicros: 0 }, 400], [{ ...yes, quality: 'yes' }, 400], [{ ...yes, more: 1 }, 400],
  ] as const) expect((await answerQualityChoice({ project, save }, on)).status).toBe(status);
  expect(await readdir(directory)).toEqual([]);

  expect((await answerQualityChoice({ project, save: yes }, on)).body).toMatchObject({ standing: { standing: 'best', limitMicros: 3_000_000 } });
  for (const other of [{ ...project, id: 'p2' }, { ...project, created: '1001' }]) {
    expect((await answerQualityChoice({ project: other }, on)).body).toMatchObject({ standing: { standing: 'none' } });
  }
  // A no is a no whatever the page showed.
  expect((await answerQualityChoice({ project, save: { ...yes, quality: 'this-mac', words: 'other' } }, on)).body).toMatchObject({ standing: { standing: 'this-mac' } });
});

it('saves nothing while no project run can send', async () => {
  const words = await qualityWordsDigest('project');
  expect((await answerQualityChoice({ project, save: { quality: 'best', limitMicros: 3_000_000, words } }, { directory })).status).toBe(409);
  expect((await answerQualityChoice({ project }, { directory })).body).toMatchObject({ canSend: false });
  expect(await readdir(directory)).toEqual([]);
});
