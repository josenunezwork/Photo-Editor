import { describe, expect, it } from 'vitest';

import {
  basisDigestOf, blocksKeep, decodeResultBasis, intentDigestOf, keptWouldChange, staleCauseOf,
  type CurrentBasisPartsV1, type ResultBasisV1, type StaleCause,
} from './resultBasis';

const H = (c: string) => c.repeat(64);

/** One fixed basis. Its two digests are pinned below; any change to how a digest is built fails this file. */
const fixedBasis = (): ResultBasisV1 => ({
  v: 1,
  place: { projectId: 'project-1', projectCreatedAt: 1_700_000_000_000, refId: 'ref-1', replacementEpoch: 0 },
  parts: {
    source: {
      head: { headTileDocumentId: 'tile-1', revisionAtAdd: 3, versionCount: 2 },
      decoder: 'browser-srgb-file-v1', sourceRasterDigest: H('1'), fileDigest: H('2'), fileByteLength: 4096, width: 1200, height: 800,
    },
    look: { lookMethodId: 'look-1', lookContentDigest: H('3'), invocationDigest: H('4') },
    override: 'keep-size',
    fixes: [{ id: 'fix-a', actionDigest: H('5') }, { id: 'fix-b', actionDigest: H('6') }],
    setInputs: { photoSetDigest: H('7'), markSetDigest: null, setSummaryDigest: H('8') },
    code: { implementationDigest: H('9'), catalogDigest: H('a') },
  },
});
const PINNED_INTENT = '7d98616aabb0d482b865c6de47383ec16e7305bdb0b53f9137f3ecfadbbc7e12';
const PINNED_BASIS = 'd7cb2f7ed8eefe823721fa7b6377aee5e278b7fa1bb3fcb8617fcc7276c3ce84';

const current = (basis: ResultBasisV1 = fixedBasis()): CurrentBasisPartsV1 => JSON.parse(JSON.stringify(basis.parts)) as CurrentBasisPartsV1;

describe('result basis digests', () => {
  it('matches the pinned vectors', async () => {
    const basis = fixedBasis();
    expect(await intentDigestOf(basis.parts)).toBe(PINNED_INTENT);
    expect(await basisDigestOf(basis)).toBe(PINNED_BASIS);
  });

  it('is stable under key order and differs between the two digests', async () => {
    const basis = fixedBasis();
    const reordered = JSON.parse(JSON.stringify({ parts: basis.parts, place: basis.place, v: 1 })) as ResultBasisV1;
    expect(await basisDigestOf(reordered)).toBe(await basisDigestOf(basis));
    expect(await intentDigestOf(reordered.parts)).toBe(await intentDigestOf(basis.parts));
    expect(await intentDigestOf(basis.parts)).not.toBe(await basisDigestOf(basis));
  });

  it('moves only the intent of the result a fix was added to', async () => {
    const one = fixedBasis();
    const other = { ...fixedBasis(), place: { ...fixedBasis().place, refId: 'ref-2' } };
    const otherBefore = await intentDigestOf(other.parts);
    const before = await intentDigestOf(one.parts);
    const withFix = { ...one.parts, fixes: [...one.parts.fixes, { id: 'fix-c', actionDigest: H('b') }] };
    expect(await intentDigestOf(withFix)).not.toBe(before);
    expect(await intentDigestOf(other.parts)).toBe(otherBefore);
  });

  it('moves the basis and not the intent when only the code changes', async () => {
    const basis = fixedBasis();
    const changed: ResultBasisV1 = { ...basis, parts: { ...basis.parts, code: { implementationDigest: H('c'), catalogDigest: H('a') } } };
    expect(await basisDigestOf(changed)).not.toBe(await basisDigestOf(basis));
    expect(await intentDigestOf(changed.parts)).toBe(await intentDigestOf(basis.parts));
  });
});

