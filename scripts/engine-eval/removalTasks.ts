import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { isRecord } from '@/lib/guards';
import { assertDevPath } from './calibrationData';
import { readImageRgba } from './imageIo';
import cases from './devMarkRemovalCases.json';
import type { EvalTaskDefinition } from './types';

export const isRemovalRouteTask = (task: EvalTaskDefinition): boolean =>
  task.category === 'mark-removal' && cases.some(entry => entry.id === task.id);

export async function loadRemovalRouteTasks(directory: string): Promise<readonly EvalTaskDefinition[]> {
  assertDevPath(directory);
  const root = await realpath(directory);
  assertDevPath(root);
  return Promise.all(cases.map(async ({ id, goal }) => {
    const dir = join(root, id);
    const photo = join(dir, 'marked.png');
    const metadata = join(dir, 'meta.json');
    if (await realpath(photo) !== photo || await realpath(metadata) !== metadata) {
      throw new Error('A development removal fixture must be an ordinary file in the registered directory.');
    }
    const { width, height } = await readImageRgba(photo);
    const meta: unknown = JSON.parse(await readFile(metadata, 'utf8'));
    const location = isRecord(meta) ? meta.location : null;
    if (!isRecord(location)) throw new Error(`Missing the registered mark location for ${id}.`);
    const { left, top, right, bottom } = location;
    if (typeof left !== 'number' || typeof top !== 'number' || typeof right !== 'number' || typeof bottom !== 'number'
      || ![left, top, right, bottom].every(Number.isInteger)
      || left < 0 || top < 0 || right > 10_000 || bottom > 10_000 || right <= left || bottom <= top) {
      throw new Error(`Invalid mark location for ${id}.`);
    }
    const x = Math.floor(left * width / 10_000), y = Math.floor(top * height / 10_000);
    const mark = { x, y, width: Math.ceil(right * width / 10_000) - x, height: Math.ceil(bottom * height / 10_000) - y };
    const pad = Math.max(24, mark.width, mark.height);
    const cx = Math.max(0, x - pad), cy = Math.max(0, y - pad);
    const crop = { label: 'Mark and adjacent product detail', x: cx, y: cy,
      width: Math.min(width, x + mark.width + pad) - cx, height: Math.min(height, y + mark.height + pad) - cy };
    return {
      id, status: 'frontier', split: 'dev', category: 'mark-removal', set: 'everyday', photoPaths: [photo], prompt: goal,
      approvedArea: 'engine-finds-it', paidCallCap: 1,
      measures: [{ kind: 'outside', id: 'outside', full: 0.1, zero: 5 }], cropBoxes: [crop], preservationCrops: [crop], evaluationTargetBoxes: [mark],
      rubric: [
        { id: 'mark-removed', check: 'The named mark is fully removed, including residual lettering and edges.' },
        { id: 'repair-clean', check: 'The repair matches the surrounding finish and continues any product grain, holes or seams without ghosting or seams of its own.' },
        { id: 'product-preserved', check: 'Product shape, hardware, framing and unrelated marks are preserved.' },
      ],
    } satisfies EvalTaskDefinition;
  }));
}
