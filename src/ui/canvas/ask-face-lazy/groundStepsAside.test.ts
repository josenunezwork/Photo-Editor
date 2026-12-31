import { expect, it, vi } from 'vitest';

import { FILL_HOLE, FILL_KNOWN } from '@/lib/fill/fillRoles';
import { groundStep } from '@/lib/fill/groundStep';
import { fillSmooth } from '@/lib/fill/smoothFill';
import { mulberry32 } from '@/lib/patchMatch';

import { groundStepsAside } from './groundStepsAside';

const scope = vi.hoisted(() => { const one: { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown, moves?: Transferable[]) => void } = { onmessage: null, postMessage: () => undefined }; vi.stubGlobal('self', one); return one; });
await import('@/ui/canvas/pixelOps/selectionFill.worker');

/** The real code of the worker, behind messages that are copied and moved as between threads. */
function fillWorker(): Worker & { readonly terminate: ReturnType<typeof vi.fn> } {
  const worker = { onmessage: null as ((event: { data: unknown }) => void) | null, onerror: null as (() => void) | null, onmessageerror: null, terminate: vi.fn(), postMessage: (data: unknown, moves: Transferable[] = []) => {
    scope.postMessage = (answer, back = []) => { const copy = structuredClone(answer, { transfer: back }); queueMicrotask(() => worker.onmessage?.({ data: copy })); };
    scope.onmessage?.({ data: structuredClone(data, { transfer: moves }) });
  } };
  return worker as unknown as Worker & { terminate: ReturnType<typeof vi.fn> };
}

const width = 420, height = 340, isHole = (p: number): boolean => { const x = p % width, y = Math.floor(p / width); return x >= 140 && x < 280 && y >= 90 && y < 250; };
/** A wall and a floor that meet behind the hole. */
function room() {
  const random = mulberry32(6), data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p += 1) data.set([...(Math.floor(p / width) < 150 + (p % width) * 0.1 ? [205, 200, 190] : [120, 80, 50]).map((one) => one + random() * 5), 255], p * 4);
  return { image: { width, height, data }, roles: Uint8Array.from({ length: width * height }, (_, p) => (isHole(p) ? FILL_HOLE : FILL_KNOWN)) };
}
const { signal } = new AbortController();

it('gives the same grounds, lines and smooth fill over the messages as without, and leaves what it was given', async () => {
  const { image, roles } = room(), made = vi.fn(fillWorker), steps = groundStepsAside(made);
  const direct = groundStep(image, roles, roles)!;
  expect([direct.state!.some((role, p) => role !== roles[p]), new Set(direct.own).size > 1]).toEqual([true, true]);
  expect(await steps.grounds(image, roles, roles, signal)).toEqual(direct);
  expect(await steps.grounds(image, roles, null, signal)).toEqual({ own: direct.own });
  expect(await steps.smooth(image, roles, signal)).toEqual(fillSmooth(image, roles));
  expect([image, roles]).toEqual([room().image, room().roles]);
  expect(made).toHaveBeenCalledTimes(1);
});

it('ends its worker on a stop, gives null where one fails, and starts anew after either', async () => {
  const { image, roles } = room(), silent = Object.assign(fillWorker(), { postMessage: () => undefined }), broken = Object.assign(fillWorker(), { postMessage: () => { throw new Error('gone'); } }), workers = [silent, broken, fillWorker()];
  const steps = groundStepsAside(() => workers.shift()!), stop = new AbortController(), run = steps.grounds(image, roles, null, stop.signal);
  stop.abort(new Error('stopped'));
  await expect(run).rejects.toThrow('stopped');
  expect(await steps.grounds(image, roles, null, signal)).toBeNull();
  expect([silent.terminate.mock.calls.length, broken.terminate.mock.calls.length]).toEqual([1, 1]);
  expect(await steps.grounds(image, roles, null, signal)).not.toBeNull();
  expect(await groundStepsAside(() => { throw new Error('no worker here'); }).grounds(image, roles, null, signal)).toBeNull();
});
