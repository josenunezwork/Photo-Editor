// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { appendActiveNotification, type EditorNotification, type NotificationPolicy } from '@/lib/platform/notifications';
import { notificationAutoDismissDelay } from '@/lib/platform/notificationTiming';
import { recoveryCopyIsHeld, releaseRecoveryCopy } from '@/lib/platform/recoveryHold';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';
import * as sessionRecovery from '@/lib/platform/sessionRecovery';
import type { LibraryProject } from '@/lib/library/types';
import { createBlankDocument } from '@/model/Document';
import type { SavedSelection } from '@/model/SavedSelection';
import { createHistoryState } from '@/state/history';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type EditorDocumentSession } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { recordProjectCollectionSave } from '@/ui/projects/projectCollectionSaveState';
import { useDocumentLifecycle, type DocumentLifecyclePorts } from './useDocumentIO';

vi.mock('@/lib/project/gimpshop', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/project/gimpshop')>(),
  createGimpshopArchive: vi.fn(),
}));

import { createGimpshopArchive } from '@/lib/project/gimpshop';

/** The browser's channel between windows: a message reaches every other channel of the same name, never its sender. */
class Channel {
  static open = new Set<Channel>();
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor(readonly name: string) { Channel.open.add(this); }
  postMessage(data: unknown) { for (const other of Channel.open) if (other !== this && other.name === this.name) other.onmessage?.({ data }); }
  close() { Channel.open.delete(this); }
}
/** Stands for a second browser window. */
const otherWindow = () => {
  const channel = new Channel(scopedResourceName(PROCESS_RESOURCE_NAMES.replacedFiles));
  const heard: string[] = [];
  channel.onmessage = ({ data }) => { heard.push((data as { name: string }).name); };
  return { heard, replaces: (handle: FileSystemFileHandle) => channel.postMessage(handle) };
};

type Disk = { bytes: number[] };
function handleOn(disk: Disk, name = 'shared.gimpshop', write?: () => Promise<void>, read?: () => Promise<void>): FileSystemFileHandle {
  return { kind: 'file', name, disk,
    isSameEntry: async (other: unknown) => {
      // As in Chrome: only a real handle can be compared.
      if (typeof (other as FileSystemFileHandle).isSameEntry !== 'function') throw new TypeError('not a handle');
      return (other as { disk: unknown }).disk === disk;
    },
    queryPermission: async () => 'granted',
    getFile: async () => { await read?.(); return new File([new Uint8Array(disk.bytes)], name); },
    createWritable: async () => ({ write: async (bytes: ArrayBuffer) => { await write?.(); disk.bytes = [...new Uint8Array(bytes)]; }, close: async () => {}, abort: async () => {} }),
  } as unknown as FileSystemFileHandle;
}

const picker = vi.fn();
const named = (name: string) => Object.assign(new Error(name), { name });
const settle = () => new Promise((done) => { setTimeout(done, 80); });
const tab = (id: string) => useDocumentTabsStore.getState().tabs.find((candidate) => candidate.id === id)!;
const sessionTab = (id: string, session: EditorDocumentSession): DocumentTabSession =>
  ({ ...createEmptyDocumentTab(id), kind: 'document', title: session.document!.name, dirty: session.dirty, session });

/** The cards on screen, kept by the same rule the editor uses. */
let cards: EditorNotification[] = [];
const card = (text: string) => cards.find((item) => item.message.includes(text));

function mount() {
  useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Poster'), { dirty: true });
  useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
  const showToast = vi.fn((message: string, tone = 'info', action?: unknown, _details?: unknown, policy?: NotificationPolicy) => {
    cards = appendActiveNotification(cards, { id: cards.length + 1, createdAt: 0, message, tone, action,
      ...(policy ?? { subject: { kind: 'document', documentId: useEditorStore.getState().document?.id }, ending: { kind: 'timed', delayMs: 5200 } }) } as EditorNotification);
  });
  const unused = <T,>(current: T) => ({ current });
  const ports = {
    activeDocumentTabIdRef: { get current() { return useDocumentTabsStore.getState().activeTabId ?? 'source'; } },
    documentTabsRef: { get current() { return useDocumentTabsStore.getState().tabs; } },
    compositorRef: unused({ readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() }),
    captureRecentAssetRef: unused(vi.fn()), latestRecentCaptureTokensRef: unused(new Map()), activeRecentCaptureTokensRef: unused(new Set()),
    recentCapturePredecessorsRef: unused(new WeakMap()), recentCaptureStatesRef: unused(new Map()), deferHeavyWorkRef: unused(new Set()),
    documentFileHandlesRef: unused(new Map<string, FileSystemFileHandle>()), documentFileHandleDocumentsRef: unused(new Map()),
    saveInFlightRef: unused(new Set()), dirtyRef: unused(false), tabOperationBusyRef: unused(false), tabTransitionRef: unused(false),
    normalizeProjectFileName: (name: string) => name, sourceDocumentEditIsActive: () => false, showToast,
  } as unknown as DocumentLifecyclePorts;
  return { ports, ...renderHook(() => useDocumentLifecycle(ports)) };
}

