import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { PixelBuffer } from '@/lib/export/encode';
import { computeCompressedPayloadChecksum } from '@/lib/platform/recoveryResourceCodec';
import {
  setRecoveryResourceWorkerFactoryForTests,
  type RecoveryResourceWorkerLike,
} from '@/lib/platform/recoveryResourceClient';
import type {
  RecoveryResourceWorkerRequest,
  RecoveryResourceWorkerResponse,
} from '@/lib/platform/recoveryResourceWorkerProtocol';
import { IndexedDbTileStore, type StoredRecoveryResourceRecord } from '@/lib/platform/tileStore';

import {
  PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID,
  PROJECT_SNAPSHOT_TILE_DATABASE,
  loadProjectDocumentSnapshotResource,
  prepareProjectDocumentSnapshot,
  projectSnapshotLayerMaskResourceId,
  projectSnapshotLayerSourceResourceId,
  saveProjectDocumentSnapshot,
} from './projectDocuments';

// Stored snapshot pixel bytes as the main-thread sync codec (fflate deflateSync, level 1) wrote them before
// hub ingest moved to the recovery worker. Never regenerate these: they are what users already have on disk.
const W = 16;
const H = 12;
const OLD_CODEC_RECORDS = {
  composite: {
    contentHash: 'rgba8:16x12:19af8533-f4f4a27a-ff4bbaa6-8cffb8c8', format: 'rgba8', rawByteLength: 768,
    compression: 'deflate', byteLength: 63, compressedChecksum: 3160331731,
    base64: 'hcoxAQAgDMRA5FQESlCCzhqCKWP6w21X67xJBzzDMzzDMzzDM7VnHfAMz/AMz/AMz9SddcAzPMMzPMMzPPMB',
  },
  source: {
    contentHash: 'rgba8:16x12:da09ab3b-e4f56f38-5b50db98-ae46bbae', format: 'rgba8', rawByteLength: 768,
    compression: 'raw', byteLength: 768, compressedChecksum: 3019356559,
    base64: 'zCYLoMWBBzOXIzbmNx5fvDf5JiKHwrr4V+EdyNHSER6Uw6w7XDMnGZAff9AsVV789R0i5wF3x/VdHCZizKJfmspCjbQqhqvupSiAJwZxkogoPtaCOPDkM63va+oDdCJBAKlVdPnHBK4R1tf62xldCseJSxEjRGHN2hskrOpDoB1aOcvjs7Fuhws7XmxEVINffwZGTj8TZFMdcgPrVWLD2JaNaAl4fuRaE6uxfgmO3AcUI8uf1b2CHUQ+MI70h3jS707Isl1fBgnsjqutnY2rYr97+GNSHlJEMZCq2ujfg5PNV6U9XRU/FuPigLzkq1Wlidnkvtw8k6hoXUapY9g/DpMz+6KVtMxRSVdvjt5U1VNjz+z+efJYkpQosPU+Yb8xVVPFtUm0tJJggnS/8zwhVrAmSdbXii9gfvMM+z9vY7Gxi3rQ18clOztVZjgZU+G2mdWKSxbRSZguhqOLskBtd/4xYYVX9wK7FUlYF55sicBA6i3GYUKULUUdGqBHBg5DhLF4OWjaO+Dbc2wID9HA86EZcH5pWiowZxOhj+8XfSLO+wZVlcs1R+gHlOw2OHRqozM2nkb9ny/Vr/H4KrYvSYMUY5b629xmxbRlyNoW/Xi1Xc/QMAMmXdb258R/sGESF8pFP7eQiGM43X90/r/RF60UXg5/51UeFumFQVo6Bsf9sGk0I4SmRG0l/J5+wREoE0lcKCZJWf1rwZer4uhOVZSaVBJL5lUeOv9wKzBc3thKphqs8uGitt6lRphDU+/Z7cdMtmidyCv/MI70v52LjXTAajGpNZndrFdCTIdDUvwH1eYl0YiDepd5R2SmdMRvRITmWHfEucW9GCJ6CWd2f/RCqVCkRtv+XVqqZ9/LXSJj03VyNugouuYLSDkx/mXEZwzRKHv9XXITe70vbJeoucIV3jqIB4TZ4OuH/FciYlaY48Ks4F7heMQ6D28jT65dm7+v8UHRN09q/YrNSSHADx1cnrUrfu6Zr7/XCypWCt1gkiYMD/lhYsgBAX200Enu',
  },
  mask: {
    contentHash: 'mask8:16x12:ba6a65e7-cfd11105-b9472dcd-764d7998', format: 'mask8', rawByteLength: 192,
    compression: 'deflate', byteLength: 12, compressedChecksum: 4142740501,
    base64: 'Y1BwSGhYcODBUKUB',
  },
} as const;

function fixtureBytes(name: keyof typeof OLD_CODEC_RECORDS): Uint8Array {
  return new Uint8Array(Buffer.from(OLD_CODEC_RECORDS[name].base64, 'base64'));
}

