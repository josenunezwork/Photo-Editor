// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { HOT_FOLDER_COPY as COPY } from './hotFolderCopy';
import { HotFolderPanel } from './HotFolderPanel';

const fake = vi.hoisted(() => ({
  pick: vi.fn(),
  read: vi.fn(async () => ({ methods: [{ methodId: 'look-1', name: 'Clean White', versions: [{}] }] })) as unknown as ReturnType<typeof vi.fn>,
  /** The running hot folder the panel sees; null means off. */
  running: null as null | { config: Record<string, string>; status: () => unknown; start: () => Promise<void>; pause: () => Promise<void> },
  switchOn: vi.fn(async (_config: unknown) => undefined),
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
  switchOnHotFolder: fake.switchOn,
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', () => ({
  readSavedProjectMethods: () => fake.read(),
}));

const project = { id: 'p1', name: 'Project', documents: [] } as unknown as LibraryProject;

async function openPanel() {
  localStorage.clear();
  render(<HotFolderPanel project={project} />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.launch })); });
  await act(async () => { await Promise.resolve(); });
}

const describedText = (element: HTMLElement): string =>
  (element.getAttribute('aria-describedby') ?? '').split(/\s+/u).filter(Boolean)
    .map(id => document.getElementById(id)?.textContent ?? '').join(' ');

afterEach(() => { cleanup(); fake.running = null; fake.switchOn.mockClear(); fake.pick.mockReset(); });

const runningConfig = { grantId: 'g1', grantName: 'Old', projectId: 'p1', methodId: 'look-1', outputSubfolder: 'Done' };
function runAs(status: unknown, config: Record<string, string> = runningConfig) {
  fake.running = { config, status: () => status, start: async () => undefined, pause: async () => undefined };
}
const counts = { queued: 0, done: 0, failed: 0 };

async function openRunningPanel(label: string) {
  localStorage.clear();
  render(<HotFolderPanel project={project} />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: label })); });
  await act(async () => { await Promise.resolve(); });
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
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.launch })); });
    await act(async () => { await Promise.resolve(); });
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
    expect(fake.switchOn).toHaveBeenCalledTimes(1);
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

  it('does not offer the picker for other pauses', async () => {
    runAs({ kind: 'paused', reason: 'too-many', ...counts });
    await openRunningPanel(COPY.launch);
    expect(screen.queryByRole('button', { name: COPY.chooseFolder })).toBeNull();
    expect(screen.getByRole('button', { name: COPY.resume })).toBeTruthy();
  });

  it('never shows the Look id while saved Looks are loading', async () => {
    runAs({ kind: 'watching', ...counts }, { ...runningConfig, methodId: 'method-id-7f3a' });
    fake.read.mockImplementationOnce(() => new Promise(() => undefined));
    await openRunningPanel(COPY.launchWatching);
    const popover = screen.getByRole('dialog');
    expect(popover.textContent).not.toContain('method-id-7f3a');
    expect(popover.textContent).toContain(COPY.watchingNoLook('Old'));
  });

  it('does not name another Look when the running Look is gone', async () => {
    runAs({ kind: 'watching', ...counts });
    fake.read.mockResolvedValueOnce({ methods: [{ methodId: 'look-2', name: 'Soft Shadow', versions: [{}] }] });
    await openRunningPanel(COPY.launchWatching);
    const popover = screen.getByRole('dialog');
    expect(popover.textContent).not.toContain('Soft Shadow');
    expect(popover.textContent).not.toContain('look-1');
    expect(popover.textContent).toContain(COPY.watchingNoLook('Old'));
  });

  it('names the running Look once saved Looks are read', async () => {
    runAs({ kind: 'watching', ...counts });
    await openRunningPanel(COPY.launchWatching);
    expect(screen.getByRole('dialog').textContent).toContain(COPY.watching('Old', 'Clean White'));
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

  it('shows one empty state instead of a disabled form when no Looks are saved and focuses Done', async () => {
    fake.read.mockResolvedValueOnce({ methods: [] });
    await openPanel();
    expect(screen.getByText(COPY.noLooks)).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.start })).toBeNull();
    expect(screen.queryByLabelText(COPY.outputFolder)).toBeNull();
    const closeButton = screen.getByRole('button', { name: 'Close watch folder dialog' });
    expect(document.activeElement).not.toBe(closeButton);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Done' }));
  });

  it('retries reading saved Looks from the read-error empty state', async () => {
    fake.read.mockRejectedValueOnce(new Error('read failed'));
    await openPanel();
    expect(screen.getByRole('alert').textContent).toContain(COPY.looksUnavailable);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try Again' })); });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByText(COPY.looksUnavailable)).toBeNull();
    expect(screen.getByText('Clean White')).toBeTruthy();
  });

  it('renders the Activity stat row and warn header tile when paused', async () => {
    runAs({ kind: 'paused', reason: 'too-many', queued: 3, done: 12, failed: 1 });
    await openRunningPanel(COPY.launch);
    expect(document.querySelector('[data-dialog-icon-tile="warn"]')).toBeTruthy();
    const activity = screen.getByRole('region', { name: 'Activity' });
    expect(activity.textContent).toContain('3');
    expect(activity.textContent).toContain('12');
    expect(activity.textContent).toContain('1');
  });

  it('enables Start Watching once a folder is chosen and starts watching on click', async () => {
    fake.pick.mockResolvedValueOnce({ ok: true, value: { id: 'g9', name: 'Drop In' } });
    await openPanel();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.chooseFolder })); });
    const startButton = screen.getByRole('button', { name: COPY.start });
    expect(startButton.getAttribute('aria-disabled')).toBeNull();
    expect(startButton.getAttribute('aria-describedby')).toBeNull();
    await act(async () => { fireEvent.click(startButton); });
    expect(fake.switchOn).toHaveBeenCalledTimes(1);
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
      status: () => ({ kind: 'watching', queued: 2, done: 5, failed: 0 }),
      start: async () => undefined,
      pause: async () => undefined,
    };
    await openRunningPanel(COPY.launchWatching);
    expect(screen.getByText('Watching')).toBeTruthy();
    const activity = screen.getByRole('region', { name: 'Activity' });
    expect(activity.textContent).toContain('2');
    expect(activity.textContent).toContain('5');
  });

  it('keeps folder picking working under React StrictMode remounts', async () => {
    localStorage.clear();
    fake.pick.mockResolvedValueOnce({ ok: true, value: { id: 'g10', name: 'Incoming Shoot' } });
    render(<StrictMode><HotFolderPanel project={project} /></StrictMode>);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.launch })); });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.chooseFolder })); });
    expect(screen.getByText('Incoming Shoot')).toBeTruthy();
  });
});
