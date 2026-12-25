import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { acquireDocumentResourceVisit, captureDocumentTabPreview, hydrateDocumentResources, pageInactiveDocument } from './hooks/documentTabPaging';

/** What the canvas lends for pictures of photos that are open in other tabs. */
export interface OtherPhotoPorts {
  readonly readRenderer: () => Compositor | null;
  readonly isChangingTab: () => boolean;
  readonly refreshTabBytes: () => Promise<void>;
}

/** Loads one open photo for `work` and puts it back in the page store, unless it is the one on screen. */
async function visitPhoto<T>({ isChangingTab, readRenderer, refreshTabBytes }: OtherPhotoPorts, document: Document, work: (renderer: Compositor) => Promise<T>): Promise<T | null> {
  const renderer = readRenderer();
  if (!renderer) return null;
  const release = await acquireDocumentResourceVisit(renderer);
  try {
    if (isChangingTab() || useEditorStore.getState().automationDocumentIsolationActive) return null;
    try {
      await hydrateDocumentResources(renderer, document);
      return await work(renderer);
    } finally {
      try { await pageInactiveDocument(renderer, document); } finally { await refreshTabBytes(); }
    }
  } finally {
    release();
  }
}

/** Small pictures of one open photo as each of `versions` would look: no History and no change to the canvas. Null when it cannot be drawn now. */
export async function drawPhotoVersions(ports: OtherPhotoPorts, versions: readonly Document[], longEdge: number): Promise<readonly ReadbackPixels[] | null> {
  const [first] = versions;
  if (!first) return [];
  return visitPhoto(ports, first, async (renderer) => {
    const sampler = renderer.createDraftThumbnailSampler(first, longEdge);
    if (!sampler) return null;
    try {
      const pictures: ReadbackPixels[] = [];
      for (const version of versions) {
        const picture = sampler.sampleAsync ? await sampler.sampleAsync(version) : sampler.sample(version);
        if (!picture) return null;
        pictures.push(picture);
      }
      return pictures;
    } finally {
      sampler.dispose();
    }
  });
}

/** Draws the picture of each tab again after its photo changed behind the scenes. One that fails keeps its older picture. */
export async function refreshTabPictures(ports: OtherPhotoPorts, tabIds: readonly string[]): Promise<void> {
  const readTab = (tabId: string) => useDocumentTabsStore.getState().tabs.find(({ id }) => id === tabId);
  for (const tabId of tabIds) {
    const document = readTab(tabId)?.session?.document;
    if (!document || useDocumentTabsStore.getState().activeTabId === tabId) continue;
    const preview = await visitPhoto(ports, document, (renderer) => captureDocumentTabPreview(renderer, document)).catch(() => null);
    if (!preview || readTab(tabId)?.session?.document !== document) continue;
    const { publish, tabs } = useDocumentTabsStore.getState();
    publish(tabs.map((tab) => (tab.id === tabId ? { ...tab, preview, previewRevision: document.revision } : tab)));
  }
}