const edit = (name: string) => {
  const document = useEditorStore.getState().document!;
  useEditorStore.getState().commitDocumentChange('Rename', document, { ...document, name });
};

beforeEach(() => {
  cards = [];
  Channel.open.clear();
  vi.stubGlobal('BroadcastChannel', Channel);
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null, busy: false, transitioning: false, automationLease: null, automationIsolation: null, savedDocumentByTabId: new Map() });
  useEditorStore.setState({ savedSelections: {} });
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ history: createHistoryState(), dirty: false, savedProjectName: null });
  picker.mockReset();
  vi.mocked(createGimpshopArchive).mockReset().mockResolvedValue(new Uint8Array([1, 2, 3]));
  Object.assign(window, { showSaveFilePicker: picker });
});
afterEach(() => {
  delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  releaseRecoveryCopy('source', 'file-lost');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Save to Projects after the document’s file was emptied', () => {
  /** The document is saved to a file, then its own file is emptied by a save that fails. */
  async function emptiedFile() {
    const mounted = mount();
    const disk: Disk = { bytes: [] };
    picker.mockResolvedValueOnce(handleOn(disk));
    await expect(mounted.result.current.saveProject()).resolves.toBe(true);
    picker.mockResolvedValueOnce(handleOn(disk, undefined, async () => { throw new Error('disk full'); }));
    await expect(mounted.result.current.saveProject('shared.gimpshop')).resolves.toBe(false);
    expect(recoveryCopyIsHeld('source')).toBe(true);
    return mounted;
  }
  const saveToProjects = () => {
    useLibraryStore.setState({ projects: [{ id: 'p', name: 'P', createdAt: 1, updatedAt: 1,
      documents: [{ id: 'photo', title: 'Photo', width: 8, height: 8, layerCount: 1, addedAt: 1, thumbnail: null,
        source: { kind: 'snapshot', tileDocumentId: 'tile', fidelity: 'editable' } }] } as unknown as LibraryProject] });
    recordProjectCollectionSave(useEditorStore.getState().document!, { projectId: 'p', projectName: 'P', refId: 'photo', tileDocumentId: 'tile', fidelity: 'editable', savedAt: 2 });
  };

  it('removes the held recovery copy of an unchanged document', async () => {
    await emptiedFile();
    const cleanup = vi.spyOn(sessionRecovery, 'cleanupRecoveryCheckpoint');
    saveToProjects();
    expect(recoveryCopyIsHeld('source')).toBe(false);
    expect(cleanup).toHaveBeenCalledWith('source', null, expect.any(Function));
    expect(cleanup.mock.calls[0]![2]!()).toBe(true);
  });

  it('keeps the copy when another document was saved to Projects', async () => {
    await emptiedFile();
    recordProjectCollectionSave(createBlankDocument(4, 4, 'Other'), { projectId: 'p', projectName: 'P', refId: 'x', tileDocumentId: 'y', fidelity: 'editable', savedAt: 2 });
    expect(recoveryCopyIsHeld('source')).toBe(true);
  });

  it('keeps the copy while it is the only place the named selections are', async () => {
    await emptiedFile();
    useEditorStore.setState({ savedSelections: { [useEditorStore.getState().document!.id]: [{ id: 's', name: 'Sky', data: new Uint8Array(64) } as unknown as SavedSelection] } });
    saveToProjects();
    expect(recoveryCopyIsHeld('source')).toBe(true);
  });

  it('keeps the copy of a 16-bit photo, since a project version holds 8 bits', async () => {
    await emptiedFile();
    const document = { ...createBlankDocument(8, 8, 'Deep'), bitDepth: 16 as const };
    useEditorStore.getState().setDocument(document, { dirty: true });
    const cleanup = vi.spyOn(sessionRecovery, 'cleanupRecoveryCheckpoint');
    saveToProjects();
    expect(recoveryCopyIsHeld('source')).toBe(true);
    for (const [, , admit] of cleanup.mock.calls) expect(admit!()).toBe(false);
  });
});

