// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { makeSingleLayerDocument } from '@/test/factories';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { catalogueLinkedFile } from './catalogue-check-lazy/catalogueAnalysis';
import { CULL_PREVIEW_PERMISSION_DENIED } from './cullPreviewCopy';
import { photoDetails } from './duplicates-lazy/projectDuplicateScan';
import { resolveProjectDocumentFile } from './ProjectDetail';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';
import { reloadLatest } from './ProjectPhotoConflictNotice';
import { readPreview } from './useCullPreviewWorkflow';

const seam = vi.hoisted(() => ({ calls: 0, project: null as LibraryProject | null }));

// Each reader must reach the seam; behaviour is the real module's.
vi.mock('@/lib/library/linkedSource', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/linkedSource')>();
  return { ...real, readLinkedFile: (...args: Parameters<typeof real.readLinkedFile>) => { seam.calls++; return real.readLinkedFile(...args); } };
});
vi.mock('@/lib/library/libraryDb', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/libraryDb')>(),
  loadProjectStrict: async () => seam.project,
}));
vi.mock('@/lib/library/cull-preview-lazy/cullFilePreview', () => ({ loadCullFilePreview: async (file: File) => ({ file }) }));
vi.mock('@/lib/automation/core/digest', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/core/digest')>(),
  sha256Blob: async () => 'digest',
}));

afterEach(() => { seam.calls = 0; seam.project = null; });

type State = 'granted' | 'prompt-denied' | 'query-denied' | 'no-query' | 'NotFoundError' | 'NotAllowedError' | 'TypeError' | 'query-throws';
const STATES: State[] = ['granted', 'prompt-denied', 'query-denied', 'no-query', 'NotFoundError', 'NotAllowedError', 'TypeError', 'query-throws'];
const FILE = new File(['abc'], 'photo.jpg');

function fakeHandle(state: State) {
  const failure = state === 'NotFoundError' || state === 'NotAllowedError' ? new DOMException('gone', state)
    : state === 'TypeError' ? new TypeError('broken') : null;
  const queryFailure = new Error('query broke');
  const handle = {
    kind: 'file', name: 'photo.jpg',
    queryPermission: vi.fn(async () => {
      if (state === 'query-throws') throw queryFailure;
      return state === 'prompt-denied' ? 'prompt' : state === 'query-denied' ? 'denied' : 'granted';
    }),
    requestPermission: vi.fn(async () => 'denied'),
    getFile: vi.fn(async () => { if (failure) throw failure; return FILE; }),
  };
  if (state === 'no-query') {
    delete (handle as Partial<typeof handle>).queryPermission;
    delete (handle as Partial<typeof handle>).requestPermission;
  }
  return { handle, error: failure ?? (state === 'query-throws' ? queryFailure : null) };
}

function photo(handle: object): LibraryDocumentRef {
  return { id: 'photo', title: 'Photo', width: 2, height: 2, layerCount: 1, addedAt: 1, thumbnail: null,
    source: { kind: 'handle', handle: handle as FileSystemFileHandle } };
}

type Outcome = { value?: unknown; rejects?: unknown };
async function settle(run: () => Promise<unknown>): Promise<Outcome> {
  try { return { value: await run() }; } catch (rejects) { return { rejects }; }
}

/** main's outcome per state: a value, the same rejection object, or a new Error with this message. */
type Expect = (state: State) => { value?: unknown; message?: string; same?: true };
const promptReader = (denied: string, value: unknown): Expect => state =>
  state === 'granted' || state === 'no-query' ? { value } : state.endsWith('-denied') ? { message: denied } : { same: true };

interface Reader {
  readonly name: string;
  readonly run: (ref: LibraryDocumentRef) => Promise<unknown>;
  readonly expected: Expect;
  /** Whether a denied query goes on to ask the person (ensureReadPermission). */
  readonly asks: boolean;
}

const opened: File[] = [];
const actions = {
  openFileByMode: vi.fn(async (file: File) => { opened.push(file); return { opened: false }; }),
} as unknown as CanvasActions;

function reloadSetup(ref: LibraryDocumentRef) {
  const doc = makeSingleLayerDocument();
  seam.project = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 2, documents: [ref] };
  useDocumentTabsStore.setState({ activeTabId: 'tab' });
  useEditorStore.setState({ document: doc });
  opened.length = 0;
  return doc;
}

