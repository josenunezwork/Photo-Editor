import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { BRAND_KIT_V1, digestBrandKitV1, type BrandKitV1 } from '@/lib/automation/studio/brand/brandKit';
import { CREATIVE_STUDIO_V1 } from '@/lib/automation/studio/contracts';
import { computeReferenceFactsV1 } from '@/lib/automation/studio/references/computeReferenceFacts';
import { digestReferenceFactsV1, type ReferenceFactsV1 } from '@/lib/automation/studio/references/referenceFacts';
import { TASTE_MEMORY_RETENTION_MS, createTasteEventV1, type TasteEventV1 } from '@/lib/automation/studio/memory/tasteMemory';
import { createStudioStorageIntegrity, type StudioStorageIntegrity } from './studioStorageIntegrity';
import {
  CREATIVE_STUDIO_BRAND_KITS_STORE,
  CREATIVE_STUDIO_DB_VERSION,
  CREATIVE_STUDIO_DURABLE_POLICY,
  CREATIVE_STUDIO_TASTE_STORE,
  CreativeStudioDatabase,
} from './creativeStudioDatabase';

/**
 * The durable half of the Studio's storage (ADR 0042). These rows are the only
 * ones in the database that outlive a session, so the assertions here are about
 * the two properties that makes possible: a tag that actually gates a read, and
 * a lifetime that no session owns.
 */

const NOW = 1_700_000_000_000;

function kitValue(name = 'Northwind Studio'): Record<string, unknown> {
  return {
    version: BRAND_KIT_V1,
    kind: 'brand-kit',
    name,
    colors: [{ slot: 'primary', hex: '#123456' }, { slot: 'ink', hex: '#101014' }],
    fonts: [{ slot: 'display', family: 'Sofia Pro' }],
    typeScale: [{ id: 'display', sizePm: 1_200, lineHeightBp: 10_500, trackingBp: -200, weight: 700 }],
    spacingScale: [{ id: 'sm', pm: 100 }, { id: 'lg', pm: 400 }],
    voice: ['plain-language'],
    doNot: ['no-centred-body'],
  };
}

function referenceFacts(): ReferenceFactsV1 {
  const width = 32;
  const height = 16;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    const offset = index * 4;
    const warm = index % 3 === 0;
    rgba[offset] = warm ? 220 : 20;
    rgba[offset + 1] = 120;
    rgba[offset + 2] = warm ? 40 : 200;
    rgba[offset + 3] = 255;
  }
  const facts = computeReferenceFactsV1({ digest: 'b'.repeat(64), role: 'palette', width, height, rgba });
  if (!facts) throw new Error('Expected the reference sample to describe.');
  return facts;
}

async function tasteEvent(index: number): Promise<TasteEventV1> {
  const event = await createTasteEventV1({
    briefDigest: 'a'.repeat(64),
    chosen: { specDigest: `${index}`.padStart(64, '1'), attributes: ['grid-declared'], findings: [] },
    rejected: { specDigest: `${index}`.padStart(64, '2'), attributes: ['centred-headline'], findings: [] },
  }, NOW + index);
  if (!event) throw new Error('Expected the taste event to record.');
  return event;
}

function database(
  factory: IDBFactory | undefined,
  name: string,
  integrity?: StudioStorageIntegrity,
  now: () => number = () => NOW,
): CreativeStudioDatabase {
  return new CreativeStudioDatabase({ indexedDb: factory, databaseName: name, now, integrity });
}

function rawOpen(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, CREATIVE_STUDIO_DB_VERSION);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function rawGetAll(factory: IDBFactory, name: string, store: string): Promise<Record<string, unknown>[]> {
  const handle = await rawOpen(factory, name);
  const values = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
    const request = handle.transaction(store, 'readonly').objectStore(store).getAll();
    request.onsuccess = () => resolve(request.result as Record<string, unknown>[]);
    request.onerror = () => reject(request.error);
  });
  handle.close();
  return values;
}

