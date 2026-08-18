import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import {
  STUDIO_STORAGE_INTEGRITY_KINDS,
  createStudioStorageIntegrity,
  type StudioStorageIntegrity,
} from './studioStorageIntegrity';

/**
 * The first assertions ever run against the Studio's storage integrity tag.
 *
 * ADR 0042 makes wiring this module conditional on exactly this file existing,
 * and the reason is worth restating where the assertions live: adopting an
 * untested integrity primitive is worse than adopting none, because an untested
 * one still *looks* like a guarantee at every call site that reads a tag.
 *
 * What the tag actually promises, and therefore what is asserted here:
 *
 * - a row read back byte-for-byte as it was written verifies;
 * - any change to any field of the signed statement fails verification;
 * - a tag is bound to its row family (`kind`) and to its database, so a row
 *   cannot be lifted between stores or between profiles;
 * - every degraded path fails closed — no key, no WebCrypto, or an
 *   uncanonicalisable statement yields `null`/`false`, never a pass.
 *
 * What it deliberately does NOT promise, so nobody reads more into it later:
 * it is not a defence against script running in this origin. Anything that can
 * write the row store can also generate its own non-extractable HMAC key and
 * re-sign. The threat this closes is a *corrupted or foreign* row — storage
 * damage, a half-written upgrade, or another component writing rows it does not
 * own — which is precisely the failure mode the Studio's readers cannot
 * otherwise distinguish from real data. The comparison in `verify` is a plain
 * string equality for the same reason: there is no online oracle to time.
 */

const DATABASE = 'studio-integrity-test';

function integrity(name = DATABASE, factory: IDBFactory | undefined = new IDBFactory()): StudioStorageIntegrity {
  return createStudioStorageIntegrity({ databaseName: name, indexedDb: factory });
}

/** A statement with one of every JSON shape the canonicaliser admits. */
function statement() {
  return {
    digest: 'a'.repeat(64),
    createdAt: 1_700_000_000_000,
    canonical: '{"kind":"brand-kit"}',
    flags: [true, false],
    nested: { count: 3, label: 'kit' },
  };
}

async function signed(value: unknown = statement()): Promise<{ readonly tag: string; readonly port: StudioStorageIntegrity }> {
  const port = integrity();
  const tag = await port.sign('brand-kit', value);
  if (!tag) throw new Error('Expected a Studio storage integrity tag.');
  return { tag, port };
}

