import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writePngRgba, type RgbaImage } from './imageIo';
import { scoreSavedPass } from './scoreSavedMeasures';
import type { EvalTaskDefinition } from './types';

const target = { label: 'mark', x: 4, y: 4, width: 12, height: 12 };
const detail = { label: 'wordmark', x: 36, y: 36, width: 16, height: 16 };
const task: EvalTaskDefinition = {
  id: 'C-test', category: 'overlay-text', status: 'frontier', split: 'dev', paidCallCap: 0,
  photoPaths: ['unused.jpg'], prompt: 'Remove the overlay.', rubric: [],
  approvedArea: { kind: 'boxes', boxes: [target] }, cropBoxes: [target, detail],
  preservationCrops: [detail],
  measures: [
    { kind: 'overlay', id: 'residue', crop: 'mark', color: [170, 60, 60], tolerance: 0, full: 0, zero: 10 },
    { kind: 'edge', id: 'edge', crop: 'wordmark', full: 0, zero: 10 },
    { kind: 'outside', id: 'outside', full: 0, zero: 10 },
    { kind: 'size', id: 'size', width: 64, height: 64, full: 0, zero: 1 },
    { kind: 'white', id: 'white', full: 0, zero: 10 },
  ],
};

function image({ marked = false, blurred = false, side = 64 } = {}): RgbaImage {
  const data = new Uint8Array(side * side * 4).fill(255);
  for (let y = 2; y < side - 2; y++) {
    for (let x = 2; x < side - 2; x++) {
      const inMark = marked && x >= 4 && x < 16 && y >= 8 && y < 10;
      const inDetail = x >= 36 && x < 52 && y >= 36 && y < 52;
      const gray = inDetail ? (blurred ? 128 : x % 2 * 255) : 190 + (x + y) % 3;
      data.set(inMark ? [170, 60, 60, 255] : [gray, gray, gray, 255], (y * side + x) * 4);
    }
  }
  return { width: side, height: side, data };
}

describe('offline measures on saved passes', () => {
  let directory: string;
  beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'offline-measures-')); });
  afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

  async function savePass(name: string, result?: RgbaImage) {
    const pass = join(directory, name);
    const run = join(pass, 'runs', task.id);
    await mkdir(run, { recursive: true });
    await writePngRgba(join(run, 'source.png'), image({ marked: true }));
    if (result) await writePngRgba(join(run, 'result.png'), result);
    return { pass, run };
  }

  it('scores an untouched overlay zero and a cleaned overlay one while preservation stays one', async () => {
    const untouched = await savePass('pass-untouched', image({ marked: true }));
    const cleaned = await savePass('pass-cleaned', image());
    for (const [path, targetScore] of [[untouched.pass, 0], [cleaned.pass, 1]] as const) {
      const { rows } = await scoreSavedPass(path, [task]);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toBe('scored');
      expect(rows[0]?.measures.map(({ id, score }) => [id, score])).toEqual([
        ['residue', targetScore], ['edge', 1], ['outside', 1], ['size', 1], ['white', 1],
      ]);
      expect(rows[0]?.measures.find(measure => measure.id === 'outside')?.details?.exactChanged).toBe(0);
    }
  });

  it('shows loss of protected detail and a downscaled delivery on their own measures', async () => {
    const blurred = await savePass('pass-blurred', image({ blurred: true }));
    const shrunk = await savePass('pass-shrunk', image({ side: 32 }));
    const [blur, shrink] = await Promise.all([scoreSavedPass(blurred.pass, [task]), scoreSavedPass(shrunk.pass, [task])]);
    expect(blur.rows[0]?.measures.find(measure => measure.id === 'edge')).toMatchObject({ value: 100, score: 0 });
    expect(blur.rows[0]?.measures.find(measure => measure.id === 'outside')?.details?.exactChanged).toBe(256);
    expect(shrink.rows[0]?.measures.find(measure => measure.id === 'size')).toMatchObject({ value: 32, score: 0 });
  });

  it('reports an undelivered task separately from a task absent in the pass', async () => {
    const { pass } = await savePass('pass-subset');
    const report = await scoreSavedPass(pass, [task, { ...task, id: 'C-absent' }]);
    expect(report.rows).toEqual([{ taskId: task.id, status: 'missing-result', measures: [] }]);
    expect(report.skipped).toBe(1);
  });

  it.each(['holdout-fixtures', 'heldout', 'held-out', 'held_out'])('rejects the %s path before opening an archive', async name => {
    await expect(scoreSavedPass(`${directory}/${name}/../pass`, [task])).rejects.toThrow(/development|DEV/i);
  });

  it.each(['source.png', 'result.png'])('refuses a %s symlink escaping the pass', async file => {
    const original = join(directory, 'elsewhere.png');
    await writePngRgba(original, image());
    const { pass, run } = await savePass('pass-symlink');
    await rm(join(run, file), { force: true });
    await symlink(original, join(run, file));
    await expect(scoreSavedPass(pass, [task])).rejects.toThrow(/inside/);
  });
});