describe('when the click expired before the Save dialog could open', () => {
  async function expired(requested?: string) {
    const mounted = mount();
    picker.mockRejectedValueOnce(named('SecurityError'));
    await expect(mounted.result.current.saveProject(requested)).resolves.toBe(false);
    return mounted;
  }

  it('keeps a card up whose Save opens the dialog with the prepared file, and the outcome takes its place', async () => {
    await expired('copy.gimpshop');
    const waiting = card('is not saved yet')!;
    expect(waiting.message).toBe('“copy.gimpshop” is not saved yet. Save to choose where to keep it.');
    expect(notificationAutoDismissDelay(waiting)).toBeNull();
    expect(waiting.action!.label).toBe('Save');

    picker.mockResolvedValueOnce(handleOn({ bytes: [] }, 'copy.gimpshop'));
    waiting.action!.run();
    await vi.waitFor(() => expect(useEditorStore.getState().dirty).toBe(false));
    expect(picker).toHaveBeenLastCalledWith(expect.objectContaining({ suggestedName: 'copy.gimpshop' }));
    expect(createGimpshopArchive).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(card('Saved to copy.gimpshop')).toBeDefined());
    expect(card('is not saved yet')).toBeUndefined();
    expect(notificationAutoDismissDelay(card('Saved to copy.gimpshop')!)).not.toBeNull();
  });

  it('keeps the prepared file when that dialog is cancelled, and stays up through a save that could not start', async () => {
    const { ports, result } = await expired();
    ports.tabOperationBusyRef.current = true;
    await expect(result.current.saveProject()).resolves.toBe(false);
    expect(card('is not saved yet')).toBeDefined();
    ports.tabOperationBusyRef.current = false;
    picker.mockRejectedValueOnce(named('AbortError')).mockResolvedValueOnce(handleOn({ bytes: [] }));
    await expect(result.current.saveProject()).resolves.toBe(false);
    expect(useEditorStore.getState().dirty).toBe(true);
    await expect(result.current.saveProject()).resolves.toBe(true);
    expect(createGimpshopArchive).toHaveBeenCalledOnce();
  });

  it('saves the present document, not the prepared one, after an edit', async () => {
    await expired();
    edit('Edited');
    picker.mockResolvedValueOnce(handleOn({ bytes: [] }));
    card('is not saved yet')!.action!.run();
    await vi.waitFor(() => expect(useEditorStore.getState().dirty).toBe(false));
    expect(createGimpshopArchive).toHaveBeenCalledTimes(2);
    expect(vi.mocked(createGimpshopArchive).mock.lastCall![0].document.name).toBe('Edited');
  });

  it('takes down each document’s own card when two are waiting', async () => {
    const { result } = await expired();
    const first = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Second'), { dirty: true });
    useDocumentTabsStore.getState().publish([sessionTab('source', first), sessionTab('second', useEditorStore.getState().captureDocumentSession())], 'second');
    picker.mockRejectedValueOnce(named('SecurityError'));
    await expect(result.current.saveProject()).resolves.toBe(false);
    expect(cards.filter((item) => item.message.includes('is not saved yet'))).toHaveLength(2);
    useEditorStore.getState().restoreDocumentSession(first);
    useDocumentTabsStore.getState().publish(useDocumentTabsStore.getState().tabs, 'source');
    picker.mockResolvedValueOnce(handleOn({ bytes: [] }));
    await expect(result.current.saveProject()).resolves.toBe(true);
    expect(cards.filter((item) => item.message.includes('is not saved yet')).map((item) => item.message)).toEqual([expect.stringContaining('Second')]);
  });

  it('does nothing for a different document', async () => {
    await expired();
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Other'), { dirty: true });
    card('is not saved yet')!.action!.run();
    await settle();
    expect(picker).toHaveBeenCalledOnce();
  });
});

