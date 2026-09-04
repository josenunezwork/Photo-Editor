import { describe, expect, it, vi } from 'vitest';

import { Compositor } from './Compositor';
import { transientComparisonCheckpointHandle } from '@/lib/effect/effectComparison';
import type { Texture } from './gl/texture';

/**
 * CR4 § 3.9 — the run-checkpoint texture is a SEPARATE compositor resource
 * from the effects-comparison snapshot, and the difference is a lifetime, not
 * a format: `render()` releases the effects snapshot on every frame because it
 * is derived from the current document, and it must never touch this one,
 * which exists precisely to outlive the document it depicts.
 *
 * These are unit tests over a prototype-only Compositor with a stub GL context,
 * in the house style of `Compositor.gpuState.test.ts`. They prove the
 * lifetime, the fence and the release scoping; the pixels themselves are a
 * runtime-only concern that only the browser can settle.
 */

const c = {
  CLAMP_TO_EDGE: 0x812f, COLOR_BUFFER_BIT: 0x4000, FRAMEBUFFER: 0x8d40,
  NEAREST: 0x2600, READ_FRAMEBUFFER: 0x8ca8, RGBA: 0x1908, RGBA8: 0x8058,
  TEXTURE_2D: 0x0de1, UNSIGNED_BYTE: 0x1401,
} as const;

interface CheckpointCompositor {
  captureTransientComparisonCheckpoint: Compositor['captureTransientComparisonCheckpoint'];
  hasTransientComparisonCheckpoint: Compositor['hasTransientComparisonCheckpoint'];
  releaseTransientComparisonCheckpoint: Compositor['releaseTransientComparisonCheckpoint'];
  renderTransientComparisonCheckpoint: Compositor['renderTransientComparisonCheckpoint'];
  checkpointTexture: Texture | null;
  composite: ReturnType<typeof vi.fn>;
  compositeVariant: ReturnType<typeof vi.fn>;
  comparisonSnapshot: Texture | null;
  gl: WebGL2RenderingContext;
  render: Compositor['render'];
  isContextLost: ReturnType<typeof vi.fn>;
  perf: unknown;
  present: ReturnType<typeof vi.fn>;
  presentComparisonOverlay: ReturnType<typeof vi.fn>;
  syncSelection: ReturnType<typeof vi.fn>;
}

const destroyed: Texture[] = [];

function stubGl(width = 640, height = 480): WebGL2RenderingContext {
  return {
    ...c,
    drawingBufferWidth: width,
    drawingBufferHeight: height,
    bindFramebuffer: vi.fn(),
    bindTexture: vi.fn(),
    copyTexSubImage2D: vi.fn(),
    createTexture: vi.fn(() => ({ label: 'checkpoint' }) as unknown as WebGLTexture),
    deleteTexture: vi.fn(),
    texParameteri: vi.fn(),
    texStorage2D: vi.fn(),
    activeTexture: vi.fn(),
  } as unknown as WebGL2RenderingContext;
}

function compositor(gl = stubGl()): CheckpointCompositor {
  const instance = Object.create(Compositor.prototype) as CheckpointCompositor;
  Reflect.set(instance, 'gl', gl);
  instance.checkpointTexture = null;
  instance.composite = vi.fn(() => ({ texture: { label: 'accumulator' } }));
  instance.compositeVariant = vi.fn(() => ({ texture: { label: 'accumulator' } }));
  instance.comparisonSnapshot = null;
  instance.isContextLost = vi.fn(() => false);
  instance.present = vi.fn();
  instance.presentComparisonOverlay = vi.fn();
  instance.syncSelection = vi.fn();
  Reflect.set(instance, 'perf', { samples: [], head: 0, count: 0, capacity: 8 });
  return instance;
}

/** The Texture constructor is stubbed so no real GL object is required. */
vi.mock('./gl/texture', () => ({
  Texture: class {
    height: number;
    width: number;
    constructor(_gl: unknown, options: { height: number; width: number }) {
      this.height = options.height;
      this.width = options.width;
    }
    bind(): void { /* no binding to observe in a prototype-only test */ }
    destroy(): void { destroyed.push(this as unknown as Texture); }
    resize(): void { /* never called for a checkpoint: replacement is release + capture */ }
  },
}));

const HANDLE = transientComparisonCheckpointHandle('one');
const OTHER = transientComparisonCheckpointHandle('two');
const DOCUMENT = { id: 'doc-1', revision: 4, width: 100, height: 80 } as never;
const VIEWPORT = { panX: 0, panY: 0, zoom: 1 } as never;
const CANVAS = { width: 320, height: 240, dpr: 2 } as never;

