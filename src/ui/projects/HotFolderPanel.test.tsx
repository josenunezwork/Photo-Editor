// @vitest-environment jsdom
import { StrictMode, createRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectRecord, resetProjectRecordHandleForTests } from '@/lib/automation/project/record/projectRecordHandle';
import type { LibraryProject } from '@/lib/library/types';
import type { PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import { PROJECT_DELIVERY_LEDGER_KEY, readProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { KEPT_FILES_KEY_PREFIX, savedFor } from './away/keptFiles';
import { answerReshot, pendingReshots, replacePort, reshotKey, resetReshotsForTests } from './away/reshot';
import { lookNeedsObjectModel, objectModelOnDevice } from './away/objectModelAsk';
import { setUnattended, watchedFolderIdentity } from './away/unattended';
import { startWatchRuntime, stopWatchRuntimeForTests } from './away/watchRuntime';
import { UNATTENDED_COPY } from './away/unattendedCopy';
import { readSavedHotFolder, saveHotFolder } from '@/lib/automation/project/hotFolder/hotFolder';
import { HOT_FOLDER_COPY as COPY, hotFolderLaunchLabel } from './hotFolderCopy';
import { HotFolderPanel, hotFolderDeps } from './HotFolderPanel';
import type { ProjectMenuOpener } from './projectMenuOpener';
import { DANGER_GHOST } from './projectButtonStyles';
import { DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';

const LOOK_DIGEST = 'a'.repeat(64);
const fake = vi.hoisted(() => ({
  pick: vi.fn(),
  read: vi.fn(async () => ({ methods: [{ methodId: 'look-1', name: 'Clean White', versions: [{ version: { contentDigest: 'a'.repeat(64), definition: {} }, proof: {}, stale: false }] }] })) as unknown as ReturnType<typeof vi.fn>,
  /** The running hot folder the panel sees; null means off. */
  running: null as null | { config: Record<string, string>; status: () => unknown; start: () => Promise<void>; pause: () => Promise<void>; recheck?: () => void; collectKept?: () => Promise<void> },
  /** Everything subscribed to the library store. */
  libraryListeners: new Set<() => void>(),
  switchOn: vi.fn(async (_config: unknown) => undefined),
  projects: [] as unknown[],
  /** Photos with no result for the look yet. */
  newIds: [] as string[],
  submissionPolicies: [] as unknown[],
  recheck: vi.fn(),
  controller: new AbortController(),
  consume: vi.fn(),
  /** Runs while the photos of a run are being read. */
  whileReading: async (): Promise<void> => undefined,
}));
vi.mock('@/lib/platform/host/platformHost', () => ({
  getPlatformHost: () => ({ folders: { pick: fake.pick } }),
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ submitProjectMethod: vi.fn() }),
}));
// Typed loosely: the hot folder module's import guard counts every file that names it in an import().
vi.mock('@/lib/automation/project/hotFolder/hotFolder', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  runningHotFolder: () => fake.running,
  runningHotFolders: () => (fake.running ? [fake.running] : []),
  switchOnHotFolder: fake.switchOn,
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', () => ({
  readSavedProjectMethods: () => fake.read(),
  projectMethodRunSubmission: async (_project: unknown, _version: unknown, _proof: unknown, ids: readonly string[], _read: unknown, _progress: unknown, policy: unknown) => {
    fake.submissionPolicies.push(policy);
    await fake.whileReading();
    return { submission: { ids, policy }, unreadable: [] };
  },
  projectMethodRunStart: () => ({ state: 'reading', controller: fake.controller }),
  consumeProjectMethodRunStart: fake.consume,
  startProjectMethodRun: async (_projectId: string, _total: number, run: (progress: (done: number) => void, signal: AbortSignal) => Promise<{ jobId: string }>) => {
    fake.controller = new AbortController();
    try { return { state: 'submitted', ...await run(() => undefined, fake.controller.signal) }; } catch { return { state: fake.controller.signal.aborted ? 'stopped' : 'failed' }; }
  },
}));
vi.mock('@/ui/projects/catalogue-flow/useProjectLookAuthoring', () => ({ readSource: vi.fn() }));
vi.mock('@/lib/library/projectPhotoPrepStore', () => ({ readValidPhotoPreps: vi.fn() }));
vi.mock('@/lib/platform/fsAccess', () => ({ ensureReadPermission: vi.fn() }));
vi.mock('@/lib/automation/project/jobs/projectMethodCoverage', () => ({
  readProjectMethodCoverage: async () => new Map([['look-1', { kept: 0, prepared: 0, total: 0, newPhotoIds: fake.newIds }]]),
}));
vi.mock('@/ui/projects/away/objectModelAsk', () => ({ lookNeedsObjectModel: vi.fn(async () => false), objectModelOnDevice: vi.fn(async () => false) }));
vi.mock('@/state/libraryStore', () => ({
  useLibraryStore: Object.assign(() => undefined, {
    getState: () => ({ projects: fake.projects }),
    subscribe: (listener: () => void) => { fake.libraryListeners.add(listener); return () => { fake.libraryListeners.delete(listener); }; },
  }),
}));
vi.mock('@/ui/projects/away/reshot', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./away/reshot')>();
  return { ...actual, replacePort: vi.fn(actual.replacePort) };
});

