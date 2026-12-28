import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { copyAdjustmentsOf, documentWithAdjustments } from '@/lib/effect/copiedAdjustments';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, type Layer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { makeSingleLayerDocument } from '@/test/factories';
import { stepsAsCopied } from '@/ui/dialogs/learn-from-pair-lazy/layStepsDown';
import { ALL_PHOTOS_COPY } from '@/ui/projects/all-photos-lazy/allPhotosCopy';
import { allPhotosEdit, photoStamp, type ThingInPhoto } from '@/ui/projects/all-photos-lazy/allPhotosEdit';
import { clearProjectDocumentLinks, projectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { editPhotos, giveEditChange, giveEditToPhotos, PhotoRefused, type GiveEditActions } from './giveEdit';
import { GIVE_EDIT_COPY as COPY } from './giveEditCopy';
import type { OffscreenPhotos } from './offscreenGiveEdit';

vi.mock('./offscreenGiveEdit', () => ({ opensOffscreen: () => true, createOffscreenPhotos: vi.fn() }));
vi.mock('@/lib/library/linkedSource', async (importOriginal) => ({ ...await importOriginal<typeof import('@/lib/library/linkedSource')>(),
  readLinkedFile: async () => ({ ok: true, file: new File([linkedBytes], 'c.jpg') }) }));

/** The finder, whose close look at an outline is the outline. */
vi.mock('@/ui/canvas/segmentation-lazy/askObjectSelector', () => ({ askObjectSelectorWorkSize: () => ({ width: 1, height: 1 }), warmAskObjectSelector: async () => true,
  refineAskObject: async ({ mask }: { mask: Float32Array }) => mask }));

// The real Library and the real save; only the canvas a photo is drawn on and the folder on disk are stood in for.
const editor = useEditorStore.getState(), library = useLibraryStore.getState(), tabs = useDocumentTabsStore.getState();
const thumbnail = 'data:image/png;base64,YQ==';
let stored: Map<string, Document>;
let linkedBytes: string;
let actions: GiveEditActions;
let offscreen: OffscreenPhotos;

const photo = (id: string, source: LibraryDocumentRef['source'] = { kind: 'snapshot', tileDocumentId: `tiles-${id}`, fidelity: 'editable' }): LibraryDocumentRef =>
  ({ id, title: `${id}.jpg`, width: 2, height: 2, layerCount: 1, addedAt: 1, thumbnail, source, revisionAtAdd: 0 });

const lit = () => {
  const document = makeSingleLayerDocument({}, { name: 'lit.jpg' });
  const [layer] = document.layers;
  return { ...document, layers: [{ ...layer!, effects: [{ id: 'light', type: 'exposure', params: { exposure: 1 }, enabled: true, opacity: 1, blendMode: 'normal' }] }] } as unknown as Document;
};
const items = () => copyAdjustmentsOf(lit())!.items;

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  stored = new Map(['a', 'b', 'c'].map((id) => [`tiles-${id}`, makeSingleLayerDocument({}, { name: `${id}.jpg` })]));
  linkedBytes = 'the picture on disk';
  let saves = 0;
  actions = {
    snapshotComposite: vi.fn(async () => ({ dataUrl: thumbnail })),
    captureLibrarySnapshot: vi.fn(async () => {
      saves += 1;
      stored.set(`given-${String(saves)}`, useEditorStore.getState().document!);
      return { tileDocumentId: `given-${String(saves)}`, fidelity: 'editable', estimatedBytes: 16 };
    }),
    switchDocumentTab: vi.fn(),
    withTransientImageDocument: vi.fn(),
    withTransientLibrarySnapshotDocument: vi.fn(),
  } as unknown as GiveEditActions;
  offscreen = {
    open: async ({ id, source }, file) => {
      const known = stored.get(source.kind === 'snapshot' ? source.tileDocumentId : `tiles-${id}`), value = await file?.text();
      if (!known) throw new Error('The stored photo is gone.');
      const document = file ? { ...known, layers: known.layers.map((layer) => ({ ...layer, sourceProvenance: { original: { fingerprint: { value } } } as never })) } : known;
      return { document, renderer: { readLayerAlphaNear: () => 1, readLayerPixelBounds: () => null } as never, release: vi.fn(), take: (edited) => ({ document: edited, thumbnail: async () => thumbnail, store: async () => {
        saves += 1;
        stored.set(`given-${String(saves)}`, edited);
        return { tileDocumentId: `given-${String(saves)}`, fidelity: 'editable', estimatedBytes: 16 } as never;
      } }) };
    },
    dispose: vi.fn(),
  };
  const project: LibraryProject = { id: 'p', name: 'Set', createdAt: 1, updatedAt: 1, documents: [photo('a'), photo('b'), photo('c')] };
  await saveProject(project);
  useLibraryStore.setState({ projects: [(await loadProjectStrict('p'))!] });
});
afterEach(() => {
  useEditorStore.setState(editor, true); useLibraryStore.setState(library, true); useDocumentTabsStore.setState(tabs, true);
  clearProjectDocumentLinks(); vi.unstubAllGlobals();
});

