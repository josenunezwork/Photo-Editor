// @vitest-environment jsdom
import { readFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RAW_DECODED_EXTENSIONS, RAW_UNDECODED_EXTENSIONS } from '@/lib/image/foreignImageFormat';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { hubOpeningPhotoBox, resetHubOpeningPhotoForTests } from '@/ui/hub/hubOpeningPhotoStore';
import { LAUNCHED_FILES_COPY, receiveLaunchedFiles, type LaunchedFileActions } from './launchedFiles';
import { dropWaitsItsTurn, inOpeningTurn, isOpenShortcut } from './openingTurn';
import { OPEN_BATCH_NOTICE_POLICY, OPEN_FILE_ACCEPT_TYPES } from './openImportCopy';

/** Holds launches until a consumer is set, as the browser does. */
function fakeQueue() {
  const held: LaunchParams[] = [];
  let consumer: ((params: LaunchParams) => void) | null = null;
  return {
    setConsumer(next: (params: LaunchParams) => void) { consumer = next; for (const params of held.splice(0)) next(params); },
    launch(...files: FileSystemHandle[]) { if (consumer) consumer({ files }); else held.push({ files }); },
    launchWithoutFiles() { consumer?.({ targetURL: 'https://app.test/' }); },
  };
}

function handle(name: string, error?: Error): FileSystemFileHandle {
  return { kind: 'file', name, getFile: async () => { if (error) throw error; return new File(['x'], name); } } as unknown as FileSystemFileHandle;
}

function fakeActions() {
  return {
    openFileByMode: vi.fn(async () => ({ opened: true })),
    openFileList: vi.fn(async () => undefined),
    showToast: vi.fn(),
  } as unknown as { [K in keyof LaunchedFileActions]: ReturnType<typeof vi.fn> } & LaunchedFileActions;
}

const denied = () => new DOMException('The request is not allowed.', 'NotAllowedError');
const settle = () => vi.advanceTimersByTimeAsync(1000);
const namesOf = (files: unknown) => (files as File[]).map((file) => file.name);

beforeEach(() => {
  vi.useFakeTimers();
  resetHubOpeningPhotoForTests();
  useEditorStore.setState({ hubOpen: false });
  useDocumentTabsStore.setState({ busy: false, transitioning: false });
});
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

describe('photos dropped on the start screen while another opens', () => {
  it('lets the drop past the fence and opens it once the first is done, even when that one failed', async () => {
    useEditorStore.setState({ hubOpen: true });
    const drop = Object.assign(new Event('drop'), { dataTransfer: { types: ['Files'] } });
    expect(dropWaitsItsTurn(drop)).toBe(true);
    const opened: string[] = [];
    const first = inOpeningTurn(async () => {
      useDocumentTabsStore.setState({ busy: true });
      await new Promise((resolve) => { setTimeout(resolve, 300); });
      useDocumentTabsStore.setState({ busy: false });
      opened.push('first');
      throw new Error('damaged');
    }).catch(() => undefined);
    const second = inOpeningTurn(async () => { opened.push('second'); });
    expect(opened).toEqual([]);
    await settle();
    await Promise.all([first, second]);
    expect(opened).toEqual(['first', 'second']);
    useEditorStore.setState({ hubOpen: false });
    expect(dropWaitsItsTurn(drop)).toBe(false);
    // Plain single-image drops, Option+drop, multi-file drops, layered/project files, and folder drops all wait their turn even after Start closes.
    expect(dropWaitsItsTurn(Object.assign(new Event('drop'), { dataTransfer: { types: ['Files'], files: [new File(['a'], 'a.jpg')] } }))).toBe(true);
    expect(dropWaitsItsTurn(Object.assign(new Event('drop'), { altKey: true, dataTransfer: { types: ['Files'] } }))).toBe(true);
    expect(dropWaitsItsTurn(Object.assign(new Event('drop'), { dataTransfer: { types: ['Files'], files: [new File(['a'], 'a.jpg'), new File(['b'], 'b.jpg')] } }))).toBe(true);
    expect(dropWaitsItsTurn(Object.assign(new Event('drop'), { dataTransfer: { types: ['Files'], files: [new File(['a'], 'poster.psd')] } }))).toBe(true);
    expect(dropWaitsItsTurn(Object.assign(new Event('drop'), { dataTransfer: { types: ['Files'], files: [], items: [{ kind: 'file', webkitGetAsEntry: () => ({ isDirectory: true }) }] } }))).toBe(true);
    // Cmd+O / Ctrl+O passes the busy fence to open the file picker and queue the next photo.
    expect(isOpenShortcut(new KeyboardEvent('keydown', { key: 'o', metaKey: true }))).toBe(true);
    expect(isOpenShortcut(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true }))).toBe(true);
    expect(isOpenShortcut(new KeyboardEvent('keydown', { key: 'o', metaKey: true, shiftKey: true }))).toBe(false);
    // Neither a drop nor Cmd+O bypasses an open modal dialog.
    const modal = document.createElement('div');
    modal.setAttribute('role', 'alertdialog');
    modal.setAttribute('aria-modal', 'true');
    document.body.append(modal);
    expect(dropWaitsItsTurn(Object.assign(new Event('drop'), { dataTransfer: { types: ['Files'], files: [new File(['a'], 'a.jpg')] } }))).toBe(false);
    expect(isOpenShortcut(new KeyboardEvent('keydown', { key: 'o', metaKey: true }))).toBe(false);
    modal.remove();
  });
});