const project = { id: 'p1', name: 'Project', documents: [], createdAt: 1_700_000_000_000 } as unknown as LibraryProject;
const KEY = { projectId: 'p1', projectCreatedAt: 1_700_000_000_000 };
let databaseSeq = 0;
beforeEach(async () => {
  // A read left over from the last test can make the default handle after its reset; start from a fresh one.
  resetProjectRecordHandleForTests();
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  const database = new AutomationJobsDatabase({ databaseName: `hot-folder-panel-${++databaseSeq}`, indexedDb: new IDBFactory() });
  projectRecord(database);
  await database.list();
});

/**
 * Runs `open` and waits for what the panel reads once it opens: the saved looks, behind an import, and the folder's
 * tick, from the record. Counting ticks instead loses to a loaded machine. `looks: 'pending'` is for a read that
 * never answers.
 */
async function untilRead(open: () => void, looks: 'read' | 'pending' = 'read') {
  const reads = fake.read.mock.calls.length;
  await act(async () => { open(); });
  await waitFor(() => expect(fake.read.mock.calls.length).toBeGreaterThan(reads), { timeout: 10_000 });
  if (looks === 'read') await act(async () => {
    await Promise.allSettled(fake.read.mock.results.slice(reads).map(result => result.value as Promise<unknown>));
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  await waitFor(() => expect(document.querySelector('[role="dialog"] input[aria-busy="true"]')).toBeNull(), { timeout: 10_000 });
}
const press = (name: string) => () => { fireEvent.click(screen.getByRole('button', { name })); };

async function openPanel() {
  localStorage.clear();
  render(<HotFolderPanel project={project} />);
  await untilRead(press(COPY.launch));
}

const describedText = (element: HTMLElement): string =>
  (element.getAttribute('aria-describedby') ?? '').split(/\s+/u).filter(Boolean)
    .map(id => document.getElementById(id)?.textContent ?? '').join(' ');

afterEach(() => {
  cleanup(); fake.running = null; fake.switchOn.mockClear(); fake.pick.mockReset(); fake.recheck.mockClear();
  fake.consume.mockClear(); fake.whileReading = async () => undefined;
  fake.projects = []; fake.newIds = []; fake.submissionPolicies = [];
  stopWatchRuntimeForTests(); fake.libraryListeners.clear(); resetReshotsForTests();
  resetProjectRecordHandleForTests(); vi.unstubAllGlobals();
});

const runningConfig = { grantId: 'g1', grantName: 'Old', projectId: 'p1', methodId: 'look-1', outputSubfolder: 'Done' };
function runAs(status: unknown, config: Record<string, string> = runningConfig) {
  fake.running = { config, status: () => status, start: async () => undefined, pause: async () => undefined, recheck: fake.recheck };
}
const counts = { queued: 0, done: 0, failed: 0, notStarted: 0, removed: 0 };

/** Opens the panel from its header button; a caller naming the plain launch label opens whatever state the button shows. */
async function openRunningPanel(label: string, looks: 'read' | 'pending' = 'read') {
  localStorage.clear();
  render(<HotFolderPanel project={project} />);
  const trigger = document.querySelector<HTMLButtonElement>('[data-watch-folder-open]')!;
  if (label !== COPY.launch) expect(trigger.textContent).toBe(label);
  await untilRead(() => { fireEvent.click(trigger); }, looks);
}

describe('HotFolderPanel', () => {
  it('keeps Start Watching focusable and says to choose a folder first', async () => {
    await openPanel();
    const button = screen.getByRole('button', { name: COPY.start });
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(describedText(button)).toBe(COPY.chooseFolderFirst);
  });

  it('points the output field at its invalid message', async () => {
    await openPanel();
    const field = screen.getByLabelText(COPY.outputFolder);
    fireEvent.change(field, { target: { value: 'a/b' } });
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(describedText(field)).toBe(COPY.outputInvalid);
  });

  it('drops the old Saved Looks alert when the panel is reopened and the read works', async () => {
    fake.read.mockRejectedValueOnce(new Error('read failed'));
    await openPanel();
    expect(screen.getByText(COPY.looksUnavailable)).toBeTruthy();
    await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }); });
    await untilRead(press(COPY.launch));
    expect(screen.queryByText(COPY.looksUnavailable)).toBeNull();
    expect(screen.getByText('Clean White')).toBeTruthy();
  });

  it('says the watched folder in the damaged-record pause', () => {
    expect(COPY.paused('ledger-damaged', 'In', 'Done')).toMatch(/^The watched folder’s record /u);
  });

  it('offers Choose Folder… when the watched folder is gone and keeps the Look and output', async () => {
    runAs({ kind: 'paused', reason: 'gone', ...counts });
    fake.pick.mockResolvedValueOnce({ ok: true, value: { id: 'g2', name: 'New' } });
    await openRunningPanel(COPY.launch);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.chooseFolder })); });
    await vi.waitFor(() => expect(fake.switchOn).toHaveBeenCalledTimes(1));
    expect(fake.switchOn.mock.calls[0]?.[0]).toEqual({ ...runningConfig, grantId: 'g2', grantName: 'New' });
  });

  it('says when the new folder could not be opened', async () => {
    runAs({ kind: 'paused', reason: 'gone', ...counts });
    fake.pick.mockResolvedValueOnce({ ok: false, code: 'denied' });
    await openRunningPanel(COPY.launch);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.chooseFolder })); });
    expect(screen.getByRole('alert').textContent).toBe(COPY.pickFailed);
    expect(fake.switchOn).not.toHaveBeenCalled();
  });

  it.each([
    [{ kind: 'paused', reason: 'gone' }, 'Missing'],
    [{ kind: 'paused', reason: 'failed' }, 'Stopped'],
    [{ kind: 'paused', reason: 'person' }, 'Paused'],
    [{ kind: 'paused', reason: 'project-deleted' }, 'Paused'],
    [{ kind: 'watching' }, 'Watching'],
  ] as const)('names the state beside the folder: %o', async (status, label) => {
    runAs({ ...status, ...counts });
    await openRunningPanel(COPY.launch);
    expect(within(screen.getByRole('region', { name: 'Status' })).getByText(label)).toBeTruthy();
  });

  it('offers the picker when the folder can no longer be read, as after a lost permission', async () => {
    runAs({ kind: 'paused', reason: 'failed', ...counts });
    await openRunningPanel(COPY.launch);
    expect(screen.getByRole('dialog').textContent).toContain('Make sure GIMPshop can still open the folder, then resume or choose it again.');
    expect(screen.getByRole('button', { name: COPY.chooseFolder })).toBeTruthy();
  });

  it('says kept results wait too while the person has it paused', async () => {
    runAs({ kind: 'paused', reason: 'person', ...counts });
    await openRunningPanel(COPY.launch);
    expect(screen.getByRole('dialog').textContent).toContain('New photos in “Old”, and results you keep, wait until you resume.');
  });

  it('says why a folder is idle after its project was deleted and restored', async () => {
    const status = { kind: 'paused', reason: 'project-deleted', ...counts, waiting: 0, asking: 0 } as const;
    expect(hotFolderLaunchLabel(status)).toBe(COPY.launchPaused);
    runAs(status);
    await openRunningPanel(COPY.launchPaused);
    expect(screen.getByRole('dialog').textContent).toContain('Watching “Old” stopped when this project was deleted. Nothing is added, run or saved until you resume.');
    expect(screen.getByRole('button', { name: COPY.resume })).toBeTruthy();
  });

  it('does not offer the picker for other pauses', async () => {
    runAs({ kind: 'paused', reason: 'too-many', ...counts });
    await openRunningPanel(COPY.launch);
    expect(screen.queryByRole('button', { name: COPY.chooseFolder })).toBeNull();
    expect(screen.getByRole('button', { name: COPY.resume })).toBeTruthy();
  });

  it('never shows the Look id while saved Looks are loading', async () => {
    runAs({ kind: 'watching', ...counts }, { ...runningConfig, methodId: 'method-id-7f3a' });
    fake.read.mockImplementationOnce(() => new Promise(() => undefined));
    await openRunningPanel(COPY.launchWatching, 'pending');
    const popover = screen.getByRole('dialog');
    expect(popover.textContent).not.toContain('method-id-7f3a');
    expect(popover.textContent).not.toContain(COPY.watchingNoLook('Old'));
  });

  it('opens as an anchored popover: pop keyframe from the popover origin, never the centred-dialog one', async () => {
    runAs({ kind: 'watching', ...counts });
    await openRunningPanel(COPY.launchWatching);
    const cls = screen.getByRole('dialog').className;
    expect(cls).toContain('data-[state=open]:animate-pop-in');
    expect(cls).toContain('data-[state=closed]:animate-pop-out');
    expect(cls).toContain('origin-[var(--radix-popover-content-transform-origin)]');
    expect(cls).not.toContain('animate-dialog-in');
  });

  it('does not name another Look when the running Look is gone', async () => {
    runAs({ kind: 'watching', ...counts });
    fake.read.mockResolvedValueOnce({ methods: [{ methodId: 'look-2', name: 'Soft Shadow', versions: [{}] }] });
    await openRunningPanel(COPY.launchWatching);
    const popover = screen.getByRole('dialog');
    expect(popover.textContent).not.toContain('Soft Shadow');
    expect(popover.textContent).not.toContain('look-1');
    expect(popover.textContent).not.toContain(COPY.watchingNoLook('Old'));
  });

  it('names the Look that runs by itself once ticked, drops the bare watching sentence, and keeps the reason when paused', async () => {
    runAs({ kind: 'watching', ...counts });
    await setUnattended(KEY, await watchedFolderIdentity('g1'), true);
    await openRunningPanel(COPY.launchWatching);
    const text = screen.getByRole('dialog').textContent ?? '';
    expect(text).toContain(UNATTENDED_COPY.folderOn('Old', 'Clean White'));
    expect(text).not.toContain(COPY.watchingNoLook('Old'));
    expect((screen.getByRole('checkbox', { name: UNATTENDED_COPY.folderTick('Old') }) as HTMLInputElement).checked).toBe(true);
    cleanup();
    runAs({ kind: 'paused', reason: 'too-many', ...counts });
    await openRunningPanel(COPY.launch);
    expect(screen.getByRole('dialog').textContent).toContain(COPY.paused('too-many', 'Old', runningConfig.outputSubfolder));
  });

  it('draws Stop Watching as the footer danger ghost at the left', async () => {
    runAs({ kind: 'watching', ...counts });
    await openRunningPanel(COPY.launchWatching);
    expect(screen.getByRole('button', { name: COPY.stop }).className).toBe(`${DANGER_GHOST} ${DIALOG_ACTION_HEIGHT_CLASS} mr-auto`);
  });

  it('says what watching does above the setup form, with nothing folded away', async () => {
    await openPanel();
    const intro = screen.getByText('Photos in this folder, and any you put there later, are added to this project. Results you keep are saved in a folder inside it. Originals are never changed.');
    expect(Boolean(intro.compareDocumentPosition(screen.getByText(COPY.noFolder)) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(screen.getByText('Photos stay on this device. Nothing is uploaded.')).toBeTruthy();
    expect(document.querySelector('details')).toBeNull();
  });

  it('with a saved folder and nothing running, offers Start Watching and Remove Saved Folder', async () => {
    localStorage.clear();
    saveHotFolder(localStorage, { ...runningConfig, grantId: 'a'.repeat(32) });
    render(<HotFolderPanel project={project} />);
    await untilRead(press(COPY.launchNotWatched));
    expect(screen.getByText(COPY.notWatched('Old'))).toBeTruthy();
    expect(screen.queryByText(COPY.intro)).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.start }));
    expect(screen.queryByRole('button', { name: COPY.resume })).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.stop })).toBeNull();
    expect(screen.queryByText(COPY.noFolder)).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.removeSaved })); });
    expect(readSavedHotFolder(localStorage, 'p1')).toBeNull();
    expect(screen.getByText(COPY.noFolder)).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.removeSaved })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.chooseFolder }));
    expect(fake.switchOn).not.toHaveBeenCalled();
  });

  it('puts the unattended tick after the Look field while setting up', async () => {
    fake.pick.mockResolvedValueOnce({ ok: true, value: { id: 'g9', name: 'Drop In' } });
    await openPanel();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.chooseFolder })); });
    const tick = screen.getByRole('checkbox', { name: UNATTENDED_COPY.folderTick('Drop In') });
    const lookLabel = screen.getByText(COPY.look);
    expect(Boolean(lookLabel.compareDocumentPosition(tick) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  it('says what happens to the next photo when the folder is not ticked and nothing waits', async () => {
    runAs({ kind: 'watching', ...counts, waiting: 0 });
    await openRunningPanel(COPY.launchWatching);
    expect(await screen.findByText(UNATTENDED_COPY.folderOff('Old'))).toBeTruthy();
    expect(screen.queryByText(UNATTENDED_COPY.folderOn('Old', 'Clean White'))).toBeNull();
  });

  it('says when changed files wait for an answer', async () => {
    runAs({ kind: 'watching', ...counts, waiting: 0, asking: 2 });
    await openRunningPanel(COPY.launchWatching);
    expect(screen.getByText('2 changed files need your answer on the project page.')).toBeTruthy();
  });

  it('says photos wait for the person when the folder is not ticked', async () => {
    runAs({ kind: 'watching', ...counts, waiting: 3 });
    await openRunningPanel(COPY.launchWatching);
    const text = screen.getByRole('dialog').textContent ?? '';
    expect(text).toContain('3 new photos are in the project. The look hasn’t started on them by itself.');
    expect(text).not.toContain(UNATTENDED_COPY.folderOn('Old', 'Clean White'));
    expect((screen.getByRole('checkbox', { name: UNATTENDED_COPY.folderTick('Old') }) as HTMLInputElement).checked).toBe(false);
  });

  it('renders DialogIconTile header with subtitle and × close, avoids legacy popover chrome, and focuses Choose Folder', async () => {
    await openPanel();
    const dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(document.querySelector('[data-dialog-icon-tile="tool"]')).toBeTruthy();
    expect(dialog.className).toContain('bg-elevated');
    expect(dialog.className).not.toContain('bg-panel-raised');
    expect(screen.getByLabelText(COPY.outputFolder).className).not.toContain('bg-input');
    const closeButton = screen.getByRole('button', { name: 'Close watch folder dialog' });
    expect(document.activeElement).not.toBe(closeButton);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.chooseFolder }));
  });

  it('shows one empty state instead of a disabled form when no Looks are saved and focuses Close', async () => {
    fake.read.mockResolvedValueOnce({ methods: [] });
    await openPanel();
    expect(screen.getByText(COPY.noLooks)).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.start })).toBeNull();
    expect(screen.queryByLabelText(COPY.outputFolder)).toBeNull();
    const closeButton = screen.getByRole('button', { name: 'Close watch folder dialog' });
    expect(document.activeElement).not.toBe(closeButton);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
  });

  it('retries reading saved Looks from the read-error empty state', async () => {
    fake.read.mockRejectedValueOnce(new Error('read failed'));
    await openPanel();
    expect(screen.getByRole('alert').textContent).toContain(COPY.looksUnavailable);
    await untilRead(press('Try Again'));
    expect(screen.queryByText(COPY.looksUnavailable)).toBeNull();
    expect(screen.getByText('Clean White')).toBeTruthy();
  });

  it('renders the Photos stat row and warn header tile when paused', async () => {
    runAs({ kind: 'paused', reason: 'too-many', ...counts, queued: 3, done: 12, failed: 1 });
    await openRunningPanel(COPY.launch);
    expect(document.querySelector('[data-dialog-icon-tile="warn"]')).toBeTruthy();
    const activity = screen.getByRole('region', { name: 'Photos' });
    expect(activity.textContent).toContain('3');
    expect(activity.textContent).toContain('12');
    for (const label of ['Not saved yet', 'Kept and saved', 'Could not add']) expect(activity.textContent).toContain(label);
    expect(activity.textContent).toContain('3 not saved yet · 12 kept and saved · 1 could not be added');
    expect(activity.textContent).toContain('1');
  });

  it('says a photo that was added but whose look did not start apart from one that could not be added', async () => {
    runAs({ kind: 'watching', ...counts, queued: 3, notStarted: 2 });
    await openRunningPanel(COPY.launchWatching);
    const activity = screen.getByRole('region', { name: 'Photos' });
    expect(within(activity).getByText('Added, look did not start').parentElement?.textContent).toContain('2');
    expect(activity.textContent).toContain('3 not saved yet · 0 kept and saved · 2 added, look did not start');
    expect(activity.textContent).not.toMatch(/could not add|could not be added/iu);
  });

  it('claims neither a problem nor an empty folder when the person removed every photo', async () => {
    runAs({ kind: 'watching', ...counts, removed: 2 });
    await openRunningPanel(COPY.launchWatching);
    const activity = screen.getByRole('region', { name: 'Photos' });
    expect(activity.textContent).toContain('0 not saved yet · 0 kept and saved');
    expect(activity.textContent).not.toMatch(/could not|did not start/iu);
    expect(screen.queryByText(COPY.noPhotosYet)).toBeNull();
  });

  it('shows one quiet line instead of a row of zeros before the first photo', async () => {
    runAs({ kind: 'watching', ...counts });
    await openRunningPanel(COPY.launchWatching);
    expect(screen.getByText(COPY.noPhotosYet)).toBeTruthy();
    expect(screen.queryByText('Not saved yet')).toBeNull();
  });

  it.each(['gone', 'failed', 'ledger-damaged'])('does not claim there are no photos when the folder could not be read: %s', async (reason) => {
    runAs({ kind: 'paused', reason, ...counts });
    await openRunningPanel(COPY.launch);
    expect(screen.queryByText(COPY.noPhotosYet)).toBeNull();
    expect(screen.queryByRole('region', { name: 'Photos' })).toBeNull();
  });

  it('enables Start Watching once a folder is chosen and starts watching on click', async () => {
    fake.pick.mockResolvedValueOnce({ ok: true, value: { id: 'g9', name: 'Drop In' } });
    await openPanel();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.chooseFolder })); });
    const startButton = screen.getByRole('button', { name: COPY.start });
    expect(startButton.getAttribute('aria-disabled')).toBeNull();
    expect(startButton.getAttribute('aria-describedby')).toBeNull();
    await act(async () => { fireEvent.click(startButton); });
    await vi.waitFor(() => expect(fake.switchOn).toHaveBeenCalledTimes(1));
    expect(fake.switchOn.mock.calls[0]?.[0]).toMatchObject({
      grantId: 'g9',
      grantName: 'Drop In',
      projectId: 'p1',
      methodId: 'look-1',
    });
  });

  it('keeps useSyncExternalStore stable when status() allocates a fresh object per call', async () => {
    fake.running = {
      config: runningConfig,
      status: () => ({ kind: 'watching', ...counts, queued: 2, done: 5 }),
      start: async () => undefined,
      pause: async () => undefined,
    };
    await openRunningPanel(COPY.launchWatching);
    expect(screen.getByText('Watching')).toBeTruthy();
    const activity = screen.getByRole('region', { name: 'Photos' });
    expect(activity.textContent).toContain('2');
    expect(activity.textContent).toContain('5');
  });

  it('keeps folder picking working under React StrictMode remounts', async () => {
    localStorage.clear();
    fake.pick.mockResolvedValueOnce({ ok: true, value: { id: 'g10', name: 'Incoming Shoot' } });
    render(<StrictMode><HotFolderPanel project={project} /></StrictMode>);
    await untilRead(press(COPY.launch));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.chooseFolder })); });
    expect(screen.getByText('Incoming Shoot')).toBeTruthy();
  });
});

