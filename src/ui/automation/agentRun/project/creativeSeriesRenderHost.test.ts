import { describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer, createAdjustmentLayer } from '@/model/Layer';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectDocumentSnapshotHeader } from '@/lib/library/projectDocuments';
import { createCreativeSeriesRenderHostV1, type CreativeSeriesRenderHostDepsV1 } from './creativeSeriesRenderHost';

function fixture(width = 8, height = 4) {
  const document = createDocument({ id: 'doc', name: 'Photo', width, height, layers: [createRasterLayer({ id: 'source', name: 'Photo', width, height })], activeLayerId: 'source' });
  const header: ProjectDocumentSnapshotHeader = { fidelity: 'editable', document, resourceIds: ['pixels'], layerSourceResourceIds: new Map([['source', 'pixels']]), layerMaskResourceIds: new Map() };
  const project: LibraryProject = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 2, documents: [{ id: 'ref', title: 'Photo', width, height, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: 'tile' }, addedAt: 1, revisionAtAdd: 3 }] };
  const data = new Uint8Array(width * height * 4); for (let i = 0; i < data.length; i += 4) { data[i] = 90; data[i + 1] = 100; data[i + 2] = 110; data[i + 3] = 255; }
  const buffer = { width, height, data };
  const read = vi.fn((value: typeof document) => ({ width, height, data: new Uint8Array(data.map((v, i) => i % 4 !== 3 && value.layers.length > 1 ? v + 1 : v)) }));
  const release = vi.fn(); const dispose = vi.fn(); const revokeUrl = vi.fn(); const createUrl = vi.fn(() => 'blob:proof');
  const deps: Partial<CreativeSeriesRenderHostDepsV1> = { readProject: async () => project, readHeader: async () => header, readResource: async () => buffer, readComposite: async () => buffer,
    createCompositor: () => ({ install: () => true, read, release, lost: () => false, dispose }), createUrl, revokeUrl };
  const request = { projectId: 'project', head: { documentRefId: 'ref', headTileId: 'tile', snapshotRevision: 3, groupId: 'group', anchorRefId: 'canary' }, exposureMilliEv: 50, temperatureOffsetPermille: 0, purpose: 'candidate' as const };
  return { document, header, project, data, read, release, dispose, revokeUrl, createUrl, deps, request };
}
const signal = () => new AbortController().signal;
describe('full-size series render host', () => {
  it('renders the native document graph at full size and retains immutable hash evidence only', async () => {
    const f = fixture(); const host = createCreativeSeriesRenderHostV1(f.deps);
    const result = await host.port.render(f.request, signal());
    expect(result.status).toBe('rendered'); if (result.status !== 'rendered') return;
    expect(f.read.mock.calls.map(([doc]) => doc.layers.map(layer => layer.type))).toEqual([['raster'], ['raster', 'adjustment', 'adjustment']]);
    expect([result.width, result.height, result.pixels.length]).toEqual([8, 4, 128]);
    const evidence = host.registry.read(result.token)!; result.pixels.fill(0);
    expect(host.registry.read(result.token)).toBe(evidence); expect('pixels' in evidence).toBe(false);
    expect(f.release).toHaveBeenCalledOnce(); host.port.release(result.token); host.port.dispose(); host.port.dispose();
    expect(f.revokeUrl).toHaveBeenCalledOnce(); expect(f.dispose).toHaveBeenCalledOnce();
  });
  it('uses the saved full-size composite for inert kept adjustment references and neutral probes', async () => {
    const f = fixture(); f.document.layers.push(createAdjustmentLayer({ id: 'kept', name: 'Kept', width: 8, height: 4, effects: [] }));
    const host = createCreativeSeriesRenderHostV1(f.deps);
    for (const purpose of ['reference', 'probe'] as const) {
      const result = await host.port.render({ ...f.request, exposureMilliEv: 0, purpose }, signal());
      expect(result.status).toBe('rendered'); if (result.status === 'rendered') host.port.release(result.token);
    }
    expect(f.read).not.toHaveBeenCalled();
    expect(await host.port.render(f.request, signal())).toEqual({ status: 'refused', reason: 'unsupported-source' }); host.port.dispose();
  });
  it('detects full-frame clipping even when compositor reuses its readback buffer', async () => {
    const f = fixture(100, 100); const shared = new Uint8Array(f.data);
    f.read.mockImplementation((doc) => { if (doc.layers.length > 1) for (let i = 0; i < 80; i += 4) shared[i] = 255; return { width: 100, height: 100, data: shared }; });
    const host = createCreativeSeriesRenderHostV1(f.deps);
    expect(await host.port.render(f.request, signal())).toEqual({ status: 'refused', reason: 'clipping-increased' });
    expect(f.createUrl).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce(); host.port.dispose();
  });
  it('refuses dimension, alpha, pixel budget and source drift before creating approval artifacts', async () => {
    const f = fixture(); const host = createCreativeSeriesRenderHostV1(f.deps);
    f.data[3] = 254; expect((await host.port.render(f.request, signal())).status).toBe('refused'); f.data[3] = 255;
    f.document.width = 3_000_001; expect((await host.port.render(f.request, signal())).status).toBe('refused'); f.document.width = 8;
    f.project.documents[0]!.revisionAtAdd = 4;
    expect(await host.port.render(f.request, signal())).toEqual({ status: 'refused', reason: 'source-drift' });
    expect(f.createUrl).not.toHaveBeenCalled(); host.port.dispose();
  });
  it('rejects concurrent work and cancels before allocation after a suspended read', async () => {
    const f = fixture(); let resume!: (project: LibraryProject) => void;
    const host = createCreativeSeriesRenderHostV1({ ...f.deps, readProject: () => new Promise(resolve => { resume = resolve; }) }); const controller = new AbortController();
    const pending = host.port.render(f.request, controller.signal);
    expect((await host.port.render(f.request, signal())).status).toBe('refused'); controller.abort(); resume(f.project);
    expect((await pending).status).toBe('refused'); expect(f.read).not.toHaveBeenCalled(); host.port.dispose();
  });
  it('rechecks source after rendering and revokes the complete retained sheet on drift', async () => {
    const f = fixture(); const host = createCreativeSeriesRenderHostV1(f.deps);
    const first = await host.port.render(f.request, signal()); expect(first.status).toBe('rendered');
    f.read.mockImplementation(() => { f.project.documents[0]!.revisionAtAdd = 9; return { width: 8, height: 4, data: f.data }; });
    expect(await host.port.render(f.request, signal())).toEqual({ status: 'refused', reason: 'source-drift' });
    if (first.status === 'rendered') expect(host.registry.read(first.token)).toBeNull();
    expect(f.revokeUrl).toHaveBeenCalledOnce(); host.port.dispose();
  });
});