describe('when another browser window replaces a file', () => {
  async function saved(disk: Disk, write?: () => Promise<void>) {
    const mounted = mount();
    picker.mockResolvedValueOnce(handleOn(disk, undefined, write));
    await expect(mounted.result.current.saveProject()).resolves.toBe(true);
    expect(useEditorStore.getState().dirty).toBe(false);
    return mounted;
  }

  it('marks the document opened from it unsaved, keeps a recovery copy and lets go of the file', async () => {
    const disk: Disk = { bytes: [] };
    const { ports } = await saved(disk);
    otherWindow().replaces(handleOn(disk));
    await vi.waitFor(() => expect(useEditorStore.getState().dirty).toBe(true));
    expect(tab('source').dirty).toBe(true);
    expect(recoveryCopyIsHeld('source')).toBe(true);
    expect(ports.documentFileHandlesRef.current.has('source')).toBe(false);
    expect(card('is unsaved again')).toBeDefined();
  });

  it('leaves documents of other files, and messages that are not files, alone', async () => {
    const { ports } = await saved({ bytes: [] });
    const other = otherWindow();
    other.replaces(handleOn({ bytes: [] }));
    other.replaces({ kind: 'other' } as never);
    other.replaces(null as never);
    await settle();
    expect(useEditorStore.getState().dirty).toBe(false);
    expect(ports.documentFileHandlesRef.current.has('source')).toBe(true);
  });

  it('tells the other window as soon as the file is chosen, even when the write then fails', async () => {
    const other = otherWindow();
    const { result } = mount();
    picker.mockResolvedValueOnce(handleOn({ bytes: [] }, undefined, async () => { expect(other.heard).toEqual(['shared.gimpshop']); throw new Error('disk full'); }));
    await expect(result.current.saveProject()).resolves.toBe(false);
    expect(other.heard).toEqual(['shared.gimpshop']);
  });

  it('tells the other window after saving an opened file in place, not when a dialog is cancelled', async () => {
    const { result } = await saved({ bytes: [] });
    const other = otherWindow();
    picker.mockRejectedValueOnce(named('AbortError'));
    await expect(result.current.saveProject('copy.gimpshop')).resolves.toBe(false);
    expect(other.heard).toEqual([]);
    edit('Edited');
    await expect(result.current.saveProject()).resolves.toBe(true);
    expect(other.heard).toEqual(['shared.gimpshop']);
  });

  it.each([
    ['an in-place save', 'write', false], ['an in-place save', 'read', false],
    ['a first save', 'write', true], ['a first save', 'read', true],
  ] as const)('does not call %s saved when the file is replaced during its %s', async (_name, at, first) => {
    const disk: Disk = { bytes: [] };
    const other = otherWindow();
    let armed = first;
    const replace = (when: string) => async () => { if (armed && when === at) { await settle(); disk.bytes = []; other.replaces(handleOn(disk)); await settle(); } };
    const { ports, result } = mount();
    picker.mockResolvedValueOnce(handleOn(disk, undefined, replace('write'), replace('read')));
    if (!first) {
      await expect(result.current.saveProject()).resolves.toBe(true);
      edit('Edited');
      armed = true;
    }
    const cleanup = vi.spyOn(sessionRecovery, 'cleanupRecoveryCheckpoint');
    await expect(result.current.saveProject()).resolves.toBe(false);
    expect(useEditorStore.getState().dirty).toBe(true);
    expect(recoveryCopyIsHeld('source')).toBe(true);
    expect(cleanup).not.toHaveBeenCalled();
    expect(ports.documentFileHandlesRef.current.has('source')).toBe(false);
    expect(card('Saved to')?.message).toBe(first ? undefined : 'Saved to shared.gimpshop · on disk');
  });

  it.each([['cancelled', true], ['answered with another file', false]])('keeps the copy of a file lost while the Save dialog was open, when the dialog is %s', async (_name, cancel) => {
    const disk: Disk = { bytes: [] };
    const { result } = await saved(disk);
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession()), createEmptyDocumentTab('second')], 'second');
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Second'), { dirty: true });
    useDocumentTabsStore.getState().publish([tab('source'), sessionTab('second', useEditorStore.getState().captureDocumentSession())], 'second');
    const other = otherWindow();
    picker.mockImplementationOnce(async () => {
      disk.bytes = [];
      other.replaces(handleOn(disk));
      await settle();
      expect(tab('source').dirty).toBe(true);
      if (cancel) throw named('AbortError');
      return handleOn({ bytes: [] }, 'copy.gimpshop');
    });
    await expect(result.current.saveProject('copy.gimpshop')).resolves.toBe(!cancel);
    await settle();
    expect(recoveryCopyIsHeld('source')).toBe(true);
    await expect(sessionRecovery.clearRecoverySession('source')).resolves.toBe(false);
  });

  it('ignores a message that only looks like a file', async () => {
    const { ports } = await saved({ bytes: [] });
    otherWindow().replaces({ kind: 'file', name: 'x.gimpshop' } as never);
    await settle();
    expect(useEditorStore.getState().dirty).toBe(false);
    expect(ports.documentFileHandlesRef.current.has('source')).toBe(true);
  });
});