describe('files the installed web app is opened with', () => {
  it('opens a file launched before the editor was ready, as File > Open does, with its handle', async () => {
    const queue = fakeQueue();
    const actions = fakeActions();
    const photo = handle('a.jpg');
    queue.launch(photo);
    receiveLaunchedFiles(queue, () => actions);
    await settle();
    expect(actions.openFileByMode).toHaveBeenCalledTimes(1);
    expect(actions.openFileByMode).toHaveBeenCalledWith(expect.objectContaining({ name: 'a.jpg' }), 'open', { goToOpenTab: true }, photo);
    expect(actions.showToast).not.toHaveBeenCalled();
  });

  it('opens rather than places when a photo is already on screen', async () => {
    useEditorStore.setState({ hubOpen: false, document: { id: 'open-work' } as never });
    const queue = fakeQueue();
    const actions = fakeActions();
    receiveLaunchedFiles(queue, () => actions);
    queue.launch(handle('b.png'));
    await settle();
    expect(actions.openFileByMode.mock.calls[0]?.[1]).toBe('open');
    useEditorStore.setState({ document: null });
  });

  it('opens several files as one batch, each beside its own handle', async () => {
    const queue = fakeQueue();
    const actions = fakeActions();
    const handles = [handle('a.jpg'), handle('b.psd'), handle('c.gimpshop')];
    receiveLaunchedFiles(queue, () => actions);
    queue.launch(...handles);
    await settle();
    expect(actions.openFileByMode).not.toHaveBeenCalled();
    expect(actions.openFileList).toHaveBeenCalledTimes(1);
    const [files, , passed] = actions.openFileList.mock.calls[0]!;
    expect(namesOf(files)).toEqual(['a.jpg', 'b.psd', 'c.gimpshop']);
    expect(passed).toEqual(handles);
  });

  it('opens what it can read, keeps handles aligned, and names what it cannot after the tabs are open', async () => {
    const queue = fakeQueue();
    const actions = fakeActions();
    const [first, , last] = [handle('a.jpg'), null, handle('c.jpg')];
    receiveLaunchedFiles(queue, () => actions);
    queue.launch(first, handle('b.jpg', denied()), last);
    await settle();
    const [files, , passed] = actions.openFileList.mock.calls[0]!;
    expect(namesOf(files)).toEqual(['a.jpg', 'c.jpg']);
    expect(passed).toEqual([first, last]);
    expect(actions.showToast).toHaveBeenCalledWith(LAUNCHED_FILES_COPY.unreadable(['b.jpg']), 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
    expect(actions.openFileList.mock.invocationCallOrder[0]!).toBeLessThan(actions.showToast.mock.invocationCallOrder[0]!);
  });

  it('opens nothing and says so when access is refused', async () => {
    const queue = fakeQueue();
    const actions = fakeActions();
    receiveLaunchedFiles(queue, () => actions);
    queue.launch(handle('a.jpg', denied()));
    await settle();
    expect(actions.openFileByMode).not.toHaveBeenCalled();
    expect(actions.openFileList).not.toHaveBeenCalled();
    expect(actions.showToast).toHaveBeenCalledTimes(1);
  });

  it('opens launches one at a time, in order, and a failure does not stop the next', async () => {
    const queue = fakeQueue();
    const actions = fakeActions();
    let failFirst: (error: Error) => void = () => undefined;
    actions.openFileByMode.mockImplementationOnce(() => new Promise((_resolve, reject) => { failFirst = reject; }));
    receiveLaunchedFiles(queue, () => actions);
    queue.launch(handle('a.jpg'));
    queue.launch(handle('b.jpg'));
    await settle();
    expect(actions.openFileByMode).toHaveBeenCalledTimes(1);
    failFirst(new Error('lost'));
    await settle();
    expect(actions.openFileByMode.mock.calls.map(([file]) => (file as File).name)).toEqual(['a.jpg', 'b.jpg']);
  });

  it('waits while another tab is loading instead of being refused', async () => {
    useDocumentTabsStore.setState({ busy: true });
    const queue = fakeQueue();
    const actions = fakeActions();
    receiveLaunchedFiles(queue, () => actions);
    queue.launch(handle('a.jpg'));
    await settle();
    expect(actions.openFileByMode).not.toHaveBeenCalled();
    useDocumentTabsStore.setState({ busy: false });
    await settle();
    expect(actions.openFileByMode).toHaveBeenCalledTimes(1);
  });

  it('waits for an open dialog, says so once, then opens', async () => {
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    document.body.append(dialog);
    const queue = fakeQueue();
    const actions = fakeActions();
    receiveLaunchedFiles(queue, () => actions);
    queue.launch(handle('a.jpg'));
    await settle();
    expect(actions.openFileByMode).not.toHaveBeenCalled();
    expect(actions.showToast).toHaveBeenCalledTimes(1);
    expect(actions.showToast).toHaveBeenCalledWith(LAUNCHED_FILES_COPY.waiting(['a.jpg']), 'info');
    dialog.remove();
    await settle();
    expect(actions.openFileByMode).toHaveBeenCalledTimes(1);
  });

  it('ignores a launch with no files, such as a click on the app icon', async () => {
    const queue = fakeQueue();
    const actions = fakeActions();
    receiveLaunchedFiles(queue, () => actions);
    queue.launch();
    queue.launchWithoutFiles();
    queue.launch({ kind: 'directory', name: 'folder' } as unknown as FileSystemHandle);
    await settle();
    expect(actions.openFileByMode).not.toHaveBeenCalled();
    expect(actions.openFileList).not.toHaveBeenCalled();
    expect(actions.showToast).not.toHaveBeenCalled();
  });
});

describe('the web app manifest', () => {
  const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8')) as {
    scope: string;
    launch_handler: { client_mode: string };
    file_handlers: Array<{ action: string; accept: Record<string, string[]> }>;
  };
  const registered = manifest.file_handlers.flatMap(({ accept }) => Object.values(accept).flat());

  it('registers exactly the file types File > Open offers, each once', () => {
    const offered = OPEN_FILE_ACCEPT_TYPES.flatMap(({ accept }) => Object.values(accept).flat());
    expect([...registered].sort()).toEqual([...offered].sort());
    expect(new Set(registered).size).toBe(registered.length);
  });

  it('registers no camera RAW type the editor does not offer to open', () => {
    const offered = new Set(OPEN_FILE_ACCEPT_TYPES.flatMap(({ accept }) => Object.values(accept).flat()));
    const raw = [...RAW_DECODED_EXTENSIONS, ...RAW_UNDECODED_EXTENSIONS].filter((extension) => !offered.has(extension));
    expect(registered.filter((extension) => (raw as string[]).includes(extension))).toEqual([]);
  });

  it('hands files to the open window without navigating it, which would drop unsaved work', () => {
    expect(manifest.launch_handler.client_mode).toBe('focus-existing');
    expect(manifest.file_handlers.map(({ action }) => action)).toEqual([manifest.scope]);
  });
});

describe('hubOpeningPhotoBox', () => {
  it('matches the editor narrowed side margin on narrow stages and keeps 56 px from 800 px up', () => {
    // 1280x720 with Ask + Adjust open -> 572 px stage (sideMargin = 33, top/bottom = 56).
    expect(hubOpeningPhotoBox(1280, 720, { left: 52, top: 113, right: 656, bottom: 27 })).toEqual({
      left: 85,
      top: 169,
      width: 506,
      height: 468,
    });
    // 1280x720 with Ask alone -> 812 px stage (sideMargin = 56, top/bottom = 56).
    expect(hubOpeningPhotoBox(1280, 720, { left: 52, top: 113, right: 416, bottom: 27 })).toEqual({
      left: 108,
      top: 169,
      width: 700,
      height: 468,
    });
  });
});