describe('the run-checkpoint comparison resource', () => {
  it('captures an RGBA8 copy of the current composite and holds it', () => {
    const instance = compositor();
    expect(instance.captureTransientComparisonCheckpoint(HANDLE, 'key-1', DOCUMENT, VIEWPORT, CANVAS)).toBe(true);
    expect(instance.compositeVariant).toHaveBeenCalledWith(DOCUMENT, 'full');
    expect(instance.hasTransientComparisonCheckpoint(HANDLE)).toBe(true);
    expect(instance.checkpointTexture).toMatchObject({ height: 480, width: 640 });
  });

  it('refuses to capture on a lost context or an empty drawing buffer', () => {
    const lost = compositor();
    lost.isContextLost = vi.fn(() => true);
    expect(lost.captureTransientComparisonCheckpoint(HANDLE, 'key-1', DOCUMENT, VIEWPORT, CANVAS)).toBe(false);
    expect(lost.hasTransientComparisonCheckpoint(HANDLE)).toBe(false);

    const empty = compositor(stubGl(0, 0));
    expect(empty.captureTransientComparisonCheckpoint(HANDLE, 'key-1', DOCUMENT, VIEWPORT, CANVAS)).toBe(false);
    expect(empty.checkpointTexture).toBeNull();
  });

  it('presents the checkpoint beside the current pixels only for its exact handle and fence', () => {
    const instance = compositor();
    instance.captureTransientComparisonCheckpoint(HANDLE, 'key-1', DOCUMENT, VIEWPORT, CANVAS);
    instance.present.mockClear();

    expect(instance.renderTransientComparisonCheckpoint(HANDLE, 'key-1', DOCUMENT, VIEWPORT, CANVAS, 1)).toBe(true);
    expect(instance.presentComparisonOverlay).toHaveBeenCalledOnce();
    expect(instance.present).toHaveBeenCalledOnce();

    instance.presentComparisonOverlay.mockClear();
    instance.present.mockClear();
    // A stale holder and a moved fence both refuse, and — the load-bearing
    // half — neither presents anything at all, so the previous frame is left
    // alone rather than replaced with pixels that no longer describe "before".
    expect(instance.renderTransientComparisonCheckpoint(OTHER, 'key-1', DOCUMENT, VIEWPORT, CANVAS, 1)).toBe(false);
    expect(instance.renderTransientComparisonCheckpoint(HANDLE, 'key-2', DOCUMENT, VIEWPORT, CANVAS, 1)).toBe(false);
    expect(instance.present).not.toHaveBeenCalled();
    expect(instance.presentComparisonOverlay).not.toHaveBeenCalled();
  });

  it('refuses to present after the drawing buffer resized under it', () => {
    const gl = stubGl();
    const instance = compositor(gl);
    instance.captureTransientComparisonCheckpoint(HANDLE, 'key-1', DOCUMENT, VIEWPORT, CANVAS);
    Reflect.set(gl, 'drawingBufferWidth', 641);

    expect(instance.renderTransientComparisonCheckpoint(HANDLE, 'key-1', DOCUMENT, VIEWPORT, CANVAS, 1)).toBe(false);
  });

  it('replaces a live checkpoint by releasing the old texture first', () => {
    const instance = compositor();
    instance.captureTransientComparisonCheckpoint(HANDLE, 'key-1', DOCUMENT, VIEWPORT, CANVAS);
    const first = instance.checkpointTexture;
    destroyed.length = 0;

    instance.captureTransientComparisonCheckpoint(OTHER, 'key-2', DOCUMENT, VIEWPORT, CANVAS);

    expect(destroyed).toContain(first);
    expect(instance.hasTransientComparisonCheckpoint(HANDLE)).toBe(false);
    expect(instance.hasTransientComparisonCheckpoint(OTHER)).toBe(true);
  });

  it('scopes release to one handle, so a stale holder cannot free a newer capture', () => {
    const instance = compositor();
    instance.captureTransientComparisonCheckpoint(HANDLE, 'key-1', DOCUMENT, VIEWPORT, CANVAS);

    instance.releaseTransientComparisonCheckpoint(OTHER);
    expect(instance.hasTransientComparisonCheckpoint(HANDLE)).toBe(true);

    instance.releaseTransientComparisonCheckpoint(HANDLE);
    expect(instance.hasTransientComparisonCheckpoint(HANDLE)).toBe(false);
    // Idempotent, and an unscoped release of nothing is not an error.
    instance.releaseTransientComparisonCheckpoint(HANDLE);
    instance.releaseTransientComparisonCheckpoint();
  });
});

describe('the checkpoint outlives the frames it is compared against', () => {
  it('survives an ordinary render, which releases the effects snapshot every frame', () => {
    // This is the difference between the two resources, stated as a test. The
    // effects snapshot is derived from the current document and is dropped on
    // every `render()`; a checkpoint that behaved the same way could never be
    // compared against anything, because the first edit after capture would
    // free it.
    const instance = compositor();
    instance.captureTransientComparisonCheckpoint(HANDLE, 'key-1', DOCUMENT, VIEWPORT, CANVAS);
    const captured = instance.checkpointTexture;
    destroyed.length = 0;

    instance.render(DOCUMENT, VIEWPORT, CANVAS);
    instance.render({ ...(DOCUMENT as object), revision: 5 } as never, VIEWPORT, CANVAS);

    expect(destroyed).not.toContain(captured);
    expect(instance.hasTransientComparisonCheckpoint(HANDLE)).toBe(true);
    expect(instance.checkpointTexture).toBe(captured);
  });
});
