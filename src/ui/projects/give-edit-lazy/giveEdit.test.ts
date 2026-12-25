import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { copyAdjustmentsOf } from '@/lib/effect/copiedAdjustments';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { makeSingleLayerDocument } from '@/test/factories';
import { clearProjectDocumentLinks } from '@/ui/projects/projectDocumentLinkage';
import { giveEditChange, giveEditToPhotos, type GiveEditActions } from './giveEdit';
import { GIVE_EDIT_COPY as COPY } from './giveEditCopy';

// The real Library and the real save; only the editor's way of opening a stored photo is stood in for.
const editor = useEditorStore.getState(), library = useLibraryStore.getState(), tabs = useDocumentTabsStore.getState();
const thumbnail = 'data:image/png;base64,YQ==';
let stored: Map<string, Document>;
let actions: GiveEditActions;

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
    withTransientLibrarySnapshotDocument: vi.fn(async ({ tileDocumentId }: { tileDocumentId: string }, run: (lease: unknown) => Promise<unknown>) => {
      const document = stored.get(tileDocumentId);
      if (!document) throw new Error('The stored photo is gone.');
      useEditorStore.setState({ document });
      try { return await run({ mutationAuthority: {} }); } finally { useEditorStore.setState({ document: null }); }
    }),
  } as unknown as GiveEditActions;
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
  giveEditToPhotos({ project: { id: 'p', createdAt: 1 }, photoIds, items: items(), actions, signal, onDone });

it('gives every photo the edit as a new version and keeps the earlier one', async () => {
  const { given, refused } = await give(['b', 'c']);
  expect(refused).toEqual([]);
  expect(given).toHaveLength(2);
  expect(await heads()).toEqual(['tiles-a', 'given-1', 'given-2']);
  expect(stored.get('given-1')!.layers[0]!.effects.map(({ type }) => type)).toEqual(['exposure']);
  expect((await loadProjectStrict('p'))!.documents[1]!.versions?.map(({ tileDocumentId }) => tileDocumentId)).toEqual(['tiles-b']);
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
  expect(refused).toEqual([{ title: 'b.jpg', reason: expect.any(String) }, { title: '', reason: COPY.missing }]);
});

it('stops between two photos and keeps what is done', async () => {
  const abort = new AbortController();
  const { given } = await give(['b', 'c'], abort.signal, vi.fn(() => abort.abort()));
  expect(given.map(({ refId }) => refId)).toEqual(['b']);
  expect(await heads()).toEqual(['tiles-a', 'given-1', 'tiles-c']);
});
