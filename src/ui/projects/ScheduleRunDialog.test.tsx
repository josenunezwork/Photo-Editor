// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { RUN_SCHEDULE_STORAGE_KEY, type ScheduleInput } from '@/lib/automation/project/schedule/runSchedule';
import { SCHEDULE_RUN_COPY as COPY } from './scheduleRunCopy';
import { computeSchedulePreset, ScheduleRunDialog } from './ScheduleRunDialog';

const fake = vi.hoisted(() => ({
  scheduler: { schedule: vi.fn((_input: ScheduleInput) => ({ id: 'new-1' })), cancel: vi.fn() },
  looks: [{ methodId: 'look-1', name: 'Clean White', versions: [{}] }] as unknown[],
  failRead: false,
  login: null as null | { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> },
}));
vi.mock('@/lib/platform/host/platformHost', () => ({
  getPlatformHost: () => ({ background: { hold: vi.fn(), release: vi.fn() }, login: fake.login }),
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

function chooseCustomPreset() {
  fireEvent.click(screen.getByRole('radio', { name: new RegExp(COPY.presetCustom, 'u') }));
}

const describedText = (element: HTMLElement): string =>
  (element.getAttribute('aria-describedby') ?? '').split(/\s+/u).filter(Boolean)
    .map(id => document.getElementById(id)?.textContent ?? '').join(' ');

beforeEach(() => {
  localStorage.clear();
  fake.scheduler.schedule.mockClear();
  fake.scheduler.cancel.mockClear();
  fake.looks = [{ methodId: 'look-1', name: 'Clean White', versions: [{}] }];
  fake.failRead = false;
  fake.login = null;
});
afterEach(() => { cleanup(); });

describe('ScheduleRunDialog', () => {
  it('keeps Schedule Run focusable and says why when the time is empty', async () => {
    await openDialog();
    chooseCustomPreset();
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
    expect(button.className).not.toContain('text-danger');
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
    chooseCustomPreset();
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

  it('renders DialogIconTile header with × close and places initial focus on the Look field, never ×', async () => {
    await openDialog();
    expect(document.querySelector('[data-dialog-icon-tile="tool"]')).toBeTruthy();
    const closeButton = screen.getByRole('button', { name: COPY.close });
    expect(document.activeElement).not.toBe(closeButton);
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: COPY.look }));
  });

  it('shows one empty state instead of a disabled form when no Looks are saved and focuses the primary button', async () => {
    fake.looks = [];
    await openDialog();
    expect(screen.getByText(COPY.noLooks)).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.schedule })).toBeNull();
    expect(screen.queryByText(COPY.chooseLook)).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: COPY.whenHeading })).toBeNull();
    const closeButton = screen.getByRole('button', { name: COPY.close });
    expect(document.activeElement).not.toBe(closeButton);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.done }));
  });

  it('still shows and cancels existing scheduled runs when no Looks are saved, without leaking raw methodId', async () => {
    fake.looks = [];
    localStorage.setItem(RUN_SCHEDULE_STORAGE_KEY, JSON.stringify([
      { id: 'r-orphan', projectId: 'p1', methodId: 'method-uuid-9999', at: AT, runIfMissed: false, state: 'waiting' },
    ]));
    await openDialog();
    expect(screen.queryByText(/method-uuid-9999/u)).toBeNull();
    const when = new Date(AT).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    const cancelBtn = screen.getByRole('button', { name: `Cancel the ${COPY.savedLookFallback} run at ${when}` });
    fireEvent.click(cancelBtn);
    expect(fake.scheduler.cancel).toHaveBeenCalledWith('r-orphan');
  });

  it('schedules using the Tomorrow quick choice card and hides the custom input until Custom… is picked', async () => {
    await openDialog();
    expect(screen.queryByLabelText(COPY.when)).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: new RegExp(COPY.presetTomorrow, 'u') }));
    fireEvent.click(screen.getByRole('button', { name: COPY.schedule }));
    expect(fake.scheduler.schedule).toHaveBeenCalledTimes(1);
    const call = fake.scheduler.schedule.mock.calls[0]?.[0];
    expect(call).toBeDefined();
    expect(call!.methodId).toBe('look-1');
    const scheduled = new Date(call!.at);
    expect(scheduled.getHours()).toBe(8);
    expect(scheduled.getMinutes()).toBe(0);
  });

  it('uses a kit Switch for openAtLogin and writes the setting on click', async () => {
    fake.login = {
      get: vi.fn(async () => ({ ok: true, value: { openAtLogin: false } })),
      set: vi.fn(async ({ openAtLogin }: { openAtLogin: boolean }) => ({ ok: true, value: { openAtLogin } })),
    };
    await openDialog();
    const loginSwitch = screen.getByRole('switch', { name: COPY.openAtLogin });
    await act(async () => { fireEvent.click(loginSwitch); });
    expect(fake.login.set).toHaveBeenCalledWith({ openAtLogin: true });
  });

  it('applies async openAtLogin results under React StrictMode remounts', async () => {
    fake.login = {
      get: vi.fn(async () => ({ ok: true, value: { openAtLogin: false } })),
      set: vi.fn()
        .mockResolvedValueOnce({ ok: true, value: { openAtLogin: true } })
        .mockResolvedValueOnce({ ok: false }),
    };
    render(<StrictMode><ScheduleRunDialog project={project} /></StrictMode>);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Schedule…|Scheduled/u })); });
    await act(async () => { await Promise.resolve(); });
    const loginSwitch = screen.getByRole('switch', { name: COPY.openAtLogin }) as HTMLInputElement;
    expect(loginSwitch.checked).toBe(false);

    await act(async () => { fireEvent.click(loginSwitch); });
    expect(fake.login.set).toHaveBeenCalledWith({ openAtLogin: true });
    expect(loginSwitch.checked).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();

    await act(async () => { fireEvent.click(loginSwitch); });
    expect(fake.login.set).toHaveBeenLastCalledWith({ openAtLogin: false });
    expect(loginSwitch.checked).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain(COPY.openAtLoginFailed);
  });

  it('keeps Tonight preset strictly in the future even late at night', () => {
    const late = new Date(2026, 11, 15, 22, 10, 0, 0).getTime();
    const latePreset = computeSchedulePreset('tonight', late);
    expect(latePreset.at).toBeGreaterThan(late);
    expect(latePreset.isNextDay).toBe(false);

    const midnightApproach = new Date(2026, 11, 15, 23, 45, 0, 0).getTime();
    const nextDayPreset = computeSchedulePreset('tonight', midnightApproach);
    expect(nextDayPreset.at).toBeGreaterThan(midnightApproach);
    expect(nextDayPreset.isNextDay).toBe(true);
  });
});
