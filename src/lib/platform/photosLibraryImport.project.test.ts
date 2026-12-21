// @vitest-environment jsdom
// Import from Photos reaches a person on the desktop app: the project's Add ▾ menu (and an empty project's
// header) hand the picks to the project's own add-files ingest; the hub's photo entry opens them in the editor.
// The picker answers a person's event only, so these tests dispatch genuinely trusted events (see `personDispatch`).
import { createElement } from 'react';
import { act, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installPlatformHost, webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HubPhotoEntry } from '@/ui/hub/HubPhotoEntry';
import { PHOTOS_IMPORT_COPY, photosImportNotice } from '@/ui/hub/startSectionCopy';
import { PROJECT_INGEST_BUSY } from '@/ui/projects/folderScanCopy';
import { installProjectDetailHarness, ingest, InstallActions, project, renderDetail, versionedDocument } from '@/ui/projects/ProjectDetail.interactions.harness';
import { PROJECT_DETAIL_COPY } from '@/ui/projects/projectDetailCopy';
import { TooltipProvider } from '@/ui/primitives';
import { OPEN_MAX_ATTEMPTS, OPEN_RETRY_MS } from './desktopFileOpen';
import { PHOTOS_IMPORT_MAX } from './photosLibraryImport';

vi.mock('@/ui/projects/SyncControls', () => ({
  CloudBackupSection: () => null,
  PlaceholderDownloadButton: () => null,
  ProjectCardSyncBadge: () => null,
}));

vi.mock('@/lib/library/projectDocuments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  snapshotBytesForRefs: vi.fn(async () => 0),
}));

vi.mock('@/lib/library/storageUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => null),
  estimateBrowserStorage: vi.fn(async () => null),
}));

vi.mock('@/lib/platform/fsAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform/fsAccess')>()),
  supportsFileSystemAccess: vi.fn(() => false),
  supportsDirectoryPicker: vi.fn(() => false),
  getHandleFromDataTransferItem: vi.fn(),
}));

vi.mock('@/lib/library/bulkIngest', () => ({
  isIngestableFileName: (name: string) => name.endsWith('.png'),
  ingestFilesToProject: vi.fn(async () => ({ added: 2, skipped: [], total: 2, stopped: false })),
  ingestSummaryToast: vi.fn(() => 'Added two files.'),
}));

installProjectDetailHarness();

const PNG_A = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const PNG_B = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 9, 8]);

function photosHost(reply: unknown) {
  const pick = vi.fn(async (_request: { max: number }) => reply);
  const host = { ...webPlatformHost, photos: { pick } } as unknown as PlatformHost;
  return { host, pick };
}
const TWO_PNGS = { ok: true, value: { items: [{ name: 'shelf-a.png', bytes: PNG_A }, { name: 'shelf-b.png', bytes: PNG_B }] } };

/**
 * Dispatches `event` as the browser does for a person's input (`isTrusted` true). jsdom's `dispatchEvent`
 * forces `isTrusted` false like a browser does for scripts, so this goes through jsdom's internal dispatch.
 */
function personDispatch(target: EventTarget, event: Event): void {
  const impl = (wrapper: object) => (wrapper as Record<symbol, { isTrusted: boolean; _dispatch: (e: unknown) => void }>)[
    Object.getOwnPropertySymbols(wrapper).find(symbol => symbol.description === 'impl')!
  ]!;
  const eventImpl = impl(event);
  act(() => {
    eventImpl.isTrusted = true;
    impl(target)._dispatch(eventImpl);
  });
}

function fileBytes(file: Blob): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(Array.from(new Uint8Array(reader.result as ArrayBuffer)));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

/** jsdom has no DataTransfer/DragEvent; the editor's drop path needs only `files` on a cancelable event. */
class FakeDataTransfer {
  readonly files: File[] = [];
  readonly items = { add: (file: File) => { this.files.push(file); } };
}
class FakeDragEvent extends Event {
  readonly dataTransfer: FakeDataTransfer | null;
  constructor(type: string, init: EventInit & { dataTransfer?: FakeDataTransfer }) {
    super(type, init);
    this.dataTransfer = init.dataTransfer ?? null;
  }
}

function toastActions() {
  const showToast = vi.fn();
  return { actions: { showToast } as unknown as CanvasActions, showToast };
}

async function openAddMenu(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement[]> {
  await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.add }));
  return screen.findAllByRole('menuitem');
}

function hooks(items: HTMLElement[]): string[] {
  return items.map(item => item.getAttributeNames().find(name => name.startsWith('data-project-')) ?? '');
}

function importItem(items: HTMLElement[]): HTMLElement {
  return items.find(item => item.hasAttribute('data-project-import-photos'))!;
}

