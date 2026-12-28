import { expect, it, vi } from 'vitest';
import { createWalkKeeps, type WalkKeepPorts } from './walkKeeps';

function open() {
  const keeps: { readonly ordinals: readonly number[]; readonly answer: (notKept: readonly number[]) => void }[] = [];
  const ports = {
    keep: vi.fn((ordinals: readonly number[]) => new Promise<readonly number[]>(answer => { keeps.push({ ordinals, answer }); })),
    undo: vi.fn(async () => true), onNotKept: vi.fn(), onStillKept: vi.fn(),
  } satisfies WalkKeepPorts;
  return { ports, keeps, walk: createWalkKeeps(ports) };
}
const settled = () => new Promise(resolve => { setTimeout(resolve, 0); });

it('saves in the order pressed, and an Undo names its own photo', async () => {
  const { ports, keeps, walk } = open();
  walk.keep(4); walk.keep(7); walk.keep(9);
  walk.undo(7);
  walk.undo(4);
  expect(keeps.map(({ ordinals }) => ordinals)).toEqual([[4]]);
  keeps[0]!.answer([]);
  await settled();
  // 7 was taken back before it was saved, so nothing was ever written for it; 4 was already being saved.
  expect(keeps.map(({ ordinals }) => ordinals)).toEqual([[4], [9]]);
  keeps[1]!.answer([]);
  await settled();
  expect(ports.undo.mock.calls).toEqual([[4]]);
  expect(ports.onNotKept).not.toHaveBeenCalled();
});

it('names a photo that was not kept, once, and not one the person had already taken back', async () => {
  const { ports, keeps, walk } = open();
  walk.keep(1);
  walk.keep(2); walk.keep(3);
  walk.undo(1);
  keeps[0]!.answer([1]);
  await settled();
  keeps[1]!.answer([3]);
  await settled();
  expect(ports.undo).not.toHaveBeenCalled();
  expect(ports.onNotKept.mock.calls).toEqual([[[3]]]);
});
