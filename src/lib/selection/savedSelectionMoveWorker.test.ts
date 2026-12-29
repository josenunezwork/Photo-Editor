import { afterEach, expect, it, vi } from 'vitest';

import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { publishingSavedSelectionMove, publishPointMove } from '@/lib/document/canvasPointMoves';
import { createDocument } from '@/model/Document';
import type { SavedSelection } from '@/model/SavedSelection';

import { prepareSavedSelectionMove } from './savedSelectionMoveWorker';

afterEach(() => { vi.unstubAllGlobals(); });

const records: SavedSelection[] = [{ id: 'spot', name: 'Spot', width: 2000, height: 1000, bounds: { x: 0, y: 0, w: 1, h: 1 }, feather: 0, encoding: 'raw8', data: new Uint8Array([255]) }];
const flip = () => {
  const plan = planDocumentGeometry(createDocument({ name: 'Photo', width: 2000, height: 1000, layers: [] }), { kind: 'flip-horizontal' });
  if (plan.kind !== 'planned') throw new Error('fixture geometry plan was unexpectedly unavailable');
  return plan;
};
const follow = (plan: ReturnType<typeof flip>) => publishPointMove(plan, () => publishingSavedSelectionMove()!(records));

it.each([
  ['cannot start', class { constructor() { throw new Error('No workers here.'); } }],
  ['fails', class { onerror = (_event: { preventDefault: () => void }) => undefined; postMessage() { queueMicrotask(() => { this.onerror({ preventDefault: () => undefined }); }); } terminate() { /* gone */ } }],
])('still moves them when the worker %s', async (_name, Failing) => {
  vi.stubGlobal('Worker', Failing);
  const plan = flip();
  await prepareSavedSelectionMove(plan, records);
  expect(follow(plan)[0]!.bounds.x).toBe(1999);
});

it('hands the commit what the worker worked out', async () => {
  const moved: SavedSelection[] = [];
  vi.stubGlobal('Worker', class { onmessage = (_event: { data: SavedSelection[] }) => undefined; postMessage() { queueMicrotask(() => { this.onmessage({ data: moved }); }); } terminate() { /* gone */ } });
  const plan = flip();
  await prepareSavedSelectionMove(plan, records);
  expect(follow(plan)).toBe(moved);
});
