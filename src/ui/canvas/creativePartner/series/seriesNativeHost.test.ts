import { describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectDocumentSnapshotHeader } from '@/lib/library/projectDocuments';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { createSeriesNativeHostV1, type SeriesNativeHostDepsV1, type SeriesNativeRequestV1 } from './seriesNativeHost';

function fixture(width = 64, height = 32) {
  const source = createDocument({ id: 'source-doc', name: 'Photo', width, height,
    layers: [createRasterLayer({ id: 'base', name: 'Photo', width, height })], activeLayerId: 'base' });
  const data = new Uint8Array(width * height * 4);
  for (let index = 0; index < data.length; index += 4) { data[index] = 90; data[index + 1] = 100; data[index + 2] = 110; data[index + 3] = 255; }
  const header: ProjectDocumentSnapshotHeader = { fidelity: 'editable', document: source, resourceIds: ['base-pixels'], layerSourceResourceIds: new Map([['base', 'base-pixels']]), layerMaskResourceIds: new Map() };
  const project: LibraryProject = { id: 'project-1', name: 'Photos', createdAt: 1, updatedAt: 2,
    documents: [{ id: 'target-1', title: 'Photo', width, height, layerCount: 1, thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: 'library/source' }, addedAt: 1, revisionAtAdd: 3 }] };
  const composite = vi.fn((document: typeof source) => {
    const edited = document.layers.some(layer => layer.effects.some(effect => effect.id.startsWith('cp-series-effect')));
    return { width, height, data: new Uint8Array(data.map((value, index) => edited && index % 4 !== 3 ? value + 1 : value)) };
  });
  const dispose = vi.fn(); const revokeUrl = vi.fn(); let count = 0;
  const deps: SeriesNativeHostDepsV1 = {
    cloudBackupAllowsLocalMutation: () => true,
    readProject: async () => project, readIncarnation: async () => 'generation', readHeader: async () => header,
    readResource: async () => ({ width, height, data }), createUrl: () => `blob:preview-${++count}`, revokeUrl,
    createRenderer: () => ({ install: () => true, installMask: () => true, raw: () => ({ version: 1, role: 'resource-color', width, height, origin: 'webgl-lower-left', storage: 'rgba8', data: new Uint8Array(data) }),
      composite, prove: async (_source, compiled, draft) => ({ nativeDigest: await sha256Bytes(composite(compiled.document).data), proofDigest: await sha256Text(draft.graphDigest), kinds: ['whole-photo-exact'] }),
      deep: () => false, lost: () => false, dispose }),
  };
  const request: Extract<SeriesNativeRequestV1, { mode: 'initial' }> = { mode: 'initial', projectId: project.id, projectIncarnation: 'generation',
    head: { documentRefId: 'target-1', headTileDocumentId: 'library/source', headRevisionAtAdd: 3, versionCount: 0 },
    assignmentId: 'assignment-1', draftId: 'draft-1', intentRevision: 1, values: [{ kind: 'exposure', exposureMilliEv: 250 }], anchor: null };
  return { source, data, header, project, composite, dispose, revokeUrl, deps, request };
}
const signal = () => new AbortController().signal;

