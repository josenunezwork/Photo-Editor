import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { clipboardCopyPixels } from '@/ui/canvas/snapshot/exportRegions16';

import { Compositor } from './Compositor';
import { CompositorReadback } from './CompositorReadback';

/** A compositor whose drawing and GPU calls are only logged; the read path between them is the real one. */
function loggedCompositor(log: string[]): Compositor {
  const gl = new Proxy({ NO_ERROR: 0, ALREADY_SIGNALED: 1, FRAMEBUFFER_COMPLETE: 2 } as Record<string, unknown>, {
    get: (known, name: string) => known[name] ?? (/^[A-Z]/.test(name) ? name : (...args: unknown[]) => {
      if (name === 'readPixels') log.push(`submit ${args[3] as number}`);
      if (name === 'checkFramebufferStatus') return 2;
      if (name === 'clientWaitSync') return 1;
      if (name === 'getError') return 0;
      if (name === 'getParameter' && args[0] === 'VIEWPORT') return new Int32Array(4);
      return name === 'isContextLost' ? false : name.startsWith('create') || name === 'fenceSync' ? {} : null;
    }),
  });
  const readback = Object.assign(Object.create(CompositorReadback.prototype) as object, {
    disposed: false,
    asyncReadbackPorts: () => ({
      gl, withGlState: (work: () => unknown) => work(), assertNoGlError: () => {}, renderRegionSample: () => {}, renderThumbnail: () => {},
    }),
  });
  const compositor = Object.create(Compositor.prototype) as Compositor;
  return Object.assign(compositor, {
    disposed: false, gl, readback,
    isContextLost: () => false,
    withExactSpatialOps: (work: () => unknown) => work(),
    composite: (document: { width: number; height: number }) => {
      log.push('draw');
      return { texture: { width: document.width, height: document.height, setFilter: () => {} } };
    },
  });
}

beforeEach(() => { vi.spyOn(performance, 'now').mockReturnValue(0); });
afterEach(() => { vi.restoreAllMocks(); });

it.each(['document', 'selection', 'active-layer'] as const)('draws and submits every strip of a %s copy before anything else can run', async (scope) => {
  const log: string[] = [];
  const compositor = loggedCompositor(log);
  await compositor.loadAsyncReadback();
  const blank = createBlankDocument(2048, 2048);
  // Half opacity: a plain single layer would be read from its own texture without drawing.
  const document = {
    ...blank, layers: blank.layers.map(layer => ({ ...layer, opacity: 0.5 })),
    selection: scope === 'selection' ? createSelectionFromMask(2048, 2048, new Float32Array(2048 * 2048).fill(1)) : null,
  };
  const copying = clipboardCopyPixels(compositor, document, scope);
  // Still the caller's own turn: not even a promise callback has run.
  log.push('caller continues');
  expect(log).toEqual(['draw', 'submit 1024', 'submit 1024', 'caller continues']);
  await copying;
});

it.each(['readLayerHalfPixelsAtOnce', 'readLayerHalfPixelsAsync'] as const)('hands over a 16-bit layer in one turn only when asked to: %s', async (read) => {
  const log: string[] = [];
  const texture = { handle: {}, width: 2048, height: 2048, internalFormat: 'RGBA16F', format: 'RGBA', type: 'HALF_FLOAT', storageMutationGeneration: 1 };
  const compositor = Object.assign(loggedCompositor(log), { resources: { getTexture: () => texture } }) as unknown as Compositor;
  // Every look at the clock says that a frame has passed, so a read that may pause between strips does.
  let now = 0;
  vi.mocked(performance.now).mockImplementation(() => (now += 100));
  const reading = compositor[read](createBlankDocument(2048, 2048).layers[0]!);
  log.push('caller continues');
  await reading;
  const strips = log.filter((entry) => entry !== 'caller continues').length;
  expect(strips).toBeGreaterThan(1);
  expect(log.indexOf('caller continues')).toBe(read === 'readLayerHalfPixelsAtOnce' ? strips : 1);
});