describe('HotFolderPanel one-click switch', () => {
  const pause = vi.fn(async () => undefined);
  const start = vi.fn(async () => undefined);
  const show = (status: unknown) => {
    localStorage.clear(); pause.mockClear(); start.mockClear();
    fake.running = { config: runningConfig, status: () => status, start, pause };
    render(<HotFolderPanel project={project} />);
  };

  it('pauses a watched folder from the header without opening the panel', async () => {
    show({ kind: 'watching', ...counts });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.pauseWatching })); });
    expect(pause).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each(['person', 'project-deleted'] as const)('resumes one paused with nothing to put right, and only on their click: %s', async (reason) => {
    show({ kind: 'paused', reason, ...counts });
    expect(start).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.resumeWatching })); });
    expect(start).toHaveBeenCalledTimes(1);
  });

  it.each(['gone', 'too-many', 'no-output-folder', 'ledger-damaged', 'failed'] as const)('offers no switch for a folder that stopped on its own: %s', (reason) => {
    show({ kind: 'paused', reason, ...counts });
    expect(screen.queryByRole('button', { name: COPY.resumeWatching })).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.pauseWatching })).toBeNull();
  });

  it('does not start the folder again on a second press of Pause', async () => {
    show({ kind: 'watching', ...counts });
    pause.mockImplementationOnce(async () => {
      fake.running = { config: runningConfig, status: () => ({ kind: 'paused', reason: 'person', ...counts }), start, pause };
    });
    cleanup();
    const view = render(<HotFolderPanel project={project} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.pauseWatching })); });
    view.rerender(<HotFolderPanel project={{ ...project }} />);
    const resume = screen.getByRole('button', { name: COPY.resumeWatching });
    fireEvent.click(resume);
    expect(start).not.toHaveBeenCalled();
    await waitFor(() => { expect(resume.getAttribute('aria-disabled')).toBeNull(); });
    fireEvent.click(resume);
    expect(start).toHaveBeenCalledTimes(1);
  });
});