const heads = async () => (await loadProjectStrict('p'))!.documents.map(({ source }) => (source.kind === 'snapshot' ? source.tileDocumentId : source.kind));
const give = (photoIds: string[], signal = new AbortController().signal, onDone = vi.fn()) =>
  giveEditToPhotos({ project: { id: 'p', createdAt: 1 }, photoIds, items: items(), actions, signal, onDone }, async () => offscreen);

it('gives every photo the edit as a new version and keeps the earlier one', async () => {
  const { given, refused } = await give(['b', 'c']);
  expect(refused).toEqual([]);
  expect(given).toHaveLength(2);
  expect(await heads()).toEqual(['tiles-a', 'given-1', 'given-2']);
  expect(stored.get('given-1')!.layers[0]!.effects.map(({ type }) => type)).toEqual(['exposure']);
  expect((await loadProjectStrict('p'))!.documents[1]!.versions?.map(({ tileDocumentId }) => tileDocumentId)).toEqual(['tiles-b']);
});

it('lays a learned step over what matched the set, and under effects and corrections of one place', async () => {
  const learned = stepsAsCopied([{ type: 'color-temperature', params: { temperature: 0.2 } }]), over = (name: string, type: AdjustmentOpType) =>
    createAdjustmentLayer({ name, width: 2, height: 2, effects: [{ id: name, type, enabled: true, params: {} }] });
  const names = (...layers: Layer[]) => {
    const document = makeSingleLayerDocument({}, { name: 'b.jpg' }), laid = documentWithAdjustments({ ...document, layers: [...document.layers, ...layers] }, learned);
    return laid.ok ? laid.document.layers.slice(1).map(({ name }) => name) : [];
  };
  const [name] = names();
  expect(names(over('Matched', 'exposure'), over('Matched color', 'color-temperature'))).toEqual(['Matched', 'Matched color', name]);
  expect(names(over('Matched', 'exposure'), over('Paint', 'oil-paint'))).toEqual(['Matched', name, 'Paint']);
  expect(names({ ...over('One place', 'exposure'), hasMask: true })).toEqual([name, 'One place']);
});

it('takes the whole run back with one Undo, and Redo gives it again', async () => {
  const { given } = await give(['b', 'c']);
  const change = giveEditChange({ id: 'p', createdAt: 1 }, given, new Map(), actions);
  expect(await change.kept!.undo()).toEqual({ status: 'done', restored: 2, changedSince: 0, missing: 0 });
  expect(await heads()).toEqual(['tiles-a', 'tiles-b', 'tiles-c']);
  const again = await change.kept!.redo();
  expect(await heads()).toEqual(['tiles-a', 'given-1', 'given-2']);
  expect(await again!.kept!.undo()).toMatchObject({ restored: 2 });
  expect(await heads()).toEqual(['tiles-a', 'tiles-b', 'tiles-c']);
});