function compositePixels(): PixelBuffer {
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    data[i * 4] = (i % W) < 8 ? 40 : 210;
    data[i * 4 + 1] = (i >> 6) * 60;
    data[i * 4 + 2] = 90;
    data[i * 4 + 3] = 255;
  }
  return { width: W, height: H, data };
}

function sourcePixels(): PixelBuffer {
  const data = new Uint8Array(W * H * 4);
  let seed = 7;
  for (let i = 0; i < data.length; i += 1) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    data[i] = seed >>> 24;
  }
  return { width: W, height: H, data };
}

function maskPixels(): PixelBuffer {
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    const value = ((i % W) * 32) & 255;
    data.set([value, value, value, 255], i * 4);
  }
  return { width: W, height: H, data };
}

function photoDocument() {
  const layer = createRasterLayer({ name: 'Photo', width: W, height: H, hasMask: true });
  const document = createDocument({ name: 'Codec compatibility', width: W, height: H, layers: [layer] });
  const ids = {
    composite: PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID,
    source: projectSnapshotLayerSourceResourceId(layer.id),
    mask: projectSnapshotLayerMaskResourceId(layer.id),
  } as const;
  return { layer, document, ids };
}

/** Runs the real recovery worker module in-process, with structured-clone transfer like a browser Worker. */
async function installInProcessRecoveryWorker(): Promise<{ encode: number; decode: number }> {
  const counts = { encode: 0, decode: 0 };
  let workerOnMessage: ((event: { data: RecoveryResourceWorkerRequest }) => void) | null = null;
  let client: RecoveryResourceWorkerLike | null = null;
  vi.stubGlobal('self', {
    set onmessage(handler: typeof workerOnMessage) { workerOnMessage = handler; },
    get onmessage() { return workerOnMessage; },
    postMessage(message: RecoveryResourceWorkerResponse, transfer: Transferable[] = []) {
      const cloned = structuredClone(message, { transfer });
      setTimeout(() => client?.onmessage?.({ data: cloned } as MessageEvent<RecoveryResourceWorkerResponse>), 0);
    },
  });
  vi.resetModules();
  await import('@/lib/platform/recoveryResource.worker');
  setRecoveryResourceWorkerFactoryForTests(() => {
    client = {
      onmessage: null,
      onerror: null,
      postMessage(message, transfer = []) {
        counts[message.type] += 1;
        const cloned = structuredClone(message, { transfer });
        setTimeout(() => workerOnMessage?.({ data: cloned }), 0);
      },
      terminate() { client = null; },
    };
    return client;
  });
  return counts;
}

/** A worker that dies on every request, as a crashed or blocked browser Worker would. */
function installDeadRecoveryWorker(): { posted: number } {
  const counts = { posted: 0 };
  setRecoveryResourceWorkerFactoryForTests(() => {
    const worker: RecoveryResourceWorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage() {
        counts.posted += 1;
        setTimeout(() => worker.onerror?.({ message: 'worker died' } as ErrorEvent), 0);
      },
      terminate() {},
    };
    return worker;
  });
  return counts;
}

/** Writes a snapshot exactly as main writes one: payload v1 with resourceRefs, CAS rows of the old codec's bytes. */
async function storeOldCodecSnapshot(tileDocumentId: string, overrides: Partial<Record<keyof typeof OLD_CODEC_RECORDS, Uint8Array>> = {}) {
  const { document, ids } = photoDocument();
  const names = ['composite', 'source', 'mask'] as const;
  const casWrites: StoredRecoveryResourceRecord[] = names.map((name) => {
    const fixture = OLD_CODEC_RECORDS[name];
    const data = overrides[name] ?? fixtureBytes(name);
    return {
      contentHash: fixture.contentHash,
      format: fixture.format,
      width: W,
      height: H,
      rawByteLength: fixture.rawByteLength,
      byteLength: data.byteLength,
      compression: fixture.compression,
      compressedChecksum: overrides[name] ? computeCompressedPayloadChecksum(data) : fixture.compressedChecksum,
      data,
      savedAt: 10,
    };
  });
  const resourceRefs = Object.fromEntries(names.map((name) => [ids[name], {
    contentHash: OLD_CODEC_RECORDS[name].contentHash, format: OLD_CODEC_RECORDS[name].format, width: W, height: H,
  }]));
  const hashes = names.map((name) => OLD_CODEC_RECORDS[name].contentHash);
  const store = new IndexedDbTileStore({ databaseName: PROJECT_SNAPSHOT_TILE_DATABASE });
  await store.saveCasDocument({
    documentId: tileDocumentId,
    estimatedBytes: W * H * 4 * 3,
    payload: { version: 1 as const, document, fidelity: 'editable' as const, resourceRefs },
    resourceIds: names.map((name) => ids[name]),
    resourceHashes: hashes,
    savedAt: 10,
    sessionKey: tileDocumentId,
    version: 1,
  }, casWrites, hashes);
  return ids;
}