afterEach(() => {
  installPlatformHost(webPlatformHost);
  vi.unstubAllGlobals();
});

describe('Import from Photos in the project Add menu', () => {
  beforeEach(() => ingest.mockClear());

  it('a trusted click picks once (max 100) and sends both Files to the project ingest, bytes intact', async () => {
    const f = photosHost(TWO_PNGS);
    installPlatformHost(f.host);
    const user = userEvent.setup();
    const { actions } = toastActions();
    renderDetail(project('project-1', [versionedDocument()]), actions);
    const items = await openAddMenu(user);
    expect(hooks(items)).toEqual(['data-project-add-photos', 'data-project-ingest-add-folder-unavailable', 'data-project-import-photos']);
    const item = importItem(items);
    personDispatch(item, createEvent.click(item));
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(f.pick).toHaveBeenCalledTimes(1);
    expect(f.pick).toHaveBeenCalledWith({ max: PHOTOS_IMPORT_MAX });
    expect(PHOTOS_IMPORT_MAX).toBe(100);
    const [sources, projectId] = ingest.mock.calls[0]!;
    expect(projectId).toBe('project-1');
    expect(sources).toHaveLength(2);
    const files = sources.map(source => source.file);
    expect(files.map(file => file.name)).toEqual(['shelf-a.png', 'shelf-b.png']);
    expect(sources.every(source => !('handle' in source) || source.handle === undefined)).toBe(true);
    expect(await Promise.all(files.map(fileBytes))).toEqual([Array.from(PNG_A), Array.from(PNG_B)]);
  });

  it('a trusted Enter on the item (Radix turns it into a script click) still opens the picker once', async () => {
    const f = photosHost(TWO_PNGS);
    installPlatformHost(f.host);
    const user = userEvent.setup();
    renderDetail(project('project-1', [versionedDocument()]), toastActions().actions);
    const item = importItem(await openAddMenu(user));
    item.focus();
    personDispatch(item, createEvent.keyDown(item, { key: 'Enter' }));
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(f.pick).toHaveBeenCalledTimes(1);
  });

  it('an untrusted (script-made) choice never opens the picker, nor does a stale trusted key press', async () => {
    const f = photosHost(TWO_PNGS);
    installPlatformHost(f.host);
    const user = userEvent.setup();
    renderDetail(project('project-1', [versionedDocument()]), toastActions().actions);
    await user.click(importItem(await openAddMenu(user)));
    const item = importItem(await openAddMenu(user));
    personDispatch(item, createEvent.keyDown(item, { key: 'Shift' }));
    await Promise.resolve();
    act(() => item.click());
    await act(async () => { await Promise.resolve(); });
    expect(f.pick).toHaveBeenCalledTimes(0);
    expect(ingest).not.toHaveBeenCalled();
  });

  it('denied gives the one System Settings sentence; cancelled says nothing and leaves Add usable', async () => {
    const denied = photosHost({ ok: false, code: 'denied' });
    installPlatformHost(denied.host);
    const user = userEvent.setup();
    const { actions, showToast } = toastActions();
    const view = renderDetail(project('project-1', [versionedDocument()]), actions);
    let item = importItem(await openAddMenu(user));
    personDispatch(item, createEvent.click(item));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(PHOTOS_IMPORT_COPY.denied, 'error'));
    expect(PHOTOS_IMPORT_COPY.denied).toContain('System Settings → Privacy & Security → Photos');
    view.unmount();

    const cancelled = photosHost({ ok: false, code: 'cancelled' });
    installPlatformHost(cancelled.host);
    showToast.mockClear();
    renderDetail(project('project-1', [versionedDocument()]), actions);
    item = importItem(await openAddMenu(user));
    personDispatch(item, createEvent.click(item));
    await waitFor(() => expect(cancelled.pick).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(showToast).not.toHaveBeenCalled();
    const again = await openAddMenu(user);
    expect(again.every(entry => entry.getAttribute('aria-disabled') !== 'true' || entry.hasAttribute('data-project-ingest-add-folder-unavailable'))).toBe(true);
    expect(ingest).not.toHaveBeenCalled();
  });

  it('on the web (host.photos null) the Add menu items are exactly the ones it had before', async () => {
    installPlatformHost(webPlatformHost);
    const user = userEvent.setup();
    renderDetail(project('project-1', [versionedDocument()]));
    expect(hooks(await openAddMenu(user))).toEqual(['data-project-add-photos', 'data-project-ingest-add-folder-unavailable']);
  });

  it('an empty project offers it in the header beside Add Photos…, only on the desktop app', async () => {
    renderDetail(project('project-1', []));
    expect(document.querySelector('[data-project-import-photos]')).toBeNull();
    act(() => { document.body.innerHTML = ''; });

    const f = photosHost(TWO_PNGS);
    installPlatformHost(f.host);
    renderDetail(project('project-1', []), toastActions().actions);
    const button = document.querySelector('button[data-project-import-photos]') as HTMLButtonElement;
    expect(button.textContent).toBe(PHOTOS_IMPORT_COPY.label);
    act(() => button.click());
    await act(async () => { await Promise.resolve(); });
    expect(f.pick).toHaveBeenCalledTimes(0);
    personDispatch(button, createEvent.click(button));
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(f.pick).toHaveBeenCalledTimes(1);
  });
});

