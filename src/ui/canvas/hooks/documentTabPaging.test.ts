import { describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { createEmptyDocumentTab, estimateDocumentSessionBytes } from '@/lib/document/documentTabs';
import { acquireDocumentResourceVisit, hydrateDocumentResources, pageInactiveDocument, residentTabBytes } from './documentTabPaging';

function renderer() {
  const resident = new Set<string>();
  const cold = new Set<string>();
  const resources = {
    hydrateLayerResource: vi.fn(async (id: string) => { cold.delete(id); resident.add(id); }),
    pageLayerResource: vi.fn(async (id: string, allowed: () => boolean) => {
      if (!allowed()) return false;
      resident.delete(id); cold.add(id); return true;
    }),
    isLayerResourcePaged: (id: string) => cold.has(id),
  };
  return { resident, cold, renderer: { resources, invalidateLayerCache: vi.fn() } as unknown as Compositor };
}

describe('shared full-size photo visits', () => {
  it('serializes preview and recovery visits, releasing one photo before loading the next', async () => {
    const fake = renderer();
    const visible = createBlankDocument(6000, 4000);
    useEditorStore.getState().setDocument(visible);
    fake.resident.add(visible.layers[0]!.id);
    const documents = Array.from({ length: 12 }, () => createBlankDocument(6000, 4000));
    await Promise.all(documents.map(async document => {
      const release = await acquireDocumentResourceVisit(fake.renderer);
      try {
        await hydrateDocumentResources(fake.renderer, document);
        expect(fake.resident.size).toBe(2);
        await Promise.resolve();
        await pageInactiveDocument(fake.renderer, document);
        expect(fake.resident.size).toBe(1);
      } finally { release(); }
    }));
    expect(fake.cold.size).toBe(12);
    expect(fake.resident.has(visible.layers[0]!.id)).toBe(true);
  });

  it('keeps the visible source and existing History memory charged; cold sources release only their actual charge', async () => {
    const fake = renderer();
    const document = createBlankDocument(6000, 4000);
    useEditorStore.getState().setDocument(document);
    const session = useEditorStore.getState().captureDocumentSession();
    const history = { ...session.history, estimatedMemoryBytes: 1000 };
    const tab = { ...createEmptyDocumentTab('photo'), session: { ...session, history } };
    await pageInactiveDocument(fake.renderer, document);
    expect(fake.renderer.resources.pageLayerResource).not.toHaveBeenCalled();
    expect(residentTabBytes(fake.renderer, tab)).toBe(estimateDocumentSessionBytes(tab.session));
    useEditorStore.getState().setDocument(null);
    await pageInactiveDocument(fake.renderer, document);
    expect(residentTabBytes(fake.renderer, tab)).toBe(1000);
    expect(tab.session.history).toBe(history);
    await hydrateDocumentResources(fake.renderer, document);
    expect(residentTabBytes(fake.renderer, tab)).toBe(192001000);
  });
});

it('does not load a third source when a previous scratch write fails', async () => {
  const fake = renderer();
  const visible = createBlankDocument(6000, 4000);
  const failed = createBlankDocument(6000, 4000);
  const next = createBlankDocument(6000, 4000);
  useEditorStore.getState().setDocument(visible);
  fake.resident.add(visible.layers[0]!.id); fake.resident.add(failed.layers[0]!.id);
  vi.mocked(fake.renderer.resources.pageLayerResource).mockRejectedValue(new Error('quota'));
  await expect(pageInactiveDocument(fake.renderer, failed)).rejects.toThrow('quota');
  await expect(hydrateDocumentResources(fake.renderer, next)).rejects.toThrow('quota');
  expect(fake.renderer.resources.hydrateLayerResource).not.toHaveBeenCalled();
  expect(fake.resident.size).toBe(2);
});

it('retries every failed initial page before loading another photo', async () => {
  const fake = renderer();
  const first = createBlankDocument(6000, 4000);
  const second = createBlankDocument(6000, 4000);
  const next = createBlankDocument(6000, 4000);
  useEditorStore.getState().setDocument(createBlankDocument(6000, 4000));
  const page = vi.mocked(fake.renderer.resources.pageLayerResource);
  page.mockRejectedValue(new Error('quota'));
  await expect(pageInactiveDocument(fake.renderer, first)).rejects.toThrow('quota');
  await expect(pageInactiveDocument(fake.renderer, second)).rejects.toThrow('quota');
  page.mockImplementation(async id => {
    if (id === first.layers[0]!.id) throw new Error('still full');
    return true;
  });
  await expect(hydrateDocumentResources(fake.renderer, next)).rejects.toThrow('still full');
  expect(fake.renderer.resources.hydrateLayerResource).not.toHaveBeenCalled();
});

it('unwinds a partially hydrated photo and blocks the next visit if that cleanup fails', async () => {
  const fake = renderer();
  const visible = createBlankDocument(6000, 4000);
  useEditorStore.getState().setDocument(visible);
  const document = createBlankDocument(6000, 4000);
  const second = createRasterLayer({ name: 'Second layer', width: 6000, height: 4000 });
  document.layers.push(second);
  fake.resident.add(visible.layers[0]!.id);
  fake.cold.add(document.layers[0]!.id); fake.cold.add(second.id);
  vi.mocked(fake.renderer.resources.hydrateLayerResource).mockImplementation(async id => {
    if (id === second.id) throw new Error('read failed');
    fake.cold.delete(id); fake.resident.add(id);
  });
  vi.mocked(fake.renderer.resources.pageLayerResource).mockRejectedValue(new Error('quota'));
  await expect(hydrateDocumentResources(fake.renderer, document)).rejects.toThrow('read failed');
  expect(fake.resident.size).toBe(2);
  const next = createBlankDocument(6000, 4000);
  await expect(hydrateDocumentResources(fake.renderer, next)).rejects.toThrow('quota');
  expect(fake.renderer.resources.hydrateLayerResource).not.toHaveBeenCalledWith(next.layers[0]!.id);
});
