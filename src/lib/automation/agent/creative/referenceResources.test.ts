import { describe, expect, it, vi } from 'vitest';
import { createCreativeReferenceResourcesV1 } from './referenceResources';
import type { CreativeReferenceAdmissionInputV1 } from './creativeSessionTypes';

function input(id: string): CreativeReferenceAdmissionInputV1 {
  return { referenceId: id, generation: 1, blob: new Blob([id], { type: 'image/png' }), signal: new AbortController().signal, isCurrent: () => true };
}

describe('single local reference resource owner', () => {
  it('replacement and teardown release every admitted image once', async () => {
    const release = vi.fn();
    const owner = createCreativeReferenceResourcesV1({ inspect: async () => ({ width: 1, height: 1 }), decode: async () => ({ width: 1, height: 1, release }), digest: async () => 'a'.repeat(64) });
    await owner.select(input('first'));
    expect(owner.read()?.id).toBe('first');
    await owner.select(input('second'));
    expect(release).toHaveBeenCalledTimes(1);
    expect(owner.read()?.id).toBe('second');
    owner.clear(); owner.clear();
    expect(release).toHaveBeenCalledTimes(2);
    expect(owner.read()).toBeNull();
  });

  it('teardown during digest prevents late resurrection and releases its decode', async () => {
    let resolveDigest!: (value: string) => void;
    let markDigestStarted!: () => void;
    const digestStarted = new Promise<void>((resolve) => { markDigestStarted = resolve; });
    const release = vi.fn();
    const owner = createCreativeReferenceResourcesV1({ inspect: async () => ({ width: 1, height: 1 }), decode: async () => ({ width: 1, height: 1, release }), digest: () => { markDigestStarted(); return new Promise((resolve) => { resolveDigest = resolve; }); } });
    const pending = owner.select(input('first'));
    await digestStarted;
    owner.clear();
    resolveDigest('a'.repeat(64));
    expect(await pending).toEqual({ code: 'refused', reason: 'cancelled' });
    expect(owner.read()).toBeNull();
    expect(release).toHaveBeenCalledOnce();
  });
});