const events = async (type: 'autonomy-set' | 'run-started') => (await projectRecord().readEventsOfType(KEY, type)).rows;

describe('HotFolderPanel tick', () => {
  it('writes nothing until the person ticks, then one row by the person', async () => {
    runAs({ kind: 'watching', ...counts });
    await openRunningPanel(COPY.launchWatching);
    expect(await events('autonomy-set')).toHaveLength(0);
    await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: UNATTENDED_COPY.folderTick('Old') })); });
    await vi.waitFor(async () => expect(await events('autonomy-set')).toHaveLength(1));
    expect((await events('autonomy-set'))[0]).toMatchObject({ actor: 'person', on: true, folderDigest: await watchedFolderIdentity('g1') });
    // Ticking starts the look on the photos already waiting.
    await vi.waitFor(() => expect(fake.recheck).toHaveBeenCalledTimes(1));
  });

  it('turns the earlier folder\'s tick off when the person watches another folder', async () => {
    runAs({ kind: 'paused', reason: 'gone', ...counts });
    await setUnattended(KEY, await watchedFolderIdentity('g1'), true);
    fake.pick.mockResolvedValueOnce({ ok: true, value: { id: 'g2', name: 'New' } });
    await openRunningPanel(COPY.launch);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.chooseFolder })); });
    await vi.waitFor(() => expect(fake.switchOn).toHaveBeenCalledTimes(1));
    const rows = await events('autonomy-set');
    expect(rows.at(-1)).toMatchObject({ actor: 'person', on: false, folderDigest: await watchedFolderIdentity('g1') });
  });
});

