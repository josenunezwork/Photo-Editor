import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as calibration from './calibrationJudge';
import { writePngRgba } from './imageIo';
import { parsePairSpecs, rubricPreference, runPairwiseReplay } from './rejudgePairs';
import { loadEvalTaskSelection } from './tasks';

const spec = { id: 'test', left: '/dev/arm-1', right: '/dev/arm-2', leftKey: 'T5-mailbox__r3', rightKey: 'T5-mailbox__r4' };

describe('archived pairwise replay', () => {
  it('defaults to three repeats on the specified receipts', () => {
    expect(parsePairSpecs([spec])).toEqual([{ ...spec, repeats: 3, overviewControl: false }]);
  });

  it.each([
    [{ leftKey: '../heldout' }],
    [{ id: '../output' }],
    [{ repeats: 0 }],
    [{ overviewControl: 'true' }],
    [{ focus: { x: 0, y: 0, width: -1, height: 1 } }],
  ])('rejects invalid pair metadata %o', change => {
    expect(() => parsePairSpecs([{ ...spec, ...change }])).toThrow();
  });

  it('rejects duplicated result keys', () => {
    expect(() => parsePairSpecs([spec, spec])).toThrow();
  });

  it('keeps an unresolved rubric distinct from a tied, scoreable rubric', () => {
    expect(rubricPreference({ passed: 2 }, null)).toBeNull();
    expect(rubricPreference({ passed: 2 }, { passed: 2 })).toBe('tie');
    expect(rubricPreference({ passed: 2 }, { passed: 3 })).toBe('right');
  });
});

describe('development photo dispatch', () => {
  async function fixture() {
    await mkdir('.tmp', { recursive: true });
    const root = await mkdtemp(join('.tmp', 'archive-pair-test-'));
    const task = (await loadEvalTaskSelection('scripts/engine-eval/tasks.json', ['hard'], 'dev')).tasks
      .find(task => task.id === 'T3-mailbox-text-02')!;
    const runKey = `${task.id}__r1`;
    const relative = `runs/${runKey}`;
    const image = (red: number) => ({ width: 1, height: 1, data: Uint8Array.of(red, 0, 0, 255) });
    for (const [i, arm] of ['left', 'right'].entries()) {
      await mkdir(join(root, arm, relative), { recursive: true });
      await writePngRgba(join(root, arm, relative, 'source.png'), image(0));
      await writePngRgba(join(root, arm, relative, 'result.png'), image(100 + i));
      await writeFile(join(root, arm, `${relative}.json`), JSON.stringify({
        schemaVersion: 1, taskId: task.id, category: task.category, prompt: task.prompt, runKey, dryRun: false,
        sourceFile: `${relative}/source.png`, resultFile: `${relative}/result.png`,
        judge: { model: 'archived-model', error: null, checks: task.rubric.map(({ id }) => ({ id, pass: i === 1 })) },
      }));
    }
    const manifest = join(root, 'pairs.json');
    await writeFile(manifest, JSON.stringify([{
      id: 'trial', left: join(root, 'left'), right: join(root, 'right'), leftKey: runKey, rightKey: runKey, repeats: 1,
    }]));
    const out = join(root, 'out');
    return { root, runKey, out, args: ['--pairs', manifest, '--out', out] };
  }

  it('produces local receipts beside the saved rubric without opening a judge', async () => {
    const { root, out, args } = await fixture();
    const open = vi.spyOn(calibration, 'openCalibrationJudge').mockRejectedValue(new Error('Unexpected judge transport.'));
    try {
      await runPairwiseReplay(args);
      const receipt: unknown = JSON.parse(await readFile(join(out, 'trial-r1.json'), 'utf8'));
      expect(receipt).toMatchObject({ model: null, absolute: { preference: 'right' }, pairwise: null });
      expect(open).not.toHaveBeenCalled();
    } finally {
      open.mockRestore();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('retains the archived rubric and marks partial transport failure incomplete', async () => {
    const { root, out, args } = await fixture();
    const dispatch = vi.fn<calibration.CalibrationJudge['dispatch']>()
      .mockResolvedValueOnce('{"winner":"B","reason":"Cleaner edges."}')
      .mockRejectedValueOnce(new Error('Judge timeout.'));
    const open = vi.spyOn(calibration, 'openCalibrationJudge').mockResolvedValue({
      family: 'agy-cli', model: 'gemini-4-neon-low', executableProfile: 'test', dispatch,
    });
    try {
      await expect(runPairwiseReplay([...args, '--send-dev-evidence'])).resolves.toEqual({ incomplete: true });
      const receipt: unknown = JSON.parse(await readFile(join(out, 'trial-r1.json'), 'utf8'));
      expect(receipt).toMatchObject({ absolute: { preference: 'right' }, pairwise: { preference: null, basis: 'incomplete' } });
      expect(dispatch).toHaveBeenCalledTimes(2);
    } finally {
      open.mockRestore();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses to open the opted-in judge on a mismatched source', async () => {
    const { root, runKey, args } = await fixture();
    const open = vi.spyOn(calibration, 'openCalibrationJudge').mockRejectedValue(new Error('Unexpected judge transport.'));
    try {
      await writePngRgba(join(root, 'right', 'runs', runKey, 'source.png'), {
        width: 1, height: 1, data: Uint8Array.of(1, 0, 0, 255),
      });
      await expect(runPairwiseReplay([...args, '--send-dev-evidence'])).rejects.toThrow('Different requests or source PNGs');
      expect(open).not.toHaveBeenCalled();
    } finally {
      open.mockRestore();
      await rm(root, { recursive: true, force: true });
    }
  });
});