const READERS: Reader[] = [
  { name: 'ProjectDetail resolveProjectDocumentFile', asks: true,
    run: ref => resolveProjectDocumentFile(ref), expected: promptReader('Permission to read the file was denied.', FILE) },
  { name: 'useCullPreviewWorkflow readPreview (retry gesture)', asks: true,
    run: ref => readPreview(ref, false, new AbortController().signal, true), expected: promptReader(CULL_PREVIEW_PERMISSION_DENIED, { file: FILE }) },
  { name: 'useCullPreviewWorkflow readPreview (automatic)', asks: false,
    run: ref => readPreview(ref, true, new AbortController().signal, false), expected: promptReader(CULL_PREVIEW_PERMISSION_DENIED, { file: FILE }) },
  { name: 'ProjectPhotoConflictNotice reloadLatest', asks: true,
    run: ref => { const doc = reloadSetup(ref); return reloadLatest(actions, seam.project!, ref.id, doc, 'tab'); },
    // A granted read opens the file; the fake open declines, so main then refuses with the reload copy.
    expected: state => state === 'granted' || state === 'no-query' || state.endsWith('-denied') ? { message: COPY.reloadFailed } : { same: true } },
  { name: 'catalogueAnalysis catalogueLinkedFile', asks: false,
    run: ref => catalogueLinkedFile(ref), expected: state => ({ value: state === 'granted' ? FILE : null }) },
  { name: 'projectDuplicateScan photoDetails', asks: false,
    run: ref => photoDetails(ref, new AbortController().signal),
    expected: state => state === 'granted' ? { value: { exact: 'file:digest', fileBytes: 3, notes: [], edits: false } }
      : state === 'prompt-denied' || state === 'query-denied' || state === 'no-query' ? { value: { exact: null, fileBytes: null, notes: [], edits: false } }
        : { same: true } },
];

describe.each(READERS)('$name', reader => {
  it.each(STATES)('%s gives main\'s outcome through readLinkedFile once', async state => {
    const { handle, error } = fakeHandle(state);
    const outcome = await settle(() => reader.run(photo(handle)));
    const expected = reader.expected(state);
    if ('value' in expected) expect(outcome).toEqual({ value: expected.value });
    else if (expected.message) expect((outcome.rejects as Error).message).toBe(expected.message);
    else expect(outcome.rejects).toBe(error);
    // Denied reads never open the file; only a prompt reader asks the person.
    if (state.endsWith('-denied')) {
      expect(handle.getFile).not.toHaveBeenCalled();
      expect(handle.requestPermission).toHaveBeenCalledTimes(reader.asks ? 1 : 0);
    }
    expect(seam.calls).toBe(1);
  });
});

it('reloadLatest opens the file it read and still refuses a tab that changed during the read', async () => {
  const { handle } = fakeHandle('granted');
  const ref = photo(handle);
  const doc = reloadSetup(ref);
  await expect(reloadLatest(actions, seam.project!, ref.id, doc, 'tab')).rejects.toThrow(COPY.reloadFailed);
  expect(opened).toEqual([FILE]);

  const changed = reloadSetup(ref);
  handle.getFile.mockImplementationOnce(async () => { useEditorStore.setState({ document: makeSingleLayerDocument() }); return FILE; });
  await expect(reloadLatest(actions, seam.project!, ref.id, changed, 'tab')).rejects.toThrow(COPY.reloadFailed);
  expect(handle.getFile).toHaveBeenCalledTimes(2);
  expect(opened).toEqual([]);
});

it('readPreview stops with the abort reason when aborted during the check, without reading', async () => {
  const { handle } = fakeHandle('granted');
  const controller = new AbortController();
  handle.queryPermission.mockImplementationOnce(async () => { controller.abort(new Error('left')); return 'granted'; });
  await expect(readPreview(photo(handle), false, controller.signal, false)).rejects.toThrow('left');
  expect(handle.getFile).not.toHaveBeenCalled();

  const denied = fakeHandle('query-denied').handle;
  const second = new AbortController();
  denied.queryPermission.mockImplementationOnce(async () => { second.abort(new Error('left')); return 'denied'; });
  await expect(readPreview(photo(denied), false, second.signal, false)).rejects.toThrow('left');
});

it('readers that query with ?. treat a handle without queryPermission as not granted', async () => {
  const { handle } = fakeHandle('no-query');
  expect(await catalogueLinkedFile(photo(handle))).toBeNull();
  expect((await photoDetails(photo(handle), new AbortController().signal)).fileBytes).toBeNull();
  expect(handle.getFile).not.toHaveBeenCalled();
});
