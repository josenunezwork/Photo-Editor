import { describe, expect, it, vi } from 'vitest';

import { packBoxFrame } from '@/lib/automation/generalImage/capability/programBox';
import { runProgramInBox, type ProgramBoxPort } from '@/lib/automation/generalImage/capability/programBoxRun';

import { saveResults } from './programBoxResults';

const downloads = vi.hoisted(() => ({ open: 0, most: 0, names: [] as string[] }));
vi.mock('@/lib/export/saveToDownloads', () => ({
  saveToDownloads: async (_blob: Blob, name: string) => {
    downloads.most = Math.max(downloads.most, downloads.open += 1);
    await Promise.resolve();
    if (name === 'lost.psd') throw new Error('not there');
    downloads.open -= 1;
    downloads.names.push(name);
  },
}));

it('saves many files one after the other, and says when one did not arrive', async () => {
  const file = (name: string) => ({ kind: 'photoshop', name, notes: [], bytes: new Uint8Array(4) }) as const, given = () => undefined;
  await saveResults(Array.from({ length: 30 }, (_, at) => file(`${String(at)}.psd`)), given, () => undefined);
  expect(downloads).toMatchObject({ most: 1, names: { length: 30 } });
  await expect(saveResults([file('lost.psd'), file('after.psd')], given, () => undefined)).rejects.toThrow('not there');
});

describe('a program on the open photo', () => {
  const layer = { id: 7, name: 'Photo', groups: [], left: 0, top: 0, width: 2, height: 1, opacity: 1, visible: true };
  const runWith = (header: Record<string, unknown>) => {
    const answer = () => Promise.resolve({ frame: packBoxFrame(header), failed: null });
    let ends = 0;
    const port: ProgramBoxPort = { start: answer, step: answer, end: () => { ends += 1; } };
    return runProgramInBox(port, { folder: { files: [], open: { name: 'a.jpg', width: 2, height: 1, layers: [layer] } }, program: 'one\ntwo', readFile: () => Promise.resolve(null), readLayer: () => Promise.resolve(new Uint8Array(8)) })
      .catch((error: unknown) => ({ ...error as Error, ends }));
  };

  it('ends one that asks for layers without end: the clock stands still while the app reads', async () => {
    expect(await runWith({ say: 'want', layer: 7 })).toMatchObject({ code: 'program', ends: 1 });
  });

  it('shows no signs that write over the window, and no line the program does not have', async () => {
    expect(await runWith({ say: 'failed', line: 123_456, detail: '\u202ea\n\nb' })).toMatchObject({ line: null, detail: 'a\n\nb' });
    expect(await runWith({ say: 'failed', line: 2, detail: '' })).toMatchObject({ line: 2 });
  });
});
