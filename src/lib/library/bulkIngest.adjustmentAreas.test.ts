import { zipSync, unzipSync, strFromU8, strToU8 } from 'fflate';
import { expect, it, vi } from 'vitest';
vi.mock('./syncArchive', () => ({ decodePngToPixels: async (b: Uint8Array) => { if (b.length < 40) throw new Error('The source image could not be decoded.'); return { width: 4, height: 4, data: new Uint8Array(64).fill(200) }; }, decodeInterchangePngToPixels: vi.fn() }));
const save = vi.fn(async (..._a: unknown[]) => ({ tileDocumentId: 't', estimatedBytes: 1, updatedAt: 1 }));
vi.mock('./projectDocuments', () => ({ saveProjectDocumentSnapshotAtIdV1: (...a: unknown[]) => save(...a), discardFreshProjectDocumentSnapshotV1: vi.fn(), loadProjectDocumentSnapshot: vi.fn() }));
import { createGimpshopArchive } from '@/lib/project/gimpshop';
import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { rasterizeRectangle } from '@/model/Selection';
import { ingestFilesToProject } from './bulkIngest';
it.each(['ok', 'damaged'])('a project whose selection picture is %s still imports', async (kind) => {
  const px = { width: 4, height: 4, data: new Uint8Array(64).fill(200) };
  const layer = { ...createRasterLayer({ id: 'p', name: 'P', width: 4, height: 4 }), effects: [createNewAdjustmentNode('exposure')] };
  const document = { ...createDocument({ id: 'd', name: 'D', width: 4, height: 4, layers: [layer], activeLayerId: 'p' }), selection: rasterizeRectangle({ x: 1, y: 1, w: 2, h: 2 }, { width: 4, height: 4, antialias: false }) };
  const files = unzipSync(await createGimpshopArchive({ document, viewport: { zoom: 1, panX: 0, panY: 0 }, readLayerPixels: () => px, readMaskPixels: () => null, compositePixels: px, encodePixels: async () => new Uint8Array(100) } as never));
  const m = JSON.parse(strFromU8(files['manifest.json']!)); m.version = 2; m.compositeAsset ??= undefined; files['manifest.json'] = strToU8(JSON.stringify(m));
  if (kind === 'damaged') files[m.document.selection.asset] = new Uint8Array(8);
  const summary = await ingestFilesToProject([{ file: new File([zipSync(files) as never], 'a.gimpshop') }], 'p1', { addDocumentToProject: async () => undefined } as never);
  expect(summary.added).toBe(1);
  // An older file's selection is where its adjustment applied. When it cannot be read, the adjustment is off, not everywhere.
  const [{ document: stored }] = save.mock.calls.at(-1)!.filter((value): value is { document: typeof document } => typeof value === 'object') as [{ document: typeof document }];
  expect(stored.layers[0]!.effects[0]).toMatchObject(kind === 'ok' ? { enabled: true, area: expect.anything() } : { enabled: false, disabledReason: 'missing-area' });
});