describe('Studio storage integrity', () => {
  it('round trips every closed row family', async () => {
    const port = integrity();

    for (const kind of STUDIO_STORAGE_INTEGRITY_KINDS) {
      const tag = await port.sign(kind, statement());

      expect(tag).toMatch(/^[a-f0-9]{64}$/u);
      expect(await port.verify(kind, statement(), tag)).toBe(true);
    }
  });

  it('signs by value, not by identity', async () => {
    const port = integrity();

    // A row is rebuilt from IndexedDB before it is verified, so a tag that
    // depended on object identity would fail every real read.
    const tag = await port.sign('artifact', statement());

    expect(await port.verify('artifact', JSON.parse(JSON.stringify(statement())) as unknown, tag)).toBe(true);
  });

  it('refuses a statement whose every field has been tampered with', async () => {
    const { tag, port } = await signed();

    const tampered: readonly (readonly [string, unknown])[] = [
      ['changed digest', { ...statement(), digest: 'b'.repeat(64) }],
      ['changed timestamp', { ...statement(), createdAt: 1_700_000_000_001 }],
      ['changed canonical', { ...statement(), canonical: '{"kind":"brand-kit" }' }],
      ['added field', { ...statement(), extra: 1 }],
      ['removed field', { digest: 'a'.repeat(64), createdAt: 1_700_000_000_000, canonical: '{"kind":"brand-kit"}', flags: [true, false] }],
      // Renamed, not deleted: the value is identical and only the key moved, so
      // this fails only because keys are inside the signed message.
      ['renamed field', { createdAt: 1_700_000_000_000, canonical: '{"kind":"brand-kit"}', flags: [true, false], nested: { count: 3, label: 'kit' }, Digest: 'a'.repeat(64) }],
      // Arrays keep their order through canonicalisation, so a reorder is a
      // real difference; if it ever verified, element order would be forgeable.
      ['reordered array', { ...statement(), flags: [false, true] }],
      ['numeric string substituted for a number', { ...statement(), createdAt: '1700000000000' }],
      ['nested field changed', { ...statement(), nested: { count: 4, label: 'kit' } }],
      ['emptied', {}],
    ];

    for (const [label, value] of tampered) {
      expect(await port.verify('brand-kit', value, tag), label).toBe(false);
    }
  });

  it('binds a tag to its row family', async () => {
    const port = integrity();
    const tag = await port.sign('brand-kit', statement());

    for (const kind of STUDIO_STORAGE_INTEGRITY_KINDS) {
      expect(await port.verify(kind, statement(), tag)).toBe(kind === 'brand-kit');
    }
  });

  it('binds a key to its database, so tags do not cross profiles', async () => {
    const shared = new IDBFactory();
    const left = integrity('studio-integrity-left', shared);
    const right = integrity('studio-integrity-right', shared);

    const tag = await left.sign('brand-kit', statement());

    expect(await left.verify('brand-kit', statement(), tag)).toBe(true);
    expect(await right.verify('brand-kit', statement(), tag)).toBe(false);
  });

  it('reuses the stored key across instances, so tags survive a reload', async () => {
    const shared = new IDBFactory();
    const before = integrity(DATABASE, shared);
    const tag = await before.sign('taste-event', statement());

    const after = integrity(DATABASE, shared);

    expect(await after.verify('taste-event', statement(), tag)).toBe(true);
  });

  it('generates an ephemeral key when IndexedDB is absent, and never shares it', async () => {
    const left = createStudioStorageIntegrity({ databaseName: DATABASE });
    const right = createStudioStorageIntegrity({ databaseName: DATABASE });

    const tag = await left.sign('reference-asset', statement());

    // Signing still works — a profile with no IndexedDB is degraded, not
    // broken — but an in-memory key cannot be the same key twice, so a tag
    // written in one such session must not verify in the next.
    expect(tag).toMatch(/^[a-f0-9]{64}$/u);
    expect(await left.verify('reference-asset', statement(), tag)).toBe(true);
    expect(await right.verify('reference-asset', statement(), tag)).toBe(false);
  });

  it('refuses every malformed tag shape', async () => {
    const port = integrity();

    const malformed: readonly unknown[] = [
      null,
      undefined,
      42,
      ['a'.repeat(64)],
      { tag: 'a'.repeat(64) },
      '',
      'a'.repeat(63),
      'a'.repeat(65),
      'A'.repeat(64),
      `${'a'.repeat(62)}zz`,
      ` ${'a'.repeat(64)}`,
    ];

    for (const tag of malformed) {
      expect(await port.verify('brand-kit', statement(), tag)).toBe(false);
    }
  });

  it('fails closed on a statement it cannot canonicalise', async () => {
    const port = integrity();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const aliased = { left: statement(), right: statement() };
    aliased.right = aliased.left;

    const unsignable: readonly (readonly [string, unknown])[] = [
      ['undefined', undefined],
      ['a function', () => 1],
      ['a cycle', cyclic],
      ['an alias', aliased],
      ['a non-finite number', { value: Number.POSITIVE_INFINITY }],
      ['a class instance', new Date(0)],
      ['a string past the canonical budget', { value: 'x'.repeat(70_000) }],
    ];

    for (const [label, value] of unsignable) {
      expect(await port.sign('brand-kit', value), label).toBeNull();
      // A statement that cannot be signed can never be verified either, so a
      // caller cannot smuggle an unsignable row past a reader by pairing it
      // with any tag at all.
      expect(await port.verify('brand-kit', value, 'a'.repeat(64)), label).toBe(false);
    }
  });

  it('fails closed when WebCrypto is unavailable', async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    if (!original) throw new Error('Expected a global crypto descriptor to restore.');
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined });

    try {
      const port = createStudioStorageIntegrity({ databaseName: DATABASE });

      expect(await port.sign('brand-kit', statement())).toBeNull();
      expect(await port.verify('brand-kit', statement(), 'a'.repeat(64))).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'crypto', original);
    }
  });

  it('fails closed when the key store cannot be opened', async () => {
    const factory = new IDBFactory();
    // A key database that is already at a higher version cannot be opened at
    // the integrity version, which is the shape a downgraded build sees.
    const blocker: IDBDatabase = await new Promise((resolve, reject) => {
      const request = factory.open(`${DATABASE}-integrity`, 9);
      request.onupgradeneeded = () => { request.result.createObjectStore('keys'); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    try {
      const port = integrity(DATABASE, factory);

      expect(await port.sign('brand-kit', statement())).toBeNull();
      expect(await port.verify('brand-kit', statement(), 'a'.repeat(64))).toBe(false);
    } finally {
      blocker.close();
    }
  });
});