describe('a watched folder\'s run', () => {
  const ids = Array.from({ length: 20 }, (_, index) => `photo-${index}`);
  const submit = vi.fn(async (_submission: unknown) => ({ status: 'created', job: { id: 'job-1' } }));
  const deps = (grantId = 'g1') => hotFolderDeps({} as PlatformFoldersSection, 'p1', 'look-1', submit as never, grantId);
  beforeEach(() => {
    submit.mockClear();
    fake.projects = [{ ...project, documents: ids.map(id => ({ id })) }];
    fake.newIds = ids;
  });

  it('starts nothing for 20 arrivals without the tick', async () => {
    expect(await deps().runLook(ids, () => true)).toBe('not-turned-on');
    expect(submit).toHaveBeenCalledTimes(0);
    expect(await events('run-started')).toHaveLength(0);
  });

  it('starts nothing when only another folder is ticked', async () => {
    await setUnattended(KEY, await watchedFolderIdentity('g2'), true);
    expect(await deps().runLook(ids, () => true)).toBe('not-turned-on');
    expect(submit).toHaveBeenCalledTimes(0);
  });

  it('with the tick, submits the 20 once as device-only drafts and records the run and its limits', async () => {
    await setUnattended(KEY, await watchedFolderIdentity('g1'), true);
    expect(await deps().runLook(ids, () => true)).toBe('started');
    expect(submit).toHaveBeenCalledTimes(1);
    expect((submit.mock.calls[0]?.[0] as { ids: readonly string[] }).ids).toEqual(ids);
    expect(fake.submissionPolicies).toEqual([expect.objectContaining({ browserOnly: true, reviewDrafts: true })]);
    expect(await events('run-started')).toEqual([expect.objectContaining({ actor: 'run', jobId: 'job-1', startedBy: 'watch-folder', targetCount: 20, lookContentDigest: LOOK_DIGEST })]);
    const { row } = await projectRecord().readRunBinding('job-1');
    expect(row?.limits).toEqual({ startedBy: 'watch-folder', leavesDevice: false, spendCeilingMicros: 0 });
  });

  it('with the tick, a model check that fails starts nothing and the photos keep waiting', async () => {
    await setUnattended(KEY, await watchedFolderIdentity('g1'), true);
    vi.mocked(lookNeedsObjectModel).mockRejectedValueOnce(new Error('the method code did not load'));
    expect(await deps().runLook(ids, () => true)).toBe('not-turned-on');
    expect(submit).not.toHaveBeenCalled();
    expect(objectModelOnDevice).not.toHaveBeenCalled();
  });

  it('submits nothing when the person pauses while the photos are being read, and shows no failure', async () => {
    await setUnattended(KEY, await watchedFolderIdentity('g1'), true);
    let watching = true;
    fake.whileReading = async () => { watching = false; };
    expect(await deps().runLook(ids, () => watching)).toBe('not-turned-on');
    expect(submit).not.toHaveBeenCalled();
    expect(await events('run-started')).toHaveLength(0);
    expect(fake.consume).toHaveBeenCalledWith('p1', { state: 'stopped' });
  });

  it('starts nothing for a deleted project, or one deleted while the photos are being read, and shows no failure', async () => {
    await setUnattended(KEY, await watchedFolderIdentity('g1'), true);
    const [live] = fake.projects as Record<string, unknown>[];
    const port = deps();
    expect(port.projectDeleted()).toBe(false);
    fake.projects = [{ ...live, deletedAt: 1 }];
    expect(port.projectDeleted()).toBe(true);
    expect(await port.runLook(ids, () => true)).toBe('not-turned-on');
    expect(fake.submissionPolicies).toEqual([]);
    fake.projects = [live];
    fake.whileReading = async () => { fake.projects = [{ ...live, deletedAt: 1 }]; };
    expect(await port.runLook(ids, () => true)).toBe('not-turned-on');
    expect(submit).not.toHaveBeenCalled();
    expect(fake.consume).toHaveBeenCalledWith('p1', { state: 'stopped' });
    fake.projects = [];
    expect(port.projectDeleted()).toBe(true);
  });

  it('submits nothing when the person unticks while the photos are being read', async () => {
    await setUnattended(KEY, await watchedFolderIdentity('g1'), true);
    fake.whileReading = async () => { await setUnattended(KEY, await watchedFolderIdentity('g1'), false); };
    expect(await deps().runLook(ids, () => true)).toBe('not-turned-on');
    expect(submit).not.toHaveBeenCalled();
  });

  it('submits nothing when the look is deleted while the photos are being read', async () => {
    await setUnattended(KEY, await watchedFolderIdentity('g1'), true);
    fake.whileReading = async () => { fake.read.mockResolvedValueOnce({ methods: [] }); };
    expect(await deps().runLook(ids, () => true)).toBe('failed');
    expect(submit).not.toHaveBeenCalled();
  });

  it('runs only the photos without a result and answers started when none are new', async () => {
    await setUnattended(KEY, await watchedFolderIdentity('g1'), true);
    fake.newIds = ids.slice(0, 5);
    expect(await deps().runLook(ids, () => true)).toBe('started');
    expect((submit.mock.calls[0]?.[0] as { ids: readonly string[] }).ids).toEqual(ids.slice(0, 5));
    fake.newIds = [];
    submit.mockClear();
    expect(await deps().runLook(ids, () => true)).toBe('started');
    expect(submit).not.toHaveBeenCalled();
  });
});