describe('detached CP series native host', () => {
  it('inspects the exact saved example without allocating a candidate or save ticket', async () => {
    const f = fixture(); const host = createSeriesNativeHostV1(f.deps);
    const inspected = await host.preparation.inspectSource(f.request, signal());
    expect(inspected).toEqual({ code: 'inspected', sourceDigest: await sha256Bytes(f.data), measurements: expect.objectContaining({ valid: 2048 }) });
    expect(f.composite).toHaveBeenCalledTimes(1);
    expect(f.revokeUrl).not.toHaveBeenCalled();
    host.dispose(); expect(f.dispose).toHaveBeenCalledTimes(1);
  });

  it('owns one full source preview and measures reliable neutral samples from actual pixels', async () => {
    const f = fixture(); const encode = vi.fn(f.deps.createUrl); f.deps.createUrl = encode;
    const host = createSeriesNativeHostV1(f.deps);
    const result = await host.preparation.inspectSource(f.request, signal(), true);
    if (result.code !== 'inspected' || !result.preview) throw new Error('Expected full source inspection.');
    expect(result.preview).toMatchObject({ width: 64, height: 32 });
    const png = encode.mock.calls[0]![0]; const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([64, 32]);
    expect(host.preparation.assessNeutral(result.preview.token, { x: 0, y: 0, width: 16, height: 16 })?.reliableSamples).toBe(256);
    expect(host.preparation.assessNeutral(result.preview.token, { x: 0, y: 0, width: 15, height: 15 })).toBeNull();
    expect(host.preparation.assessNeutral({ ...result.preview.token }, { x: 0, y: 0, width: 32, height: 32 })).toBeNull();
    expect(await host.preparation.prepare(f.request, signal())).toEqual({ code: 'refused', reason: 'busy' });
    host.preparation.releaseSource(result.preview.token);
    expect(host.preparation.assessNeutral(result.preview.token, { x: 0, y: 0, width: 32, height: 32 })).toBeNull();
    expect(f.revokeUrl).toHaveBeenCalledTimes(1);
    expect((await host.preparation.prepare(f.request, signal())).code).toBe('prepared'); host.dispose();
  });

  it('prepares full native graph evidence without changing source or exposing a save from Prepare', async () => {
    const f = fixture(); const before = structuredClone(f.source); const host = createSeriesNativeHostV1(f.deps);
    const result = await host.preparation.prepare(f.request, signal());
    expect(result.code).toBe('prepared');
    if (result.code !== 'prepared') throw new Error('Expected prepared fixture.');
    expect(f.source).toEqual(before);
    expect(result.draft.graph.operations[0]).toMatchObject({ kind: 'exposure', exposureMilliEv: 250 });
    expect(result.measurements?.valid).toBe(2048);
    expect(result.unchanged).toBe(false);
    expect(host.evidence.read({ ...result.token })).toBeNull();
    expect(host.evidence.read(result.token)).toMatchObject({ outputDigest: result.evidence.outputDigest });
    expect(host.preparation).not.toHaveProperty('withSnapshot');
    expect(await host.publication.withSnapshot(result.token, signal(), async () => 'saved')).toBeNull();
    host.dispose(); host.dispose();
    expect(f.dispose).toHaveBeenCalledTimes(1); expect(f.revokeUrl).toHaveBeenCalledTimes(1);
  });

  it('preserves target color mood and fences stale neutral patch consent before any correction', async () => {
    const f = fixture(); const host = createSeriesNativeHostV1(f.deps);
    const preserved = await host.preparation.prepare({ ...f.request, values: [{ kind: 'temperature', temperaturePermille: 100, tintPermille: 0 }], colorIntent: { kind: 'preserve-mood' } }, signal());
    expect(preserved.code).toBe('prepared');
    if (preserved.code === 'prepared') { expect(preserved.draft.graph.operations).toEqual([]); expect(preserved.unchanged).toBe(true); }
    const input = { ...f.request, colorIntent: { kind: 'neutral-patch' as const, sourceHead: { ...f.request.head, headRevisionAtAdd: 2 },
      sourceDigest: await sha256Bytes(f.data), rect: { x: 0, y: 0, width: 32, height: 32 } } };
    expect(await host.preparation.prepare(input, signal())).toEqual({ code: 'refused', reason: 'stale-source' });
    host.dispose();
  });

  it('bounds unsuccessful neutral search to 21 native candidates and adds group exposure to a color-only template', async () => {
    const f = fixture(); const host = createSeriesNativeHostV1(f.deps);
    const original = await host.preparation.prepare(f.request, signal());
    if (original.code !== 'prepared' || !original.measurements) throw new Error('Expected measured fixture.');
    const adapted = await host.preparation.prepare({ ...f.request, values: [{ kind: 'temperature', temperaturePermille: 100, tintPermille: 0 }],
      anchor: { ...original.measurements, medianLuminance: original.measurements.medianLuminance * Math.pow(2, 0.25) } }, signal());
    expect(adapted.code).toBe('prepared');
    if (adapted.code === 'prepared') expect(adapted.draft.graph.operations).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'exposure', exposureMilliEv: 250 })]));
    f.composite.mockClear();
    const failed = await host.preparation.prepare({ ...f.request, colorIntent: { kind: 'neutral-patch', sourceHead: { ...f.request.head },
      sourceDigest: await sha256Bytes(f.data), rect: { x: 0, y: 0, width: 32, height: 32 } } }, signal());
    expect(failed).toEqual({ code: 'refused', reason: 'needs-clarification' });
    expect(f.composite.mock.calls.length).toBeLessThanOrEqual(22); host.dispose();
  });

  it('rebuilds exact evidence before exposing one snapshot to the final Keep owner', async () => {
    const f = fixture(); const host = createSeriesNativeHostV1(f.deps);
    const result = await host.preparation.prepare(f.request, signal());
    if (result.code !== 'prepared') throw new Error('Expected prepared fixture.');
    const rebuilt = await host.publication.rebuild({ mode: 'exact-rebuild', projectId: f.request.projectId, projectIncarnation: 'generation', head: f.request.head,
      draft: result.draft, evidence: result.evidence }, signal());
    expect(rebuilt.code).toBe('prepared');
    if (rebuilt.code !== 'prepared') throw new Error('Expected rebuilt fixture.');
    expect(rebuilt.evidence).toEqual(result.evidence);
    expect(await host.preparation.prepare({ ...f.request, draftId: 'another' }, signal())).toEqual({ code: 'refused', reason: 'busy' });
    const save = vi.fn(async (snapshot: Parameters<Parameters<typeof host.publication.withSnapshot>[2]>[0]) => {
      expect(snapshot.fidelity).toBe('editable');
      expect(snapshot.readLayerPixels(snapshot.document.layers[0]!)?.data).toEqual(f.data);
      expect(snapshot.document.layers[0]!.effects).toHaveLength(1);
      return 'snapshot-result';
    });
    expect(await host.publication.withSnapshot(rebuilt.token, signal(), save)).toBe('snapshot-result');
    expect(await host.publication.withSnapshot(rebuilt.token, signal(), save)).toBeNull();
    expect(save).toHaveBeenCalledTimes(1); host.dispose();
  });

  it('pins one full-size snapshot during an awaited final save and consumes it before any await', async () => {
    const f = fixture(); const host = createSeriesNativeHostV1(f.deps);
    const prepared = await host.preparation.prepare(f.request, signal());
    if (prepared.code !== 'prepared') throw new Error('Expected fixture.');
    const rebuilt = await host.publication.rebuild({ mode: 'exact-rebuild', projectId: f.request.projectId, projectIncarnation: 'generation', head: f.request.head,
      draft: prepared.draft, evidence: prepared.evidence }, signal());
    if (rebuilt.code !== 'prepared') throw new Error('Expected rebuilt fixture.');
    let finish: (() => void) | null = null;
    const first = host.publication.withSnapshot(rebuilt.token, signal(), () => new Promise<void>(resolve => { finish = resolve; }));
    expect(await host.publication.withSnapshot(rebuilt.token, signal(), async () => 'duplicate')).toBeNull();
    await vi.waitFor(() => expect(finish).not.toBeNull());
    expect(await host.preparation.prepare(f.request, signal())).toEqual({ code: 'refused', reason: 'busy' });
    finish!(); await first; host.dispose();
  });

  it('refuses source drift, changed rebuild proof, transparency and unsupported scope', async () => {
    const f = fixture(); const host = createSeriesNativeHostV1(f.deps);
    const result = await host.preparation.prepare(f.request, signal());
    if (result.code !== 'prepared') throw new Error('Expected prepared fixture.');
    expect(await host.publication.rebuild({ mode: 'exact-rebuild', projectId: f.request.projectId, projectIncarnation: 'generation', head: f.request.head,
      draft: result.draft, evidence: { ...result.evidence, outputDigest: 'f'.repeat(64) } }, signal())).toEqual({ code: 'refused', reason: 'proof-unavailable' });
    f.data[3] = 254;
    expect((await host.preparation.prepare(f.request, signal())).code).toBe('refused');
    f.data[3] = 255; f.project.documents[0]!.revisionAtAdd = 4;
    expect(await host.preparation.prepare(f.request, signal())).toEqual({ code: 'refused', reason: 'stale-source' });
    f.project.documents[0]!.revisionAtAdd = 3;
    expect((await host.preparation.prepare({ ...f.request, values: [{ kind: 'temperature', temperaturePermille: 0, tintPermille: 1 }] }, signal())).code).toBe('refused');
    host.dispose();
  });

  it('preserves existing native effects and bounds deterministic per-photo adaptation', async () => {
    const f = fixture(); f.source.layers[0]!.effects.push({ id: 'existing', type: 'exposure', enabled: true, params: { exposure: -1 } });
    const host = createSeriesNativeHostV1(f.deps);
    const result = await host.preparation.prepare(f.request, signal());
    expect(result.code).toBe('prepared');
    expect(f.composite.mock.calls.some(([document]) => document.layers[0]!.effects.length === 2
      && document.layers[0]!.effects[0]!.id === 'existing')).toBe(true);
    expect(f.source.layers[0]!.effects).toHaveLength(1);
    if (result.code !== 'prepared' || !result.measurements) throw new Error('Expected measured fixture.');
    const farAnchor = { ...result.measurements, medianLuminance: result.measurements.medianLuminance * 4 };
    expect(await host.preparation.prepare({ ...f.request, anchor: farAnchor }, signal())).toEqual({ code: 'refused', reason: 'needs-clarification' });
    host.dispose();
  });

  // R41 — Stop mid-render used to be reported as "The exact draft has not finished
  // checking", which reads as a failed check of the person's own photo. Every guard
  // below fires for several reasons; an aborted signal is the one it must name.
  it('names a Stop mid-render as cancelled rather than a missing proof or a stale source', async () => {
    const f = fixture(); const controller = new AbortController(); const createRenderer = f.deps.createRenderer;
    const host = createSeriesNativeHostV1({ ...f.deps, createRenderer: () => {
      const base = createRenderer();
      // The Stop lands after the candidate is composited and while its native proof runs.
      return { ...base, prove: (source, compiled, draft, isCurrent) => { controller.abort(); return base.prove(source, compiled, draft, isCurrent); } };
    } });
    expect(await host.preparation.prepare(f.request, controller.signal)).toEqual({ code: 'refused', reason: 'cancelled' });
    // A later attempt on the same stopped signal is cancelled too, never "busy".
    expect(await host.preparation.prepare(f.request, controller.signal)).toEqual({ code: 'refused', reason: 'cancelled' });
    expect(await host.preparation.inspectSource(f.request, controller.signal, true)).toEqual({ code: 'refused', reason: 'cancelled' });
    expect(f.revokeUrl).not.toHaveBeenCalled(); host.dispose();
  });

  it('names a Stop during a pending source read as cancelled', async () => {
    const f = fixture(); const controller = new AbortController(); let resume: ((pixels: { width: number; height: number; data: Uint8Array }) => void) | null = null;
    const host = createSeriesNativeHostV1({ ...f.deps, readResource: () => new Promise(resolve => { resume = resolve; }) });
    const pending = host.preparation.prepare(f.request, controller.signal);
    await vi.waitFor(() => expect(resume).not.toBeNull());
    controller.abort(); resume!({ width: 64, height: 32, data: f.data });
    expect(await pending).toEqual({ code: 'refused', reason: 'cancelled' });
    expect(f.revokeUrl).not.toHaveBeenCalled(); host.dispose();
  });

  it('rejects late work after navigation disposal without publishing a preview', async () => {
    const f = fixture(); let resume: ((header: ProjectDocumentSnapshotHeader) => void) | null = null;
    const host = createSeriesNativeHostV1({ ...f.deps, readHeader: () => new Promise(resolve => { resume = resolve; }) });
    const pending = host.preparation.prepare(f.request, signal());
    await vi.waitFor(() => expect(resume).not.toBeNull());
    host.dispose(); resume!(f.header);
    expect((await pending).code).toBe('refused'); expect(f.revokeUrl).not.toHaveBeenCalled();
  });
});
