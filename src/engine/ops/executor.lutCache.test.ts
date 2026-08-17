import { describe, expect, it, vi } from 'vitest';
import { OpExecutor } from './executor';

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
