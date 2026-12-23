// @vitest-environment jsdom
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { renderHook } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { AdjustmentAreaRefusedError } from '@/engine/ops/adjustmentAreaTextures';
import { loadProjectsStrict, refsWithLibraryThumbnailDataUrls } from '@/lib/library/libraryDb';
import { loadProjectDocumentComposite, loadProjectDocumentSnapshot, saveProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import { snapshotToSyncArchive, syncArchiveToSnapshot } from '@/lib/library/syncArchive';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { clearProjectDocumentLinks } from '@/ui/projects/projectDocumentLinkage';
import { PROJECT_LINKED_COPY as COPY } from '@/ui/projects/projectLinkedCopy';
import { saveCurrentDocument } from '@/ui/projects/saveLinkedProjectDocument';
import { useDocumentIO, type DocumentIOPorts } from './useDocumentIO';

const editor = useEditorStore.getState(), library = useLibraryStore.getState();
const thumbnail = 'data:image/png;base64,YQ==';
const pixels = (value: number) => ({ width: 2, height: 2, data: new Uint8Array(16).fill(value) });
const layer = createRasterLayer({ id: 'product', name: 'Product', width: 2, height: 2 });

const nativeClone = structuredClone;
const nodeBytes = nativeClone(new Uint8Array(1)).constructor;
function ownArrays(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  if (value.constructor === nodeBytes) return new Uint8Array(value as Uint8Array);
  if (Array.isArray(value) || Object.prototype.toString.call(value) === '[object Object]') {
    for (const [key, entry] of Object.entries(value)) (value as Record<string, unknown>)[key] = ownArrays(entry);
  }
  return value;
}

/** The app's Save over a card that can refuse the picture, or the layers, on demand. */
function app() {
  const card = { picture: true, layers: true };
  const composite = pixels(149);
  const compositorRef = { current: {
    readCompositePixelsSrgb: () => { if (!card.picture) throw new AdjustmentAreaRefusedError(); return composite; },
    readLayerPixelsSrgb: () => card.layers ? pixels(71) : null,
    readMaskPixelsSrgb: () => null,
  } as unknown as Compositor };
  const showToast = vi.fn();
  const { result } = renderHook(() => useDocumentIO({
    activeDocumentTabIdRef: { current: 'source' }, compositorRef, documentTabsRef: { current: [] },
    documentFileHandlesRef: { current: new Map() }, pendingHandlesRef: { current: new Map() },
    latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() },
    recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
    librarySnapshotIdentityMatches: (live: Document | null, expected: Document) => live === expected, showToast,
  } as unknown as DocumentIOPorts));
  const save = () => saveCurrentDocument({
    captureLibrarySnapshot: result.current.captureLibrarySnapshot, showToast, saveProject: vi.fn(),
    snapshotComposite: async () => card.picture ? { dataUrl: thumbnail } : null,
  } as unknown as CanvasActions);
  return { card, save, showToast, composite, capture: result.current.captureLibrarySnapshot };
}
const photos = async () => refsWithLibraryThumbnailDataUrls((await loadProjectsStrict()).flatMap(project => project.documents));
const head = async () => {
  const [photo] = await photos();
  if (photo?.source.kind !== 'snapshot') throw new Error('No saved photo');
  return { photo, tileId: photo.source.tileDocumentId };
};

let document: Document;
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('File', NodeFile);
  // The fake database hands back Node's own arrays, which jsdom's global does not recognise.
  vi.stubGlobal('structuredClone', (value: unknown) => ownArrays(nativeClone(value)));
  clearProjectDocumentLinks();
  document = createDocument({ id: 'photo', name: 'Photo', width: 2, height: 2, layers: [layer] });
  useLibraryStore.setState({ projects: [], hydrated: true });
  useEditorStore.setState({ document, hubOpen: false });
});
afterEach(() => { clearProjectDocumentLinks(); useEditorStore.setState(editor, true); useLibraryStore.setState(library, true); vi.unstubAllGlobals(); });

it('saves every layer without a picture while the card refuses it, and adds the picture at the next save', async () => {
  const { card, save, showToast, composite } = app();
  card.picture = false;
  expect(await save()).toBe(true);
  const first = await head();
  expect(first.photo.thumbnail).toBeNull();
  expect(await loadProjectDocumentComposite(first.tileId)).toBeNull();
  const reopened = (await loadProjectDocumentSnapshot(first.tileId))!;
  expect(reopened).toMatchObject({ fidelity: 'editable', composite: null });
  expect(reopened.layerPixels.get(layer.id)).toEqual(pixels(71));
  expect(showToast).toHaveBeenCalledWith(COPY.savedWithoutPicture, 'info');

  card.picture = true;
  expect(await save()).toBe(true);
  const second = await head();
  expect(second.photo.thumbnail).toBe(thumbnail);
  expect(await loadProjectDocumentComposite(second.tileId)).toEqual(composite);

  expect(await save()).toBe(true);
  expect((await head()).tileId).toBe(second.tileId);
});

it('keeps the old small picture of a photo already in Projects', async () => {
  const { card, save } = app();
  await save();
  const before = await head();
  useEditorStore.setState({ document: { ...document, revision: document.revision + 1 } });
  card.picture = false;
  expect(await save()).toBe(true);
  const after = await head();
  expect(after.tileId).not.toBe(before.tileId);
  expect(after.photo.thumbnail).toBe(thumbnail);
  expect(await loadProjectDocumentComposite(after.tileId)).toBeNull();
});

it('saves nothing and gives the true reason when the layers cannot be read', async () => {
  const { card, save, showToast } = app();
  card.layers = false;
  expect(await save()).toBe(false);
  expect(await photos()).toEqual([]);
  expect(showToast.mock.calls).toEqual([[COPY.layersUnreadable, 'error']]);
});

it('fails with the card’s reason where the picture is what is saved, or what the caller goes on to read', async () => {
  const { card, capture } = app();
  card.picture = false;
  await expect(capture('flattened', { pictureOptional: true })).rejects.toThrow(AdjustmentAreaRefusedError);
  await expect(capture('editable')).rejects.toThrow(AdjustmentAreaRefusedError);
});

it('backs up and restores a photo saved without a picture, and refuses one that lacks a layer too', async () => {
  const { card, save } = app();
  card.picture = false;
  await save();
  const stored = (await loadProjectDocumentSnapshot((await head()).tileId))!;
  const restored = await syncArchiveToSnapshot(await snapshotToSyncArchive(stored));
  const again = (found: typeof restored.layerPixels) => saveProjectDocumentSnapshot({ document: restored.document, composite: restored.composite,
    readLayerPixels: ({ id }) => found.get(id) ?? null });
  const copy = (await loadProjectDocumentSnapshot(await again(restored.layerPixels)))!;
  expect(copy).toMatchObject({ fidelity: 'editable', composite: null });
  expect(copy.layerPixels.get(layer.id)).toEqual(pixels(71));
  await expect(again(new Map())).rejects.toThrow('incomplete');
});