describe('staleCauseOf', () => {
  const recorded = fixedBasis().parts;
  const cases: readonly [StaleCause, (now: CurrentBasisPartsV1) => CurrentBasisPartsV1][] = [
    ['source-changed', now => ({ ...now, source: { ...(now.source as typeof recorded.source), sourceRasterDigest: H('f') } })],
    ['look-changed', now => ({ ...now, look: { ...now.look, invocationDigest: H('f') } })],
    ['fixes-changed', now => ({ ...now, fixes: [now.fixes[0]!, { id: 'fix-b', actionDigest: H('f') }] })],
    ['code-changed', now => ({ ...now, code: { ...now.code, catalogDigest: H('f') } })],
    ['set-changed', now => ({ ...now, setInputs: { ...now.setInputs, markSetDigest: H('f') } })],
  ];
  it.each(cases)('reports %s', (cause, change) => {
    expect(staleCauseOf(recorded, change(current()))).toBe(cause);
  });

  it('reports nothing when nothing differs', () => {
    expect(staleCauseOf(recorded, current())).toBeNull();
  });

  it('reports an override change as fixes-changed', () => {
    expect(staleCauseOf(recorded, { ...current(), override: null })).toBe('fixes-changed');
  });

  it('reports the earlier cause when two differ', () => {
    const now = current();
    expect(staleCauseOf(recorded, { ...now, look: { ...now.look, lookMethodId: 'look-2' }, setInputs: { ...now.setInputs, photoSetDigest: null } })).toBe('look-changed');
  });

  it('compares only the head when the current source is known by its head', () => {
    const now = current();
    expect(staleCauseOf(recorded, { ...now, source: { head: { ...recorded.source.head } } })).toBeNull();
    expect(staleCauseOf(recorded, { ...now, source: { head: { ...recorded.source.head, versionCount: 3 } } })).toBe('source-changed');
  });
});

describe('blocksKeep and keptWouldChange', () => {
  it('blocks Keep for four causes and not for set-changed or null', () => {
    for (const cause of ['source-changed', 'look-changed', 'fixes-changed', 'code-changed'] as const) expect(blocksKeep(cause)).toBe(true);
    expect(blocksKeep('set-changed')).toBe(false);
    expect(blocksKeep(null)).toBe(false);
  });

  const kept = { look: fixedBasis().parts.look, override: null, appliedFixIds: ['fix-a'] };
  it('is false when only code changed', () => {
    expect(keptWouldChange(kept, { look: { ...kept.look }, activeFixIds: new Set(['fix-a']) })).toBe(false);
  });
  it('is true when the look digest changed', () => {
    expect(keptWouldChange(kept, { look: { ...kept.look, lookContentDigest: H('f') }, activeFixIds: new Set(['fix-a']) })).toBe(true);
  });
  it('is true when an applied fix is no longer active', () => {
    expect(keptWouldChange(kept, { look: kept.look, activeFixIds: new Set() })).toBe(true);
  });
  it('is false when a new, unrelated fix became active', () => {
    expect(keptWouldChange(kept, { look: kept.look, activeFixIds: new Set(['fix-a', 'fix-z']) })).toBe(false);
  });
});

describe('decodeResultBasis', () => {
  it('decodes the fixed basis', () => {
    expect(decodeResultBasis(fixedBasis())).toEqual(fixedBasis());
  });

  it('refuses unsorted, repeated and too many fixes', () => {
    const withFixes = (fixes: unknown) => ({ ...fixedBasis(), parts: { ...fixedBasis().parts, fixes } });
    const fix = (id: string) => ({ id, actionDigest: H('5') });
    expect(decodeResultBasis(withFixes([fix('b'), fix('a')]))).toBeNull();
    expect(decodeResultBasis(withFixes([fix('a'), fix('a')]))).toBeNull();
    expect(decodeResultBasis(withFixes(Array.from({ length: 17 }, (_, i) => fix(`f${String(i).padStart(2, '0')}`))))).toBeNull();
    expect(decodeResultBasis(withFixes(Array.from({ length: 16 }, (_, i) => fix(`f${String(i).padStart(2, '0')}`))))).not.toBeNull();
  });

  it('refuses an unknown key, a missing key and v: 2', () => {
    expect(decodeResultBasis({ ...fixedBasis(), extra: 1 })).toBeNull();
    const { parts: _parts, ...missing } = fixedBasis();
    expect(decodeResultBasis(missing)).toBeNull();
    expect(decodeResultBasis({ ...fixedBasis(), v: 2 })).toBeNull();
  });
});