describe('Import from Photos on the hub photo entry', () => {
  function renderEntry(actions?: CanvasActions) {
    return render(createElement(CanvasActionsProvider, null,
      actions ? createElement(InstallActions, { actions }) : null,
      createElement(TooltipProvider, null, createElement(HubPhotoEntry, {
        onOpenFilePicker: () => undefined, onPasteImage: () => undefined, onOpenNewDocumentSetup: () => undefined,
      }))));
  }
  // Import from Photos lives in the More drawer's Projects group, so the drawer is opened before looking for it.
  function renderEntryOpen(actions?: CanvasActions) {
    const view = renderEntry(actions);
    fireEvent.click(document.querySelector('button[data-start-more]') as HTMLButtonElement);
    return view;
  }
  const buttonNames = () => screen.getAllByRole('button').map(button => button.textContent);

  it('on the web nothing new renders', () => {
    renderEntryOpen();
    expect(document.querySelector('[data-start-import-photos]')).toBeNull();
    expect(buttonNames()).not.toContain(PHOTOS_IMPORT_COPY.label);
  });

  it('sits in the More drawer\'s Projects group, not in the drop target', () => {
    installPlatformHost(photosHost(TWO_PNGS).host);
    renderEntryOpen();
    const button = document.querySelector('button[data-start-import-photos]') as HTMLButtonElement;
    expect(document.querySelector('[data-hub-drop-hint="true"]')!.contains(button)).toBe(false);
    expect(button.closest('[data-start-more-group="Projects"]')).not.toBeNull();
  });

  it('a trusted click sends the picks to the editor as one drop; not taken gives one notice', async () => {
    vi.stubGlobal('DataTransfer', FakeDataTransfer);
    vi.stubGlobal('DragEvent', FakeDragEvent);
    const f = photosHost(TWO_PNGS);
    installPlatformHost(f.host);
    const webNames = (() => { installPlatformHost(webPlatformHost); const v = renderEntryOpen(); const names = buttonNames(); v.unmount(); return names; })();
    installPlatformHost(f.host);
    const { actions, showToast } = toastActions();
    renderEntryOpen(actions);
    expect(buttonNames().filter(name => name !== PHOTOS_IMPORT_COPY.label)).toEqual(webNames);
    const drops: File[][] = [];
    const onDrop = (event: Event) => { drops.push([...(event as FakeDragEvent).dataTransfer?.files ?? []]); event.preventDefault(); };
    window.addEventListener('drop', onDrop);
    try {
      const button = document.querySelector('button[data-start-import-photos]') as HTMLButtonElement;
      personDispatch(button, createEvent.click(button));
      await waitFor(() => expect(drops).toHaveLength(1));
      expect(f.pick).toHaveBeenCalledWith({ max: PHOTOS_IMPORT_MAX });
      expect(drops[0]!.map(file => file.name)).toEqual(['shelf-a.png', 'shelf-b.png']);
      expect(showToast).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('drop', onDrop);
    }
    const button = document.querySelector('button[data-start-import-photos]') as HTMLButtonElement;
    // The editor never takes it: the picks are kept and re-sent for the Finder path's whole window, then one notice.
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      personDispatch(button, createEvent.click(button));
      await vi.advanceTimersByTimeAsync(OPEN_RETRY_MS * (OPEN_MAX_ATTEMPTS - 2));
      expect(showToast).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(OPEN_RETRY_MS * 4);
    } finally {
      vi.useRealTimers();
    }
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(PHOTOS_IMPORT_COPY.editorNotReady, 'info'));
  });
});

describe('Import from Photos notices', () => {
  it('maps every outcome to at most one short notice', () => {
    expect(photosImportNotice('cancelled')).toBeNull();
    expect(photosImportNotice('imported')).toBeNull();
    expect(photosImportNotice('refused')).toBeNull();
    expect(photosImportNotice('not-taken', PROJECT_INGEST_BUSY)).toBe(PROJECT_INGEST_BUSY);
    for (const status of ['denied', 'too-large', 'timeout', 'failed', 'unavailable'] as const) {
      expect(photosImportNotice(status)?.length).toBeGreaterThan(0);
    }
  });
});
