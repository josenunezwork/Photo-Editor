import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleTestProof, sampleTestSources, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { PhotoContextInput } from '@/lib/automation/project/context/photoContext';
import { buildPhotoContext } from '@/lib/automation/project/context/photoContext';
import { methodJobJson } from './projectMethodPlan';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';

const shared = vi.hoisted(() => ({ hold: false }));
vi.mock('@/lib/automation/generalImage/methodLocalRunner', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/methodLocalRunner')>();
  return {
    ...actual,
    runLocalMethod: vi.fn(async (...args: Parameters<typeof actual.runLocalMethod>) => {
      const result = await actual.runLocalMethod(...args);
      return shared.hold ? { status: 'needs-check' as const, receipt: { ...result.receipt,
        failures: ['source-enlargement-required'], requiredEnlargement: 2.5, enlargementLimit: 1.5 } } : result;
    }),
  };
});

afterEach(() => { shared.hold = false; });

async function inputs() {
  const version = await sampleTestVersion();
  const { proof } = await sampleTestProof(version, 3);
  const [source] = await sampleTestSources(1);
  const expected = (await methodSampleWitness(source!.identity, source!))!;
  return { source: source!, expected, definition: version.definition, parameters: proof.parameters, markSet: null,
    assertActive: () => undefined };
}

const json = (value: unknown) => methodJobJson(value);

describe('prepareProjectMethodItem photo context (shadow)', () => {
  it('reports the plain values of a held photo beside an unchanged result', async () => {
    const base = await inputs();
    shared.hold = true;
    const without = await prepareProjectMethodItem(base);
    const seen: PhotoContextInput[] = [];
    const withContext = await prepareProjectMethodItem({ ...base, onPhotoContext: c => { seen.push(c); } });
    expect(without.kind).toBe('skip');
    expect(json(withContext)).toBe(json(without));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ nativeWidth: base.source.width, nativeHeight: base.source.height,
      enlargementLimit: 1.5, holdReason: 'source-enlargement-required' });
    expect(buildPhotoContext(seen[0]!)).toMatchObject({ holdReason: 'source-enlargement-required', enlargementLimit: 1.5 });
  }, 60_000);

  it('ignores a throwing callback, reports a stale source, and reports a passed photo without a hold reason', async () => {
    const base = await inputs();
    shared.hold = true;
    const without = await prepareProjectMethodItem(base);
    const thrown = await prepareProjectMethodItem({ ...base, onPhotoContext: () => { throw new Error('boom'); } });
    expect(json(thrown)).toBe(json(without));

    const seen: PhotoContextInput[] = [];
    const stale = await prepareProjectMethodItem({ ...base, expected: { ...base.expected, pixelDigest: '0'.repeat(64) },
      onPhotoContext: c => { seen.push(c); } });
    expect(stale).toEqual({ kind: 'skip', reason: COPY.staleSource });
    expect(buildPhotoContext(seen[0]!)?.holdReason).toBe('stale-source');

    shared.hold = false;
    const passedSeen: PhotoContextInput[] = [];
    const plain = await prepareProjectMethodItem(base);
    const passed = await prepareProjectMethodItem({ ...base, onPhotoContext: c => { passedSeen.push(c); } });
    expect(passed.kind).toBe('passed');
    expect(passed).toEqual(plain);
    // A released photo: its size (and scene) only, so the shadow scene log can key on it.
    expect(passedSeen).toHaveLength(1);
    expect(buildPhotoContext(passedSeen[0]!)?.holdReason).toBeUndefined();
    const thrownPassed = await prepareProjectMethodItem({ ...base, onPhotoContext: () => { throw new Error('boom'); } });
    expect(thrownPassed).toEqual(plain);
  }, 60_000);
});