it('takes a photo linked to a file back to it, and Redo gives the edit again while the file holds the same picture', async () => {
  const row = (await loadProjectStrict('p'))!;
  await saveProject({ ...row, documents: [photo('a'), photo('b'), photo('c', { kind: 'folder', grantId: 'f'.repeat(32), path: 'c.jpg' })] });
  const { given } = await give(['b', 'c']);
  const linked = async () => (await loadProjectStrict('p'))!.documents[2]!;
  const { originalFolder, revisionAtAdd, source, storageBytes } = await linked();
  const change = giveEditChange({ id: 'p', createdAt: 1 }, given, new Map(), actions);
  expect(await change.kept!.undo()).toMatchObject({ restored: 2 });
  expect(await heads()).toEqual(['tiles-a', 'tiles-b', 'folder']);
  const again = await change.kept!.redo();
  expect(await linked()).toMatchObject({ originalFolder, revisionAtAdd, source, storageBytes });
  expect(await again!.kept!.undo()).toMatchObject({ restored: 2 });
  expect(await heads()).toEqual(['tiles-a', 'tiles-b', 'folder']);
  linkedBytes = 'another picture';
  expect(await again!.kept!.redo()).toBeNull();
  expect(await heads()).toEqual(['tiles-a', 'tiles-b', 'folder']);
});

it('leaves a photo alone in Undo that was saved again since', async () => {
  const { given } = await give(['b', 'c']);
  await give(['c']);
  // The second run is refused: the photo has the edit already.
  expect(await heads()).toEqual(['tiles-a', 'given-1', 'given-2']);
  const row = (await loadProjectStrict('p'))!;
  await saveProject({ ...row, documents: row.documents.map((ref) => (ref.id === 'c' ? { ...ref, source: { kind: 'snapshot', tileDocumentId: 'later', fidelity: 'editable' } } : ref)) });
  expect(await giveEditChange({ id: 'p', createdAt: 1 }, given, new Map(), actions).kept!.undo()).toMatchObject({ restored: 1, changedSince: 1 });
  expect(await heads()).toEqual(['tiles-a', 'tiles-b', 'later']);
});

it('names a photo that cannot be opened and goes on with the others', async () => {
  stored.delete('tiles-b');
  const { given, refused } = await give(['b', 'c', 'gone']);
  expect(given.map(({ refId }) => refId)).toEqual(['c']);
  expect(refused).toEqual([{ title: 'b.jpg', reason: COPY.notSaved }, { title: '', reason: COPY.missing }]);
});

/** Photo b in the tab on screen, opened from the project as `tile`. */
function openB(tile: string): Document {
  const document = stored.get('tiles-b')!;
  rememberProjectDocumentLink(document.id, projectDocumentLink('p', photo('b', { kind: 'snapshot', tileDocumentId: tile, fidelity: 'editable' }), document.revision, 1));
  useEditorStore.setState({ document });
  useDocumentTabsStore.setState({ activeTabId: 'tab-b', tabs: [{ id: 'tab-b', title: 'b', dirty: false }] as never });
  return document;
}

it('edits a photo that is open in its tab, and Undo steps back there too', async () => {
  const document = openB('tiles-b');
  const { given, steps } = await give(['b']);
  expect(useEditorStore.getState().document!.layers[0]!.effects).toHaveLength(1);
  expect(await giveEditChange({ id: 'p', createdAt: 1 }, given, steps, actions).kept!.undo()).toMatchObject({ restored: 1 });
  expect(useEditorStore.getState().document!.layers).toEqual(document.layers);
  expect(await heads()).toEqual(['tiles-a', 'tiles-b', 'tiles-c']);
});

