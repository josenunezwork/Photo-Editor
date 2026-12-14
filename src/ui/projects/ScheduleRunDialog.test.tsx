// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { RUN_SCHEDULE_STORAGE_KEY } from '@/lib/automation/project/schedule/runSchedule';
import { SCHEDULE_RUN_COPY as COPY } from './scheduleRunCopy';
import { ScheduleRunDialog } from './ScheduleRunDialog';

const fake = vi.hoisted(() => ({
  scheduler: { schedule: vi.fn(() => null), cancel: vi.fn() },
  looks: [{ methodId: 'look-1', name: 'Clean White', versions: [{}] }] as unknown[],
  failRead: false,
}));
vi.mock('@/lib/platform/host/platformHost', () => ({
  getPlatformHost: () => ({ background: { hold: vi.fn(), release: vi.fn() }, login: null }),
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ submitProjectMethod: vi.fn() }),
}));
vi.mock('@/lib/platform/scheduledRunNotice', () => ({
  createScheduledRunNotifier: () => () => undefined,
  scheduledRunNoticeEnvironment: () => ({}),
}));
vi.mock('@/lib/automation/project/schedule/runSchedule', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/automation/project/schedule/runSchedule')>()),
  ensureRunScheduler: () => fake.scheduler,
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', () => ({
  readSavedProjectMethods: async () => {
    if (fake.failRead) throw new Error('read failed');
    return { methods: fake.looks };
  },
}));

const project = { id: 'p1', name: 'Project', documents: [] } as unknown as LibraryProject;
const AT = new Date(2030, 0, 2, 9, 30).getTime();

async function openDialog() {
  render(<ScheduleRunDialog project={project} />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Schedule…|Scheduled/u })); });
  await act(async () => { await Promise.resolve(); });
}

const describedText = (element: HTMLElement): string =>
  (element.getAttribute('aria-describedby') ?? '').split(/\s+/u).filter(Boolean)
    .map(id => document.getElementById(id)?.textContent ?? '').join(' ');

beforeEach(() => {
  localStorage.clear();
  fake.scheduler.schedule.mockClear();
  fake.scheduler.cancel.mockClear();
  fake.failRead = false;
});
afterEach(() => { cleanup(); });

describe('ScheduleRunDialog', () => {
  it('keeps Schedule Run focusable and says why when the time is empty', async () => {
    await openDialog();
    const time = screen.getByLabelText(COPY.when);
    fireEvent.change(time, { target: { value: '' } });
    const button = screen.getByRole('button', { name: COPY.schedule });
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(describedText(button)).toBe(COPY.timeInvalid);
    expect(time.getAttribute('aria-invalid')).toBe('true');
    expect(describedText(time)).toBe(COPY.timeInvalid);
    fireEvent.click(button);
    expect(fake.scheduler.schedule).not.toHaveBeenCalled();
  });

  it('names a waiting row\'s button after its Look and time', async () => {
    localStorage.setItem(RUN_SCHEDULE_STORAGE_KEY, JSON.stringify([
      { id: 'r1', projectId: 'p1', methodId: 'look-1', at: AT, runIfMissed: false, state: 'waiting' },
    ]));
    await openDialog();
    const when = new Date(AT).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    const button = screen.getByRole('button', { name: `Cancel the Clean White run at ${when}` });
    expect(button.textContent).toBe(COPY.cancelRun);
    fireEvent.click(button);
    expect(fake.scheduler.cancel).toHaveBeenCalledWith('r1');
  });

  async function closeAndReopen() {
    await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Schedule…|Scheduled/u })); });
    await act(async () => { await Promise.resolve(); });
  }

  it('drops the old Saved Looks alert when the dialog is reopened and the read works', async () => {
    fake.failRead = true;
    await openDialog();
    expect(screen.getByText(COPY.looksUnavailable)).toBeTruthy();
    fake.failRead = false;
    await closeAndReopen();
    expect(screen.queryByText(COPY.looksUnavailable)).toBeNull();
    expect(screen.getByText('Clean White')).toBeTruthy();
  });

  it('drops the past-time message when the dialog is closed and reopened', async () => {
    await openDialog();
    fireEvent.change(screen.getByLabelText(COPY.when), { target: { value: '2001-01-01T09:00' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.schedule })); });
    expect(screen.getByText(COPY.timePast)).toBeTruthy();
    await closeAndReopen();
    expect(screen.queryByText(COPY.timePast)).toBeNull();
  });

  it('enables Schedule Run with no reason once a Look and a time are set', async () => {
    await openDialog();
    const button = screen.getByRole('button', { name: COPY.schedule });
    expect(button.getAttribute('aria-disabled')).toBeNull();
    expect(button.getAttribute('aria-describedby')).toBeNull();
  });
});
