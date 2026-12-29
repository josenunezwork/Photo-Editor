import { createStore } from 'zustand/vanilla';

import { aiMadeIn } from '@/lib/layer/aiMade';
import { getLayerAndDescendantIds, type Document } from '@/model/Document';
import type { AiMade } from '@/model/Layer';

const STORAGE_KEY = 'gimpshop:export-ai-mark:v1';

/** Shared switch copy across Export, Export Photos, and Layered Export. */
export const AI_MARK_COPY: Readonly<Record<AiMade, string>> = Object.freeze({
  part: 'Says in the file that a part was made with AI',
  all: 'Says in the file that the picture was made with AI',
});

function storedChoice(): boolean {
  // A worker has no such storage, and a script in Node gets a warning for only asking.
  if (typeof window === 'undefined') return true;
  try {
    return globalThis.localStorage.getItem(STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

/**
 * Whether files say that a part was made with AI: one choice on this device, for every way a file is written. Without
 * React: a worker reaches this file through the project photos. Marked pure, so a worker that never asks does not carry it.
 */
export const aiMarkChoice = /* @__PURE__ */ createStore<{ readonly on: boolean }>(() => ({ on: storedChoice() }));

export function chooseAiMark(on: boolean): void {
  aiMarkChoice.setState({ on });
  // A browser that refuses storage still keeps the choice until the page closes.
  try { globalThis.localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off'); } catch { /* private window */ }
}

/** How much of the picture this export writes was painted by an image model, whatever the choice is. */
export function aiMadeInExport(document: Document, scope: 'active-layer' | 'document' | 'selection' = 'document'): AiMade | undefined {
  const { activeLayerId, layers } = document;
  if (scope !== 'active-layer' || !activeLayerId) return aiMadeIn(document);
  // The chosen layer is written alone, and shown also when it is hidden.
  const written = getLayerAndDescendantIds(document, activeLayerId);
  return aiMadeIn({ ...document, layers: layers.filter(({ id }) => written.has(id))
    .map((layer) => (layer.id === activeLayerId ? { ...layer, parentId: null, visible: true } : layer)) });
}

/** How much of the chosen layers (and their descendants) an image model painted, whatever the switch is. */
export function aiMadeInLayers(document: Document, layerIds: ReadonlySet<string>): AiMade | undefined {
  const included = new Set<string>();
  for (const id of layerIds) {
    for (const descendant of getLayerAndDescendantIds(document, id)) included.add(descendant);
  }
  if (included.size === 0) return undefined;
  return aiMadeIn({
    ...document,
    layers: document.layers
      .filter(({ id }) => included.has(id))
      .map((layer) => (layer.parentId && !included.has(layer.parentId) ? { ...layer, parentId: null } : layer)),
  });
}

/** What the file says: {@link aiMadeInExport}, and nothing when the person switched it off. */
export function exportAiMark(document: Document, scope?: 'active-layer' | 'document' | 'selection'): AiMade | undefined {
  return aiMarkChoice.getState().on ? aiMadeInExport(document, scope) : undefined;
}

/** A finished PNG of `document` with the entry put in, for a picture that did not go through the export encoder. */
export async function pngWithAiMark(png: Blob, document: Document): Promise<Blob> {
  const aiMade = exportAiMark(document);
  if (!aiMade) return png;
  const { embedPngExportMetadata, fileMetadata } = await import('@/lib/export/metadata');
  return new Blob([embedPngExportMetadata(new Uint8Array(await png.arrayBuffer()), fileMetadata(undefined, aiMade)) as BlobPart], { type: png.type });
}
