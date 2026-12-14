// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { HOT_FOLDER_COPY as COPY } from './hotFolderCopy';
import { HotFolderPanel } from './HotFolderPanel';

const fake = vi.hoisted(() => ({
  pick: vi.fn(),
  read: vi.fn(async () => ({ methods: [{ methodId: 'look-1', name: 'Clean White', versions: [{}] }] })) as unknown as ReturnType<typeof vi.fn>,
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
  runningHotFolder: () => null,
  switchOnHotFolder: vi.fn(),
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

afterEach(() => { cleanup(); });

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
});
