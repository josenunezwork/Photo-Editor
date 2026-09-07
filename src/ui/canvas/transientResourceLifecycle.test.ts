import { describe, expect, it, vi } from 'vitest';
import { createRasterLayer } from '@/model/Layer';
import type { LayerResourceBridge } from '@/state/editorStore';
import type { TransientLayerResourceRequestV1 } from '@/lib/shell/transientResourcePlane';
import { installTransientResources, releaseTransientResources } from './transientResourceLifecycle';

function fixture() {
  const layer = createRasterLayer({ id: 'temporary', name: 'Temporary', width: 2, height: 2 });
  const textures = new Set<string>();
  const masks = new Set<string>();
  const order: string[] = [];
  const bridge = {
    duplicateLayer: vi.fn<LayerResourceBridge['duplicateLayer']>((_source, target) => { textures.add(target.id); }),
    createMask: vi.fn<LayerResourceBridge['createMask']>(target => { textures.add(target.id); masks.add(target.id); }),
    uploadMask: vi.fn<LayerResourceBridge['uploadMask']>(),
    deleteMask: vi.fn((id: string) => { order.push('mask'); masks.delete(id); }),
    disposeLayer: vi.fn((id: string) => { order.push('layer'); masks.delete(id); textures.delete(id); }),
  };
  const mask: TransientLayerResourceRequestV1 = { kind: 'mask', layerId: layer.id, width: 2, height: 2, data: new Float32Array(4) };
  const duplicate: TransientLayerResourceRequestV1 = { kind: 'duplicate-raster', layerId: layer.id, sourceLayerId: 'source' };
  const install = (resources: readonly TransientLayerResourceRequestV1[], isCurrent = () => true) => installTransientResources({ bridge, resources,
    findLayer: id => id === layer.id ? layer : undefined, resourceAbsent: id => !textures.has(id), isCurrent });
  return { bridge, textures, masks, mask, duplicate, order, install };
}

describe('transient GPU resource lifecycle', () => {
  it('releases the dummy source texture created with a mask-only layer', () => {
    const f = fixture();
    const installed = f.install([f.mask]);
    expect(f.textures.size).toBe(1); expect(f.masks.size).toBe(1);
    releaseTransientResources(f.bridge, installed!);
    expect(f.textures.size).toBe(0); expect(f.masks.size).toBe(0); expect(f.order).toEqual(['layer']);
  });
  it('releases a duplicate mask before the raster that owns its source', () => {
    const f = fixture();
    releaseTransientResources(f.bridge, f.install([f.duplicate, f.mask])!);
    expect(f.order).toEqual(['mask', 'layer']); expect(f.textures.size).toBe(0);
  });
  it.each(['createMask', 'duplicateLayer'] as const)('cleans partial %s allocation when it throws', method => {
    const f = fixture();
    f.bridge[method].mockImplementationOnce(() => { f.textures.add('temporary'); throw new Error('allocation failed'); });
    expect(f.install([method === 'createMask' ? f.mask : f.duplicate])).toBeNull();
    expect(f.textures.size).toBe(0); expect(f.order).toEqual(['layer']);
  });
  it('does not overwrite or free a resource it did not create', () => {
    const f = fixture(); f.textures.add('temporary');
    expect(f.install([f.mask])).toBeNull();
    expect(f.bridge.createMask).not.toHaveBeenCalled(); expect(f.bridge.disposeLayer).not.toHaveBeenCalled();
    expect(f.textures.has('temporary')).toBe(true);
  });
  it('frees allocations on the original bridge when currentness changes during upload', () => {
    const f = fixture(); let current = true;
    f.bridge.uploadMask.mockImplementationOnce(() => { current = false; });
    expect(f.install([f.mask], () => current)).toBeNull(); expect(f.textures.size).toBe(0);
  });
  it('continues freeing other resources if mask release throws', () => {
    const f = fixture(); const installed = f.install([f.duplicate, f.mask])!;
    f.bridge.deleteMask.mockImplementationOnce(() => { throw new Error('mask release failed'); });
    releaseTransientResources(f.bridge, installed);
    expect(f.textures.size).toBe(0); expect(f.masks.size).toBe(0);
  });
});