describe('a watched folder\'s kept results', () => {
  it('a kept photo is collected once per library change with the popover open (the watch runtime owns it)', async () => {
    const collectKept = vi.fn(async () => undefined);
    const watching = { kind: 'watching', ...counts, waiting: 0, asking: 0 } as const;
    runAs(watching);
    fake.running!.collectKept = collectKept;
    await openRunningPanel(hotFolderLaunchLabel(watching));
    startWatchRuntime();
    for (const listener of [...fake.libraryListeners]) listener();
    expect(collectKept).toHaveBeenCalledTimes(1);
  });
});

describe('a watched folder\'s re-shot files and written files', () => {
  const deps = () => hotFolderDeps({} as PlatformFoldersSection, 'p1', 'look-1', vi.fn() as never, 'g1');
  beforeEach(() => {
    localStorage.clear();
    fake.projects = [{ ...project, documents: [{ id: 'photo-1', source: { kind: 'snapshot', tileDocumentId: 'tile-1', fidelity: 'editable' }, revisionAtAdd: 1 }] }];
  });

  it('asks about a re-shot file until the person answers, then gives that answer once', async () => {
    const file = { path: 'a.jpg', size: 4, modified: 7, documentId: 'photo-1' };
    const port = deps();
    expect(await port.reshot?.(file)).toBe('ask');
    expect(pendingReshots('p1')).toHaveLength(1);
    const recheck = vi.fn();
    answerReshot('p1', reshotKey(file), 'add', recheck);
    expect(await port.reshot?.(file)).toBe('add');
    expect(await port.reshot?.(file)).toBe('ask');
  });

  it('replaces through the re-shot replace port for this project', async () => {
    const replaced = { kind: 'added', documentId: 'photo-1', head: 'h' } as const;
    vi.mocked(replacePort).mockReturnValueOnce(async () => replaced);
    const file = new File(['x'], 'a.jpg');
    expect(await deps().replacePhoto?.('photo-1', file)).toEqual(replaced);
    expect(replacePort).toHaveBeenCalledWith({ id: 'p1' }, expect.any(Function));
  });

  it('remembers each written file for the page', () => {
    deps().onWritten?.({ path: 'a.jpg', documentId: 'photo-1', output: 'Done/a.png' });
    expect(savedFor('p1', ['photo-1'])).toEqual([expect.objectContaining({ documentId: 'photo-1', output: 'Done/a.png' })]);
  });

  it('batches a kept-file delivery through onWrittenBatch with one write per localStorage key', () => {
    fake.projects = [{
      ...project,
      documents: Array.from({ length: 5 }, (_, index) => ({
        id: `photo-${index}`, title: `p-${index}.jpg`, width: 1000, height: 1000, layerCount: 1, thumbnail: null,
        source: { kind: 'snapshot', tileDocumentId: `tile-${index}`, fidelity: 'editable' },
        addedAt: 1_700_000_000_000 + index, revisionAtAdd: 1,
      })),
    }];
    const setItem = vi.spyOn(localStorage, 'setItem');
    try {
      deps().onWrittenBatch?.(Array.from({ length: 5 }, (_, index) => ({
        path: `p-${index}.jpg`, documentId: `photo-${index}`, output: `Done/p-${index}.png`,
      })));
      expect(setItem.mock.calls.filter(([key]) => key === `${KEPT_FILES_KEY_PREFIX}p1`)).toHaveLength(1);
      expect(setItem.mock.calls.filter(([key]) => key === PROJECT_DELIVERY_LEDGER_KEY)).toHaveLength(1);
    } finally {
      setItem.mockRestore();
    }
    expect(savedFor('p1', ['photo-0', 'photo-4'])).toHaveLength(2);
  });

  it('keeps a photo kept again during the batch off the delivery record, but remembers its file', () => {
    fake.projects = [{
      ...project,
      documents: Array.from({ length: 2 }, (_, index) => ({
        id: `photo-${index}`, title: `p-${index}.jpg`, width: 1000, height: 1000, layerCount: 1, thumbnail: null,
        source: { kind: 'snapshot', tileDocumentId: `tile-${index}`, fidelity: 'editable' },
        addedAt: 1_700_000_000_000 + index, revisionAtAdd: 1,
      })),
    }];
    const port = deps();
    const head1 = port.photoHead('photo-1');
    expect(head1).not.toBeNull();
    port.onWrittenBatch?.([
      { path: 'p-0.jpg', documentId: 'photo-0', output: 'Done/p-0.png', head: 'an-earlier-head' },
      { path: 'p-1.jpg', documentId: 'photo-1', output: 'Done/p-1.png', head: head1 ?? undefined },
    ]);
    expect(savedFor('p1', ['photo-0', 'photo-1'])).toHaveLength(2);
    expect(Object.keys(readProjectDeliveryHeads('p1', project.createdAt)?.heads ?? {})).toEqual(['photo-1']);
  });

  describe('opened from the project ⋯ menu', () => {
    function renderWithMenu() {
      localStorage.clear();
      const menuTriggerRef = createRef<HTMLButtonElement>();
      const opener: ProjectMenuOpener = { openRef: { current: null }, menuTriggerRef };
      render(<><button ref={menuTriggerRef} type="button">Project options</button><HotFolderPanel opener={opener} project={project} /></>);
      return { opener, menu: screen.getByRole('button', { name: 'Project options' }) };
    }

    it('leaves the header while off, opens from the menu and hands focus back to ⋯', async () => {
      const { opener, menu } = renderWithMenu();
      expect(screen.queryByRole('button', { name: COPY.launch })).toBeNull();
      await act(async () => { opener.openRef.current?.(); });
      await act(async () => { await Promise.resolve(); });
      expect(screen.getByRole('dialog').textContent).toContain(COPY.title);
      await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }); });
      await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await vi.waitFor(() => expect(document.activeElement).toBe(menu));
    });

    it('after a restart, shows in the header that the saved folder is not watched, and starts nothing', () => {
      localStorage.clear();
      saveHotFolder(localStorage, { ...runningConfig, grantId: 'a'.repeat(32) });
      const opener: ProjectMenuOpener = { openRef: { current: null }, menuTriggerRef: createRef<HTMLButtonElement>() };
      render(<HotFolderPanel opener={opener} project={project} />);
      expect(screen.getByRole('button', { name: 'Folder Not Watched' })).toBeTruthy();
      expect(fake.switchOn).not.toHaveBeenCalled();
      localStorage.clear();
    });

    it.each([
      ['watching', { kind: 'watching', ...counts }, COPY.launchWatching],
      ['paused', { kind: 'paused', reason: 'person', ...counts }, 'Folder Paused'],
      ['missing', { kind: 'paused', reason: 'gone', ...counts }, 'Folder Missing'],
      ['stopped', { kind: 'paused', reason: 'too-many', ...counts }, 'Folder Stopped'],
    ] as const)('names the state on the header button while %s', async (_name, status, label) => {
      runAs(status);
      renderWithMenu();
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: label })); });
      await act(async () => { await Promise.resolve(); });
      expect(screen.getByRole('dialog').textContent).toContain(COPY.title);
    });
  });
});
