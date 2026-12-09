import { describe, expect, it, vi } from 'vitest';
import { OpExecutor } from './executor';
import { createAdjustmentNode } from './registry';

type LutEntry = { kind: 'curve' | 'gradient-ramp'; key: string; texture: { destroy: () => void } };
type LutExecutor = { lutCache: Map<string, LutEntry> };
type LutLookupExecutor = LutExecutor & { touchLut: (nodeId: string, entry: LutEntry) => void };
const remember = (OpExecutor.prototype as unknown as { rememberLut: (this: LutExecutor, nodeId: string, entry: LutEntry) => void }).rememberLut;
const cached = (OpExecutor.prototype as unknown as { cachedLut: (this: LutLookupExecutor, nodeId: string, key: string, kind: LutEntry['kind']) => LutEntry['texture'] | null }).cachedLut;

describe('OpExecutor LUT cache retirement', () => {
  it('destroys a replaced node texture exactly once', () => {
    const first = { destroy: vi.fn() };
    const replacement = { destroy: vi.fn() };
    const executor: LutExecutor = { lutCache: new Map() };
    remember.call(executor, 'curve-1', { kind: 'curve', key: 'old', texture: first });
    remember.call(executor, 'curve-1', { kind: 'curve', key: 'new', texture: replacement });
    expect(first.destroy).toHaveBeenCalledOnce();
    expect(replacement.destroy).not.toHaveBeenCalled();
    remember.call(executor, 'curve-1', { kind: 'curve', key: 'same', texture: replacement });
    expect(replacement.destroy).not.toHaveBeenCalled();
  });

  it('evicts and destroys the least-recently-used LUT beyond the 128-entry cap', () => {
    const executor: LutExecutor = { lutCache: new Map() };
    const textures = Array.from({ length: 129 }, () => ({ destroy: vi.fn() }));
    textures.forEach((texture, index) => remember.call(executor, `node-${index}`, { kind: 'curve', key: `${index}`, texture }));
    expect(executor.lutCache).toHaveLength(128);
    expect(textures[0]!.destroy).toHaveBeenCalledOnce();
    expect(textures.slice(1).every((texture) => texture.destroy.mock.calls.length === 0)).toBe(true);
  });

  it('never reuses a same-node cache entry across Curve and Gradient Map allocation kinds', () => {
    const curve = { destroy: vi.fn() };
    const gradient = { destroy: vi.fn() };
    const executor: LutExecutor = { lutCache: new Map() };
    const lookup: LutLookupExecutor = {
      ...executor,
      touchLut(nodeId, entry) { this.lutCache.delete(nodeId); this.lutCache.set(nodeId, entry); },
    };
    remember.call(executor, 'shared-node', { kind: 'curve', key: 'same-param-hash', texture: curve });
    expect(cached.call(lookup, 'shared-node', 'same-param-hash', 'gradient-ramp')).toBeNull();
    remember.call(executor, 'shared-node', { kind: 'gradient-ramp', key: 'same-param-hash', texture: gradient });
    expect(curve.destroy).toHaveBeenCalledOnce();
    expect(cached.call(lookup, 'shared-node', 'same-param-hash', 'curve')).toBeNull();
    expect(cached.call(lookup, 'shared-node', 'same-param-hash', 'gradient-ramp')).toBe(gradient);
    const curveReplacement = { destroy: vi.fn() };
    remember.call(executor, 'shared-node', { kind: 'curve', key: 'same-param-hash', texture: curveReplacement });
    expect(gradient.destroy).toHaveBeenCalledOnce();
    expect(cached.call(lookup, 'shared-node', 'same-param-hash', 'curve')).toBe(curveReplacement);
  });
});

describe('OpExecutor LUT upload faults', () => {
  type LutTexture = { uploadPixels: () => void; destroy: () => void };
  type UploadExecutor = {
    gl: Record<string, number>;
    lutCache: Map<string, { kind: 'curve' | 'gradient-ramp'; key: string; texture: LutTexture }>;
    cachedLut: () => null;
    rememberLut: (nodeId: string, entry: { kind: 'curve' | 'gradient-ramp'; key: string; texture: LutTexture }) => void;
    invalidateEffectCache: (nodeId: string) => void;
  };
  const prototype = OpExecutor.prototype as unknown as {
    curveLut: (this: UploadExecutor, node: unknown) => LutTexture;
    gradientRampLut: (this: UploadExecutor, node: unknown) => LutTexture;
    rememberLut: UploadExecutor['rememberLut'];
    invalidateEffectCache: UploadExecutor['invalidateEffectCache'];
  };
  const executor = (): UploadExecutor => ({
    gl: {}, lutCache: new Map(), cachedLut: () => null,
    rememberLut: prototype.rememberLut, invalidateEffectCache: prototype.invalidateEffectCache,
  });

  it.each([
    ['curve', 'curveLut', createAdjustmentNode('curves')],
    ['gradient-ramp', 'gradientRampLut', createAdjustmentNode('gradient-map')],
  ] as const)('drops a reused %s texture whose re-upload faulted instead of keeping it under its old key', (kind, method, node) => {
    const texture = { destroy: vi.fn(), uploadPixels: vi.fn(() => { throw new Error('upload failed'); }) };
    const stub = executor();
    stub.lutCache.set(node.id, { kind, key: 'previous-params', texture });

    expect(() => prototype[method].call(stub, node)).toThrow('upload failed');
    // The texture may hold a partial upload; a later return to the old parameters must rebuild it.
    expect(stub.lutCache.has(node.id)).toBe(false);
    expect(texture.destroy).toHaveBeenCalledOnce();
  });
});