describe('project snapshot pixel codec compatibility across the move to the recovery worker', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  afterEach(() => {
    setRecoveryResourceWorkerFactoryForTests(null);
    vi.unstubAllGlobals();
  });

  it('writes byte-identical CAS rows to the old main-thread codec through the worker', async () => {
    const counts = await installInProcessRecoveryWorker();
    const { document } = photoDocument();
    const composite = compositePixels();
    const source = sourcePixels();
    const mask = maskPixels();
    const input = {
      document, fidelity: 'editable' as const, composite,
      readLayerPixels: () => source, readMaskPixels: () => mask,
    };

    await saveProjectDocumentSnapshot(input);

    expect(counts.encode).toBe(3);
    const store = new IndexedDbTileStore({ databaseName: PROJECT_SNAPSHOT_TILE_DATABASE });
    for (const name of ['composite', 'source', 'mask'] as const) {
      const fixture = OLD_CODEC_RECORDS[name];
      const stored = await store.loadCasResource(fixture.contentHash);
      expect(stored, name).not.toBeNull();
      expect({
        format: stored!.format, rawByteLength: stored!.rawByteLength, compression: stored!.compression,
        byteLength: stored!.byteLength, compressedChecksum: stored!.compressedChecksum,
      }, name).toEqual({
        format: fixture.format, rawByteLength: fixture.rawByteLength, compression: fixture.compression,
        byteLength: fixture.byteLength, compressedChecksum: fixture.compressedChecksum,
      });
      expect(Buffer.from(stored!.compressed).toString('base64'), name).toBe(fixture.base64);
    }
    // The caller's pixels are not transferred away from it.
    expect(composite.data.byteLength).toBe(W * H * 4);
    expect(source.data.byteLength).toBe(W * H * 4);

    // The sync prepare (still used inside the Keep worker) produces the same rows.
    const sync = prepareProjectDocumentSnapshot(input, new Set());
    expect(sync.casWrites.map((write) => [write.contentHash, Buffer.from(write.data as Uint8Array).toString('base64')]))
      .toEqual((['composite', 'source', 'mask'] as const).map((name) => [OLD_CODEC_RECORDS[name].contentHash, OLD_CODEC_RECORDS[name].base64]));
  });

  it('reads a snapshot stored by the old codec through the worker, pixel for pixel', async () => {
    const counts = await installInProcessRecoveryWorker();
    const ids = await storeOldCodecSnapshot('old-codec-doc');

    const composite = await loadProjectDocumentSnapshotResource('old-codec-doc', ids.composite);
    const source = await loadProjectDocumentSnapshotResource('old-codec-doc', ids.source);
    const mask = await loadProjectDocumentSnapshotResource('old-codec-doc', ids.mask);

    expect(counts.decode).toBe(3);
    expect(composite?.data).toEqual(compositePixels().data);
    expect(source?.data).toEqual(sourcePixels().data);
    expect(mask?.data).toEqual(maskPixels().data);
  });

  it('reads every layer and mask before the first encode goes to the worker, so one save is one moment', async () => {
    const counts = await installInProcessRecoveryWorker();
    const { document } = photoDocument();
    const readsAt: number[] = [];
    await saveProjectDocumentSnapshot({
      document, fidelity: 'editable', composite: compositePixels(),
      readLayerPixels: () => { readsAt.push(counts.encode); return sourcePixels(); },
      readMaskPixels: () => { readsAt.push(counts.encode); return maskPixels(); },
    });

    expect(readsAt).toEqual([0, 0]);
    expect(counts.encode).toBe(3);
  });

  it('still saves and reads when the worker dies', async () => {
    const dead = installDeadRecoveryWorker();
    const ids = await storeOldCodecSnapshot('old-codec-doc');
    expect(await loadProjectDocumentSnapshotResource('old-codec-doc', ids.composite))
      .toEqual({ width: W, height: H, data: compositePixels().data });

    const { document } = photoDocument();
    const saved = await saveProjectDocumentSnapshot({
      document, fidelity: 'editable', composite: compositePixels(),
      readLayerPixels: () => sourcePixels(), readMaskPixels: () => maskPixels(),
    });
    expect(dead.posted).toBeGreaterThan(0);
    const reread = await loadProjectDocumentSnapshotResource(saved, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID);
    expect(reread?.data).toEqual(compositePixels().data);
  });

  it('still refuses a stored row whose pixels do not match its content hash', async () => {
    const counts = await installInProcessRecoveryWorker();
    const tampered = fixtureBytes('source');
    tampered[5] ^= 0xff;
    const ids = await storeOldCodecSnapshot('tampered-doc', { source: tampered });

    expect(await loadProjectDocumentSnapshotResource('tampered-doc', ids.source)).toBeNull();
    expect(counts.decode).toBe(1);
    expect(await loadProjectDocumentSnapshotResource('tampered-doc', ids.composite)).not.toBeNull();
  });
});
