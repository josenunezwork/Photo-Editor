import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Compositor } from './Compositor';
import { createPerfAccumulator } from '@/lib/platform/perfStats';
import type { Document } from '@/model/Document';

const created = vi.hoisted(() => vi.fn());
vi.mock('./gl/idleProgramWarmup', () => ({
  IdleProgramWarmup: class {
    constructor(...args: unknown[]) { created(...args); }
  },
}));
let frames: FrameRequestCallback[];
beforeEach(() => {
  created.mockClear(); frames = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length; });
});
afterEach(() => { vi.unstubAllGlobals(); });

function fixture() {
  let lost = false;
  const compositor = Object.create(Compositor.prototype) as Compositor;
  Object.assign(compositor, {
    gl: { isContextLost: () => lost }, ops: { programCache: {} }, perf: createPerfAccumulator(10),
    releaseComparisonSnapshot: vi.fn(), syncSelection: vi.fn(), composite: vi.fn(), present: vi.fn(),
  });
  const render = () => compositor.render({ revision: 1 } as Document,
    { zoom: 1, panX: 0, panY: 0 }, { width: 10, height: 10, dpr: 1 });
  return { compositor, render, lose: () => { lost = true; } };
}

it('starts only after an opted-in completed frame and the next presentation opportunity', async () => {
  const { compositor, render } = fixture();
  render();
  expect(frames).toHaveLength(0);
  const busy = () => false;
  compositor.scheduleProgramWarmup(busy);
  expect(frames).toHaveLength(0);
  render(); render();
  expect(frames).toHaveLength(1);
  expect(created).not.toHaveBeenCalled();
  frames[0]!(0);
  await vi.dynamicImportSettled();
  expect(created).toHaveBeenCalledOnce();
  expect(created.mock.calls[0]?.[2]).toBe(busy);
});

it.each(['lost', 'disposed'] as const)('does not start for a %s owner', async state => {
  const { compositor, render, lose } = fixture();
  compositor.scheduleProgramWarmup(() => false);
  render();
  if (state === 'lost') lose();
  else Reflect.set(compositor, 'disposed', true);
  frames[0]!(0);
  await vi.dynamicImportSettled();
  expect(created).not.toHaveBeenCalled();
});

it('rechecks context loss after the lazy import resolves', async () => {
  const { compositor, render, lose } = fixture();
  compositor.scheduleProgramWarmup(() => false);
  render(); frames[0]!(0); lose();
  await vi.dynamicImportSettled();
  expect(created).not.toHaveBeenCalled();
});
