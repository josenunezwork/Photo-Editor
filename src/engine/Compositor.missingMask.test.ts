import { describe, expect, it, vi } from 'vitest';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { Compositor } from './Compositor';

const layer = { ...createRasterLayer({ id: 'photo', name: 'Photo', width: 2, height: 1 }), hasMask: true };
function engine(state: { mask?: object; lost?: boolean; paged?: boolean; disposed?: boolean }) {
  return Object.assign(Object.create(Compositor.prototype) as object, {
    disposed: state.disposed === true,
    isContextLost: () => state.lost === true,
    resources: { getMask: () => state.mask ?? null, isLayerResourcePaged: () => state.paged === true },
  }) as unknown as Compositor;
}

describe('a layer whose mask is gone', () => {
  it('is one that names a mask the renderer does not hold', () => {
    expect(engine({}).maskIsGone(layer)).toBe(true);
    expect(engine({ mask: {} }).maskIsGone(layer)).toBe(false);
    expect(engine({}).maskIsGone({ ...layer, hasMask: false })).toBe(false);
  });

  it.each([{ lost: true }, { paged: true }, { disposed: true }])('is never one whose mask can still return (%j)', state => {
    expect(engine(state).maskIsGone(layer)).toBe(false);
  });

  it('gets a recovered mask back, on a carrier texture when it has no pixels of its own', () => {
    const calls: string[] = [];
    const compositor = Object.assign(engine({}) as object, {
      gl: { NO_ERROR: 0, getError: () => 0, isContextLost: () => false },
      materializeLazyBackupsForSource: vi.fn(), invalidate: () => calls.push('draw'), bumpLayerSourceRevision: (id: string) => calls.push(`changed ${id}`),
      resources: { ensureLayerSourceTexture: ({ id }: { id: string }) => calls.push(`carrier ${id}`), uploadMaskDataTopDown: (id: string) => calls.push(`mask ${id}`) },
    }) as unknown as Compositor;
    compositor.reinstallMask(layer, 2, 1, new Float32Array(2));
    compositor.reinstallMask(createAdjustmentLayer({ id: 'tone', name: 'Tone', width: 2, height: 1, effects: [] }), 2, 1, new Float32Array(2));
    expect(calls).toEqual(['mask photo', 'changed photo', 'draw', 'carrier tone', 'mask tone', 'changed tone', 'draw']);
  });

  it('tells a mask that was moved from one that was only painted, through Undo', () => {
    const compositor = Object.assign(engine({ mask: {} }) as object, {
      materializeLazyBackupsForSource: vi.fn(), materializeLazyBackup: vi.fn(), invalidate: vi.fn(), bumpLayerSourceRevision: vi.fn(), copyTexture: vi.fn(),
      resources: { getMask: () => ({ width: 2, height: 1 }), getTexture: () => ({ width: 2, height: 1 }), createMaskBackupTexture: vi.fn(), createMaskTexture: vi.fn() },
    }) as unknown as Compositor;
    const before = compositor.maskGeometryToken('photo');
    compositor.copyMaskTexture('photo', 'backup');
    compositor.finishBoundedDocumentGeometry([{ layerId: 'photo' }] as unknown as Parameters<Compositor['finishBoundedDocumentGeometry']>[0]);
    const moved = compositor.maskGeometryToken('photo');
    expect(moved).not.toBe(before);
    compositor.copyMaskTexture('photo', 'moved backup');
    compositor.replaceMaskTexture('backup', 'photo');
    expect(compositor.maskGeometryToken('photo')).toBe(before);
    compositor.restoreMaskTexture('moved backup', 'photo');
    expect(compositor.maskGeometryToken('photo')).toBe(moved);
  });

  it('does not keep a blank mask when the graphics card refuses the upload', () => {
    const errors = [7, 0, 1285];
    const deleteMaskResource = vi.fn(), uploadMaskDataTopDown = vi.fn();
    const compositor = Object.assign(engine({}) as object, {
      gl: { NO_ERROR: 0, getError: () => errors.shift() ?? 0, isContextLost: () => false }, uploadMaskDataTopDown, deleteMaskResource,
    }) as unknown as Compositor;
    expect(() => { compositor.reinstallMask(layer, 2, 1, new Float32Array(2)); }).toThrow('graphics card');
    expect(uploadMaskDataTopDown).toHaveBeenCalledOnce();
    expect(deleteMaskResource).toHaveBeenCalledWith('photo');
  });
});

describe('replacing a layer texture', () => {
  it.each([[2, 'kept'], [3, 'gone']])('from a backup %s pixels wide leaves the mask %s', (width, mask) => {
    const textures = new Map<string, { width: number; height: number; pixels: string; mask?: string }>([
      ['backup', { width, height: 1, pixels: 'before' }], ['photo', { width: 2, height: 1, pixels: 'after', mask: 'kept' }],
    ]);
    const copy = (from: { pixels: string }, to: { pixels: string }) => { to.pixels = from.pixels; return true; };
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      materializeLazyBackup: vi.fn(), materializeLazyBackupsForSource: vi.fn(), bumpLayerSourceRevision: vi.fn(), copyTexture: copy, copyTextureChecked: copy,
      resources: {
        getTexture: (id: string) => textures.get(id) ?? null,
        createLayerTexture: (id: string, w: number, height: number) => { const made = { width: w, height, pixels: '' }; textures.set(id, made); return made; },
      },
    }) as unknown as Compositor;
    compositor.replaceLayerTexture('backup', 'photo');
    expect(textures.get('photo')).toMatchObject({ width, pixels: 'before' });
    expect(textures.get('photo')?.mask ?? 'gone').toBe(mask);
  });
});