async function rawPut(factory: IDBFactory, name: string, store: string, value: unknown): Promise<void> {
  const handle = await rawOpen(factory, name);
  await new Promise<void>((resolve, reject) => {
    const tx = handle.transaction(store, 'readwrite');
    tx.objectStore(store).put(value);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
  handle.close();
}

describe('Creative Studio durable assets', () => {
  it('round trips a brand kit and lets a person delete it', async () => {
    const factory = new IDBFactory();
    const store = database(factory, `durable-kit-${Math.random()}`);
    const digest = await digestBrandKitV1(kitValue());

    await expect(store.saveBrandKit(kitValue())).resolves.toEqual({ status: 'created', persistence: 'persistent' });

    const loaded = await store.loadBrandKit(digest);
    expect(loaded.status).toBe('loaded');
    expect((loaded.value as BrandKitV1).name).toBe('Northwind Studio');
    await expect(store.listBrandKits()).resolves.toMatchObject({ status: 'listed', corruptCount: 0 });
    await expect(store.deleteBrandKit(digest)).resolves.toEqual({ status: 'deleted', persistence: 'persistent' });
    await expect(store.loadBrandKit(digest)).resolves.toMatchObject({ status: 'missing', value: null });
    await expect(store.deleteBrandKit(digest)).resolves.toEqual({ status: 'missing', persistence: 'persistent' });
  });

  it('treats an identical save as the same asset and a different one as a conflict', async () => {
    const factory = new IDBFactory();
    const name = `durable-conflict-${Math.random()}`;
    const store = database(factory, name);
    const digest = await digestBrandKitV1(kitValue());

    await store.saveBrandKit(kitValue());
    await expect(store.saveBrandKit(kitValue())).resolves.toEqual({ status: 'existing', persistence: 'persistent' });

    // A digest-keyed store makes a same-key hit the same asset by definition,
    // so anything else sitting there is a conflict rather than a stale copy to
    // overwrite.
    const [row] = await rawGetAll(factory, name, CREATIVE_STUDIO_BRAND_KITS_STORE);
    await rawPut(factory, name, CREATIVE_STUDIO_BRAND_KITS_STORE, { ...row, canonical: '{"kind":"brand-kit"}' });

    await expect(store.saveBrandKit(kitValue())).resolves.toEqual({ status: 'conflict', persistence: 'persistent' });
    await expect(store.loadBrandKit(digest)).resolves.toMatchObject({ status: 'corrupt', value: null });
  });

  it('reads a tampered row as corrupt, whichever field was touched', async () => {
    const factory = new IDBFactory();
    const name = `durable-tamper-${Math.random()}`;
    const store = database(factory, name);
    const digest = await digestBrandKitV1(kitValue());
    await store.saveBrandKit(kitValue());
    const [original] = await rawGetAll(factory, name, CREATIVE_STUDIO_BRAND_KITS_STORE);

    const tampered: readonly (readonly [string, Record<string, unknown>])[] = [
      ['a back-dated row', { ...original, createdAt: NOW - 1 }],
      ['a re-signed-looking tag', { ...original, tag: 'a'.repeat(64) }],
      ['an edited canonical form', { ...original, canonical: (original!.canonical as string).replace('Northwind', 'Southwind') }],
      ['a dropped field', { digest: original!.digest, canonical: original!.canonical, createdAt: original!.createdAt }],
      ['an added field', { ...original, source: 'import' }],
    ];

    for (const [label, value] of tampered) {
      await rawPut(factory, name, CREATIVE_STUDIO_BRAND_KITS_STORE, value);

      expect((await store.loadBrandKit(digest)).status, label).toBe('corrupt');
      expect((await store.listBrandKits()).corruptCount, label).toBe(1);
    }
  });

  it('writes no row at all when it cannot tag one', async () => {
    const factory = new IDBFactory();
    const name = `durable-untagged-${Math.random()}`;
    // A profile with no WebCrypto cannot tag a row. Storing one anyway would
    // turn a missing primitive into a row that reads corrupt forever, so the
    // write fails and the store stays empty.
    const store = database(factory, name, { sign: async () => null, verify: async () => false });

    await expect(store.saveBrandKit(kitValue())).resolves.toEqual({ status: 'failed', persistence: 'persistent' });
    await expect(store.listBrandKits()).resolves.toMatchObject({ status: 'listed', entries: [], corruptCount: 0 });
    await expect(rawGetAll(factory, name, CREATIVE_STUDIO_BRAND_KITS_STORE)).resolves.toEqual([]);
  });

  it('binds a tag to the profile that wrote it', async () => {
    const factory = new IDBFactory();
    const name = `durable-foreign-${Math.random()}`;
    const digest = await digestBrandKitV1(kitValue());
    await database(factory, name).saveBrandKit(kitValue());

    const foreign = database(factory, name, createStudioStorageIntegrity({ databaseName: `${name}-other`, indexedDb: factory }));

    await expect(foreign.loadBrandKit(digest)).resolves.toMatchObject({ status: 'corrupt', value: null });
  });

  it('refuses over its cap rather than evicting something a person typed', async () => {
    const factory = new IDBFactory();
    const name = `durable-cap-${Math.random()}`;
    const store = database(factory, name);
    const names = Array.from({ length: CREATIVE_STUDIO_DURABLE_POLICY.maxBrandKits }, (_, index) => `Kit ${index}`);

    for (const kitName of names) {
      await expect(store.saveBrandKit(kitValue(kitName))).resolves.toEqual({ status: 'created', persistence: 'persistent' });
    }
    await expect(store.saveBrandKit(kitValue('One too many'))).resolves.toEqual({ status: 'quota-exceeded', persistence: 'persistent' });

    const listed = await store.listBrandKits();
    expect(listed.entries).toHaveLength(CREATIVE_STUDIO_DURABLE_POLICY.maxBrandKits);
    expect(listed.entries.map((entry) => entry.value.name).sort()).toEqual([...names].sort());
  });

  it('refuses a value its grammar does not admit', async () => {
    const store = database(new IDBFactory(), `durable-invalid-${Math.random()}`);

    await expect(store.saveBrandKit({ ...kitValue(), colors: [{ slot: 'primary', hex: '#12345F' }] }))
      .resolves.toEqual({ status: 'invalid', persistence: 'persistent' });
    await expect(store.saveReferenceFacts({ kind: 'reference-facts' }))
      .resolves.toEqual({ status: 'invalid', persistence: 'persistent' });
    await expect(store.recordTasteEvent({ ...await tasteEvent(1), eventDigest: 'f'.repeat(64) }))
      .resolves.toEqual({ status: 'invalid', persistence: 'persistent' });
  });

  it('round trips reference facts as a durable board entry', async () => {
    const factory = new IDBFactory();
    const store = database(factory, `durable-reference-${Math.random()}`);
    const facts = referenceFacts();
    const digest = await digestReferenceFactsV1(facts);

    await expect(store.saveReferenceFacts(facts)).resolves.toEqual({ status: 'created', persistence: 'persistent' });

    const loaded = await store.loadReferenceFacts(digest);
    expect(loaded.status).toBe('loaded');
    expect(loaded.value).toEqual(facts);
    await expect(store.listReferenceBoard()).resolves.toMatchObject({ status: 'listed', corruptCount: 0 });
    await expect(store.deleteReferenceFacts(digest)).resolves.toMatchObject({ status: 'deleted' });
  });

  it('records taste events newest first and clears them on request', async () => {
    const factory = new IDBFactory();
    const name = `durable-taste-${Math.random()}`;
    // A moving clock, so "newest first" is proved by the timestamps rather than
    // by the digest tie-break that orders same-instant rows.
    let clock = NOW;
    const store = database(factory, name, undefined, () => (clock += 1_000));
    const events = [await tasteEvent(1), await tasteEvent(2), await tasteEvent(3)];

    for (const event of events) {
      await expect(store.recordTasteEvent(event)).resolves.toEqual({ status: 'created', persistence: 'persistent' });
    }

    const listed = await store.listTasteEvents();
    expect(listed.entries.map((entry) => entry.value.chosenSpecDigest))
      .toEqual([...events].reverse().map((event) => event.chosenSpecDigest));

    await expect(store.deleteTasteEvent(events[0]!.eventDigest)).resolves.toMatchObject({ status: 'deleted' });
    await expect(store.clearTasteMemory()).resolves.toMatchObject({ status: 'deleted' });
    await expect(store.listTasteEvents()).resolves.toMatchObject({ entries: [] });
    await expect(store.clearTasteMemory()).resolves.toMatchObject({ status: 'missing' });
    await expect(rawGetAll(factory, name, CREATIVE_STUDIO_TASTE_STORE)).resolves.toEqual([]);
  });

  it('keeps durable assets when the session that used them is deleted', async () => {
    const factory = new IDBFactory();
    const name = `durable-session-${Math.random()}`;
    const store = database(factory, name);
    const digest = await digestBrandKitV1(kitValue());
    await store.saveBrandKit(kitValue());

    // A brand outlives the brief it was first used on; that is the whole point
    // of ADR 0042, and it is why these rows carry no session key.
    //
    // This has to delete a REAL session to mean anything. An earlier version of
    // this test asserted that acquiring a capability for a session that was
    // never created returns null, which is true and proves nothing: it would
    // still pass if a future change made session deletion cascade into the
    // durable stores, which is the exact regression the test is named for.
    const sessionKey = 'd'.repeat(64);
    expect(await store.createSession(sessionKey, {
      version: CREATIVE_STUDIO_V1, kind: 'creative-studio-session', phase: 'briefing',
      briefDigest: 'e'.repeat(64), source: { sourceDigest: 'f'.repeat(64), sourceRevision: 1 },
      generation: 0, candidateDigests: [], selectedCandidateDigest: null, publishedReceiptDigest: null,
    })).toMatchObject({ status: 'created' });

    const capability = await store.acquireSessionWriteCapability(sessionKey);
    expect(capability).not.toBeNull();
    await expect(store.deleteSession(capability!)).resolves.toMatchObject({ status: 'deleted' });
    await expect(store.listSessions()).resolves.toMatchObject({ sessions: [] });

    await expect(store.loadBrandKit(digest)).resolves.toMatchObject({ status: 'loaded' });
    await expect(store.listTasteEvents()).resolves.toMatchObject({ status: 'listed' });
  });

  /**
   * The store must not be able to be full and empty at the same time.
   *
   * Taste events are the only durable rows with a retention window. Every
   * reader filters expired events out, so once the cap is reached the store
   * would report `quota-exceeded` on every write while listing nothing at all —
   * taste memory jams permanently after the 128th choice a person makes, and
   * the failure is invisible because the symptom is "no preferences learned".
   * Expiry is therefore enforced by the writer that owns the cap.
   */
  it('prunes expired taste events instead of jamming at the cap', async () => {
    const factory = new IDBFactory();
    let clock = NOW;
    const store = database(factory, `durable-taste-retention-${Math.random()}`, undefined, () => clock);

    for (let index = 0; index < CREATIVE_STUDIO_DURABLE_POLICY.maxTasteEvents; index += 1) {
      await expect(store.recordTasteEvent(await tasteEvent(index))).resolves
        .toEqual({ status: 'created', persistence: 'persistent' });
    }
    // Full, and honestly so: nothing has expired yet, so nothing is evicted.
    await expect(store.recordTasteEvent(await tasteEvent(9_000)))
      .resolves.toEqual({ status: 'quota-exceeded', persistence: 'persistent' });
    expect((await store.listTasteEvents()).entries).toHaveLength(CREATIVE_STUDIO_DURABLE_POLICY.maxTasteEvents);

    clock = NOW + TASTE_MEMORY_RETENTION_MS + 1;

    // Every stored row is now past its window, so it occupies no slot and
    // appears in no listing.
    const listedAfter = await store.listTasteEvents();
    expect(listedAfter.entries).toHaveLength(0);
    // Expired is not corrupt; `corruptCount` reports tampering and must stay 0.
    expect(listedAfter.corruptCount).toBe(0);

    await expect(store.recordTasteEvent(await tasteEvent(9_001)))
      .resolves.toEqual({ status: 'created', persistence: 'persistent' });
    expect((await store.listTasteEvents()).entries).toHaveLength(1);
  });

  it('prunes expired taste events with no IndexedDB at all', async () => {
    let clock = NOW;
    const store = database(undefined, `durable-taste-retention-ephemeral-${Math.random()}`, undefined, () => clock);

    for (let index = 0; index < CREATIVE_STUDIO_DURABLE_POLICY.maxTasteEvents; index += 1) {
      await expect(store.recordTasteEvent(await tasteEvent(index))).resolves
        .toEqual({ status: 'created', persistence: 'ephemeral' });
    }
    await expect(store.recordTasteEvent(await tasteEvent(9_000)))
      .resolves.toEqual({ status: 'quota-exceeded', persistence: 'ephemeral' });

    clock = NOW + TASTE_MEMORY_RETENTION_MS + 1;
    await expect(store.recordTasteEvent(await tasteEvent(9_001)))
      .resolves.toEqual({ status: 'created', persistence: 'ephemeral' });
    expect((await store.listTasteEvents()).entries).toHaveLength(1);
  });

  it('does not prune a store whose grammar has no retention window', async () => {
    let clock = NOW;
    const store = database(new IDBFactory(), `durable-nonexpiring-${Math.random()}`, undefined, () => clock);
    const digest = await digestBrandKitV1(kitValue());
    await expect(store.saveBrandKit(kitValue())).resolves.toMatchObject({ status: 'created' });

    // A brand kit has no window, so no amount of elapsed time may drop it.
    clock = NOW + TASTE_MEMORY_RETENTION_MS * 10;
    await expect(store.loadBrandKit(digest)).resolves.toMatchObject({ status: 'loaded' });
    expect((await store.listBrandKits()).entries).toHaveLength(1);
  });

  it('behaves the same way with no IndexedDB at all', async () => {
    const store = database(undefined, `durable-ephemeral-${Math.random()}`);
    const digest = await digestBrandKitV1(kitValue());

    await expect(store.saveBrandKit(kitValue())).resolves.toEqual({ status: 'created', persistence: 'ephemeral' });
    await expect(store.saveBrandKit(kitValue())).resolves.toEqual({ status: 'existing', persistence: 'ephemeral' });
    await expect(store.loadBrandKit(digest)).resolves.toMatchObject({ status: 'loaded', persistence: 'ephemeral' });
    await expect(store.listBrandKits()).resolves.toMatchObject({ status: 'listed', corruptCount: 0, persistence: 'ephemeral' });
    await expect(store.deleteBrandKit(digest)).resolves.toEqual({ status: 'deleted', persistence: 'ephemeral' });
    await expect(store.loadBrandKit(digest)).resolves.toMatchObject({ status: 'missing', persistence: 'ephemeral' });
  });

  it('reports a missing digest rather than guessing', async () => {
    const store = database(new IDBFactory(), `durable-missing-${Math.random()}`);

    await expect(store.loadBrandKit('not-a-digest')).resolves.toMatchObject({ status: 'missing' });
    await expect(store.loadBrandKit('e'.repeat(64))).resolves.toMatchObject({ status: 'missing' });
  });
});
