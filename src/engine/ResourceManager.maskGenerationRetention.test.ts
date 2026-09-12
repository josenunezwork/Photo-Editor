import { describe, expect, it, vi } from 'vitest';

import { ResourceManager } from './ResourceManager';
import { Compositor } from './Compositor';
import type { GLTextureFormats } from './gl/context';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

/**
 * Minimal GL double for allocation/teardown bookkeeping only. Nothing here
 * reads pixels: these tests are about the generation counter's lifetime, not
 * about texel content.
 */
function fakeGl(): WebGL2RenderingContext {
  const constants = {
    CLAMP_TO_EDGE: 0x812f,
    FLOAT: 0x1406,
    HALF_FLOAT: 0x140b,
    MAX_TEXTURE_SIZE: 0x0d33,
    NEAREST: 0x2600,
    NO_ERROR: 0,
    RGBA: 0x1908,
    RGBA16F: 0x881a,
    RGBA8: 0x8058,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    UNSIGNED_BYTE: 0x1401,
  };
  let nextTextureId = 1;

  return {
    ...constants,
    activeTexture: vi.fn(),
    bindTexture: vi.fn(),
    createTexture: vi.fn(() => ({ id: nextTextureId++ }) as unknown as WebGLTexture),
    deleteTexture: vi.fn(),
    getError: vi.fn(() => constants.NO_ERROR),
    getParameter: vi.fn((parameter: number) => (parameter === constants.MAX_TEXTURE_SIZE ? 16_384 : null)),
    isContextLost: vi.fn(() => false),
    pixelStorei: vi.fn(),
    texImage2D: vi.fn(),
    texParameteri: vi.fn(),
    texSubImage2D: vi.fn(),
  } as unknown as WebGL2RenderingContext;
}

function floatFormats(gl: WebGL2RenderingContext): GLTextureFormats {
  return { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
}

/**
 * `dispose()` deliberately bumps the mask generation before destroying the mask
 * and dropping the layer's resources, and deliberately keeps the resulting entry
 * in `maskGenerations`. The retained entry is the only record that a mask lived
 * and died on that id: `getMaskGeneration()` falls back to `0` for an unknown id,
 * so pruning the entry on dispose would reset a disposed masked layer to the same
 * value a never-masked layer reports, and the dispose bump would become
 * unobservable. These tests pin that retention.
 */
describe('ResourceManager mask generation retention across disposal', () => {
  it('keeps the dispose bump observable instead of resetting a disposed layer to the never-masked value', () => {
    const gl = fakeGl();
    const manager = new ResourceManager(gl, floatFormats(gl));

    expect(manager.getMaskGeneration('never-masked')).toBe(0);

    manager.createLayerTexture('layer', 2, 1);
    manager.createMaskTexture('layer', 2, 1);
    const masked = manager.getMaskGeneration('layer');
    expect(masked).toBeGreaterThan(0);

    manager.dispose('layer');

    const disposed = manager.getMaskGeneration('layer');
    expect(disposed).toBeGreaterThan(masked);
    expect(disposed).not.toBe(manager.getMaskGeneration('never-masked'));
  });

  it('does not let a re-created layer id read as never masked', () => {
    const gl = fakeGl();
    const manager = new ResourceManager(gl, floatFormats(gl));

    manager.createLayerTexture('layer', 2, 1);
    manager.createMaskTexture('layer', 2, 1);
    manager.dispose('layer');
    const disposed = manager.getMaskGeneration('layer');
    expect(disposed).toBeGreaterThan(0);

    // Re-creating the source does not touch the mask generation: the id still
    // reports the generation its destroyed mask left behind.
    manager.createLayerTexture('layer', 2, 1);
    expect(manager.getMaskGeneration('layer')).toBe(disposed);
    expect(manager.getMask('layer')).toBeNull();
  });

  it('keeps the dispose bump observable through disposeAll()', () => {
    const gl = fakeGl();
    const manager = new ResourceManager(gl, floatFormats(gl));

    manager.createLayerTexture('layer', 2, 1);
    manager.createMaskTexture('layer', 2, 1);
    const masked = manager.getMaskGeneration('layer');

    manager.disposeAll();

    expect(manager.getTexture('layer')).toBeNull();
    expect(manager.getMaskGeneration('layer')).toBeGreaterThan(masked);
  });

  it('refuses a document resource witness after a mask lived and died on a non-resident layer', () => {
    const gl = fakeGl();
    const manager = new ResourceManager(gl, floatFormats(gl));
    const layer = createRasterLayer({ id: 'layer', name: 'Layer', width: 1, height: 1 });
    const document = createDocument({ id: 'document', name: 'Document', width: 1, height: 1, layers: [layer] });
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      gl,
      resources: manager,
      sourceRevisions: new Map<string, number>(),
      layerResourceWitnesses: new WeakMap<object, object>(),
      documentResourceWitnesses: new WeakMap<object, object>(),
    }) as unknown as Compositor;

    // Captured while the layer owns no GL resources at all: texture, mask, and
    // every storage generation are null, so the mask generation is the only
    // field that can record what happens to a mask inside the witness window.
    const witness = compositor.captureDocumentResourceWitness(document);
    const revisionAtCapture = document.revision;
    expect(witness).not.toBeNull();
    expect(compositor.documentResourceWitnessMatches(witness!)).toBe(true);

    manager.createLayerTexture(layer.id, 1, 1);
    manager.createMaskTexture(layer.id, 1, 1);
    manager.dispose(layer.id);

    // The layer is non-resident again and the document object never changed, so
    // the retained generation is what proves the source moved underneath.
    expect(manager.getTexture(layer.id)).toBeNull();
    expect(manager.getMask(layer.id)).toBeNull();
    expect(document.revision).toBe(revisionAtCapture);
    expect(compositor.documentResourceWitnessMatches(witness!)).toBe(false);
  });
});