it('puts another edit on each photo from its own pixels, open or not, and one Undo of its own name takes all back', async () => {
  openB('tiles-b');
  const renamed = (document: Document, name: string): Document => ({ ...document, name });
  const { given, refused, steps } = await editPhotos({ project: { id: 'p', createdAt: 1 }, photoIds: ['a', 'b', 'c'], actions, signal: new AbortController().signal, onDone: vi.fn(), atOnce: 1, edit: {
    name: 'Recolor',
    offscreen: async ({ document }, { ref: { id } }) => { if (id === 'c') throw new PhotoRefused('Not here'); return renamed(document, `red ${id}`); },
    inEditor: async (document, { ref: { id } }, commit) => { commit(renamed(document, `red ${id}`)); },
  } }, async () => offscreen);
  expect(refused).toEqual([{ title: 'c.jpg', reason: 'Not here' }]);
  const now = await heads();
  expect([stored.get(now[0]!)!.name, stored.get(now[1]!)!.name, now[2]]).toEqual(['red a', 'red b', 'tiles-c']);
  expect(useEditorStore.getState().history.undoStack.at(-1)!.label).toBe('Recolor');
  const { kept } = giveEditChange({ id: 'p', createdAt: 1 }, given, steps, actions, 'Recolor');
  expect([kept!.name, await kept!.undo()]).toMatchObject(['Recolor', { restored: 2 }]);
  expect(await heads()).toEqual(['tiles-a', 'tiles-b', 'tiles-c']);
  expect(useEditorStore.getState().document!.name).toBe('b.jpg');
});

it('leaves a photo alone that is not the one its outline was found in any more, though as large, and says so', async () => {
  const row = (await loadProjectStrict('p'))!, never = new AbortController().signal;
  await saveProject({ ...row, documents: [photo('a'), photo('b'), photo('c', { kind: 'folder', grantId: 'f'.repeat(32), path: 'c.jpg' })] });
  const found = new Map<string, ThingInPhoto>();
  for (const ref of (await loadProjectStrict('p'))!.documents) {
    const file = ref.id === 'c' ? new File([linkedBytes], 'c.jpg') : null;
    found.set(ref.id, { bits: new Uint32Array(2048).fill(-1), was: photoStamp({ ref, file }, (await offscreen.open(ref, file)).document) });
  }
  await give(['b']);
  linkedBytes = linkedBytes.replace('disk', 'tape');
  const edit = allPhotosEdit('blur', { ask: { blur: async () => lit().layers[0]!.effects[0]! } as never, color: '' }, found, never);
  const { given, refused } = await editPhotos({ project: { id: 'p', createdAt: 1 }, photoIds: ['a', 'b', 'c'], actions, signal: never, onDone: vi.fn(), edit }, async () => offscreen);
  expect(given.map(({ refId }) => refId)).toEqual(['a']);
  expect(refused).toEqual(['b.jpg', 'c.jpg'].map((title) => ({ title, reason: ALL_PHOTOS_COPY.changed })));
  expect(await heads()).toEqual(['given-2', 'given-1', 'folder']);
});

it('never saves an older photo from a tab over a newer one in the project', async () => {
  const document = openB('older');
  const { given, refused } = await give(['b']);
  expect(given).toEqual([]);
  expect(refused).toHaveLength(1);
  expect(await heads()).toEqual(['tiles-a', 'tiles-b', 'tiles-c']);
  expect(useEditorStore.getState().document!.layers).toEqual(document.layers);
});

it('keeps what is stored when it is stopped, and drops the photos still under way', async () => {
  const abort = new AbortController();
  const { given, refused } = await give(['b', 'c'], abort.signal, vi.fn(() => abort.abort()));
  expect(refused).toEqual([]);
  const now = await heads();
  expect(given.map(({ refId }) => refId)).toEqual(['b', 'c'].filter((_, index) => now[index + 1]!.startsWith('given-')));
  expect(given).toHaveLength(1);
  expect(offscreen.dispose).toHaveBeenCalledOnce();
});
