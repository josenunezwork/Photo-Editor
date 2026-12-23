import { beforeEach, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { closedDocumentRelease, hydrateDocumentResources, pageInactiveDocument, pageTransitionDocument } from './documentTabPaging';

const MB = 1024 * 1024;
function fakeRenderer() {
  const resident = new Set<string>(), owned = new Map<string, readonly string[]>();
  const texture = { width: 2048, height: 2048, internalFormat: 0x881a };
  const resources = {
    residentLayerResourceIds: (id?: string) => [...resident].filter(r => ![...owned].some(([d, ids]) => d !== id && ids.includes(r))),
    documentResourceIds: (id: string) => owned.get(id), rememberDocumentResourceIds: (id: string, ids: readonly string[]) => { owned.set(id, ids); },
    isLayerResourcePaged: () => false, getTexture: (id: string) => resident.has(id) ? texture : null, getMask: () => null,
    pageLayerResource: vi.fn(async (id: string) => { if (id.startsWith('copy')) throw new DOMException('io', 'NotReadableError'); resident.delete(id); return true; }),
    hydrateLayerResource: vi.fn(async () => undefined),
  };
  return { resident, renderer: { resources, invalidateLayerCache: vi.fn(), getSourceRevision: () => 0 } as unknown as Compositor };
}
beforeEach(() => useEditorStore.getState().setDocument(null));
it('refuses with the storage message when whole Undo copies over 128 MB cannot be written', async () => {
  const { renderer, resident } = fakeRenderer(); const doc = createBlankDocument(2048, 2048);
  useEditorStore.getState().setDocument(doc); resident.add(doc.layers[0]!.id);
  for (let i = 0; i < 20; i++) resident.add(`copy-${i}`); // 20 x 32 MB = 640 MB
  await expect(pageTransitionDocument(renderer, doc, createHistoryState(), () => true)).rejects.toThrow(/local storage/);
});
it('counts what an earlier photo already left in memory', async () => {
  const { renderer } = fakeRenderer();
  const step = () => ({ label: 'Paint', do: vi.fn(), undo: vi.fn(), spill: { canSpill: () => true, residentMemoryBytes: () => 100 * MB, needsHydration: () => false, beginSpill: async () => false, hydrate: async () => true } });
  const leave = (n: string) => { const doc = createBlankDocument(8, 8, n); useEditorStore.getState().setDocument(doc); return pageTransitionDocument(renderer, doc, { ...createHistoryState(), undoStack: [step()] }, () => true); };
  await leave('one').catch(() => undefined);
  await expect(leave('two')).rejects.toThrow(/local storage/);
});

/** Leaves a new photo whose one tile step cannot be written while `disk.broken`; the step reports its memory as the real one does. */
function photoLeaver(renderer: Compositor) {
  return async (name: string, megabytes: number, disk: { broken: boolean }) => {
    let resident = megabytes * MB;
    const step = { label: 'Paint', do: vi.fn(), undo: vi.fn(), spill: {
      canSpill: () => true, residentMemoryBytes: () => resident, needsHydration: () => false, hydrate: async () => true,
      beginSpill: async () => { if (!disk.broken) resident = 0; return !disk.broken; },
    } };
    const doc = createBlankDocument(8, 8, name);
    useEditorStore.getState().setDocument(doc);
    await pageTransitionDocument(renderer, doc, { ...createHistoryState(), undoStack: [step] }, () => true);
    return { doc };
  };
}

it('adds whole copies and tile steps together, and takes exactly the limit', async () => {
  const { renderer, resident } = fakeRenderer(); const leave = photoLeaver(renderer);
  resident.add('copy-1'); resident.add('copy-2'); // 64 MB
  await leave('fits', 64, { broken: true });
  await expect(leave('one more', 1, { broken: true })).rejects.toThrow(/local storage/);
});

it('gives the memory back when the photo closes', async () => {
  const { renderer } = fakeRenderer(); const leave = photoLeaver(renderer);
  const first = await leave('first', 100, { broken: true });
  await expect(leave('second', 100, { broken: true })).rejects.toThrow(/local storage/);
  closedDocumentRelease(() => renderer, first.doc)();
  await leave('second', 100, { broken: true });
});

it('writes what other photos hold when it can be written again, before refusing', async () => {
  const { renderer, resident } = fakeRenderer(); const leave = photoLeaver(renderer);
  const disk = { broken: true };
  for (let i = 0; i < 3; i++) resident.add(`copy-${i}`); // 96 MB
  await leave('first', 32, disk);
  disk.broken = false;
  vi.mocked(renderer.resources.pageLayerResource).mockImplementation(async id => { resident.delete(id); return true; });
  await leave('second', 128, { broken: true });
  expect([...resident].filter(id => id.startsWith('copy'))).toEqual([]);
});

it('refuses the next visit when a background photo that cannot be put back passes the limit, until one closes', async () => {
  const { renderer, resident } = fakeRenderer(); const leave = photoLeaver(renderer);
  const first = await leave('first', 100, { broken: true });
  const visited = createBlankDocument(8, 8, 'visited');
  renderer.resources.rememberDocumentResourceIds(visited.id, [visited.layers[0]!.id, 'copy-visited']);
  resident.add('copy-visited'); // 32 MB
  await expect(pageInactiveDocument(renderer, visited)).rejects.toThrow(/local storage/);
  const next = createBlankDocument(8, 8, 'next');
  await expect(hydrateDocumentResources(renderer, next)).rejects.toThrow(/local storage/);
  closedDocumentRelease(() => renderer, first.doc)();
  await hydrateDocumentResources(renderer, next);
});
