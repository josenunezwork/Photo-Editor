// @vitest-environment jsdom
import { StrictMode, createRef } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectRecord, resetProjectRecordHandleForTests } from '@/lib/automation/project/record/projectRecordHandle';
import type { LibraryProject } from '@/lib/library/types';
import { RUN_SCHEDULE_STORAGE_KEY, type ScheduledRun, type ScheduleInput } from '@/lib/automation/project/schedule/runSchedule';
import { lookNeedsObjectModel, objectModelOnDevice } from './away/objectModelAsk';
import { setUnattended } from './away/unattended';
import { scheduleIdentity } from './away/unattendedRun';
import { UNATTENDED_COPY } from './away/unattendedCopy';
import { SCHEDULE_RUN_COPY as COPY } from './scheduleRunCopy';
import type { ProjectMenuOpener } from './projectMenuOpener';
import { computeSchedulePreset, ScheduleRunDialog, startScheduledRun } from './ScheduleRunDialog';

const fake = vi.hoisted(() => ({
  scheduler: { schedule: vi.fn((_input: ScheduleInput) => ({ id: 'new-1' })), cancel: vi.fn() },
  looks: [{ methodId: 'look-1', name: 'Clean White', versions: [{}] }] as unknown[],
  failRead: false,
  /** The saved looks answer null: the record could not be read. */
  unreadable: false,
  unreadableIds: null as readonly string[] | null,
  busy: false,
  login: null as null | { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> },
  submit: vi.fn(async (_submission: unknown) => ({ status: 'created', job: { id: 'job-s' } })),
  projects: [] as unknown[],
  newIds: [] as string[],
  policies: [] as unknown[],
  controller: new AbortController(),
  consume: vi.fn(),
  /** Runs while the photos of a run are being read; `read` says one more photo was read. */
  whileReading: async (_read: () => void, _signal: AbortSignal): Promise<void> => undefined,
}));
vi.mock('@/lib/platform/host/platformHost', () => ({
  getPlatformHost: () => ({ background: { hold: vi.fn(), release: vi.fn() }, login: fake.login }),
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ submitProjectMethod: fake.submit }),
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
    return fake.unreadable ? null : { methods: fake.looks, ...(fake.unreadableIds ? { unreadableMethodIds: fake.unreadableIds } : {}) };
  },
  projectMethodRunSubmission: async (_project: unknown, _version: unknown, _proof: unknown, ids: readonly string[], _read: unknown, progress: (done: number) => void, policy: unknown, signal: AbortSignal) => {
    fake.policies.push(policy);
    await fake.whileReading(() => progress(1), signal);
    return { submission: { ids, policy }, unreadable: [] };
  },
  projectMethodRunStart: () => ({ state: 'reading', controller: fake.controller }),
  consumeProjectMethodRunStart: fake.consume,
  startProjectMethodRun: async (_projectId: string, _total: number, run: (progress: (done: number) => void, signal: AbortSignal) => Promise<{ jobId: string }>) => {
    if (fake.busy) return null;
    const controller = new AbortController();
    fake.controller = controller;
    try { return { state: 'submitted', ...await run(() => undefined, controller.signal) }; } catch { return { state: controller.signal.aborted ? 'stopped' : 'failed' }; }
  },
}));
vi.mock('@/ui/projects/catalogue-flow/useProjectLookAuthoring', () => ({ readSource: vi.fn() }));
vi.mock('@/lib/library/projectPhotoPrepStore', () => ({ readValidPhotoPreps: vi.fn() }));
vi.mock('@/lib/platform/fsAccess', () => ({ ensureReadPermission: vi.fn() }));
vi.mock('@/lib/automation/project/jobs/projectMethodCoverage', () => ({
  readProjectMethodCoverage: async () => new Map([['look-1', { kept: 0, prepared: 0, total: 0, newPhotoIds: fake.newIds }]]),
}));
const modelDownload = vi.hoisted(() => vi.fn());
vi.mock('@/ui/projects/away/objectModelAsk', () => ({
  lookNeedsObjectModel: vi.fn(async () => false), objectModelOnDevice: vi.fn(async () => false),
  useObjectModelAsk: () => ({ state: 'ask', offline: false, megabytes: 176, progress: null, failures: 0, ready: false, cancellable: false,
    download: modelDownload, withdraw: vi.fn() }),
}));
vi.mock('@/state/libraryStore', () => ({
  useLibraryStore: Object.assign(() => undefined, { getState: () => ({ projects: fake.projects }), subscribe: () => () => undefined }),
}));

const project = { id: 'p1', name: 'Project', documents: [], createdAt: 1_700_000_000_000 } as unknown as LibraryProject;
const KEY = { projectId: 'p1', projectCreatedAt: 1_700_000_000_000 };
const LOOK_DIGEST = 'a'.repeat(64);
const SAVED_LOOK = { methodId: 'look-1', name: 'Clean White', versions: [{ version: { contentDigest: LOOK_DIGEST, definition: {} }, proof: {}, stale: false }] };
let databaseSeq = 0;
const tickSchedule = async () => { await setUnattended(KEY, await scheduleIdentity(KEY), true); };
const untickSchedule = async () => { await setUnattended(KEY, await scheduleIdentity(KEY), false); };
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
const AT = new Date(2030, 0, 2, 9, 30).getTime();

async function openDialog() {
  render(<ScheduleRunDialog project={project} />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Schedule…|Scheduled/u })); });
  await act(async () => { await Promise.resolve(); });
  await settle();
}

function chooseCustomPreset() {
  fireEvent.click(screen.getByRole('radio', { name: new RegExp(COPY.presetCustom, 'u') }));
}

const describedText = (element: HTMLElement): string =>
  (element.getAttribute('aria-describedby') ?? '').split(/\s+/u).filter(Boolean)
    .map(id => document.getElementById(id)?.textContent ?? '').join(' ');

beforeEach(async () => {
  // A read left over from the last test can make the default handle after its reset; start from a fresh one.
  resetProjectRecordHandleForTests();
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  const database = new AutomationJobsDatabase({ databaseName: `schedule-run-${++databaseSeq}`, indexedDb: new IDBFactory() });
  projectRecord(database);
  await database.list();
  fake.submit.mockClear();
  fake.projects = [];
  fake.newIds = [];
  fake.policies = [];
  fake.consume.mockClear();
  fake.whileReading = async () => undefined;
  localStorage.clear();
  fake.scheduler.schedule.mockClear();
  fake.scheduler.cancel.mockClear();
  fake.looks = [{ methodId: 'look-1', name: 'Clean White', versions: [{}] }];
  fake.failRead = false;
  fake.unreadable = false;
  fake.unreadableIds = null;
  fake.busy = false;
  fake.login = null;
});
afterEach(() => { cleanup(); resetProjectRecordHandleForTests(); vi.unstubAllGlobals(); });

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
    await tickSchedule();
    await openDialog();
    chooseCustomPreset();
    fireEvent.change(screen.getByLabelText(COPY.when), { target: { value: '2001-01-01T09:00' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.schedule })); });
    expect(screen.getByText(COPY.timePast)).toBeTruthy();
    await closeAndReopen();
    expect(screen.queryByText(COPY.timePast)).toBeNull();
  });

  it('lists waiting runs first, puts the tick and its reason last, by the button, and says which photos a run takes', async () => {
    localStorage.setItem(RUN_SCHEDULE_STORAGE_KEY, JSON.stringify([
      { id: 'r1', projectId: 'p1', methodId: 'look-1', at: AT, runIfMissed: false, state: 'waiting' },
    ]));
    await openDialog();
    const scheduled = screen.getByRole('region', { name: COPY.scheduledHeading });
    const tick = screen.getByRole('checkbox', { name: UNATTENDED_COPY.scheduleTick });
    const reason = screen.getByText(UNATTENDED_COPY.scheduleTickFirst);
    const catchUp = screen.getByRole('checkbox', { name: COPY.catchUp });
    const before = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(scheduled, screen.getByText(COPY.look))).toBe(true);
    expect(before(tick, reason)).toBe(true);
    expect(before(catchUp, tick)).toBe(true);
    expect(screen.getByRole('group', { name: COPY.closedHeading }).contains(catchUp)).toBe(true);
    expect(reason.parentElement).toBe(tick.closest('[data-unattended-tick]')!.parentElement);
    expect(before(reason, screen.getByRole('button', { name: COPY.schedule }))).toBe(true);
    expect(scheduled.className).not.toContain('border-t');
    expect(COPY.subtitle('Shop')).toBe('Runs on photos that don’t have the look yet · Shop');
    const onDevice = screen.getByText('Photos stay on this device. Nothing is uploaded.');
    expect(onDevice.closest('details')).toBeNull();
    expect(before(screen.getByText(COPY.subtitle(project.name)), onDevice)).toBe(true);
  });

  it('keeps only runs still to come above the form and folds earlier ones away, newest first', async () => {
    const run = (id: string, state: string, day: number) => ({ id, projectId: 'p1', methodId: 'look-1', at: new Date(2030, 0, day, 9, 30).getTime(), runIfMissed: false, state });
    const stored = JSON.stringify([run('old', 'missed', 1), run('new', 'started', 3), run('next', 'waiting', 5)]);
    localStorage.setItem(RUN_SCHEDULE_STORAGE_KEY, stored);
    await openDialog();
    expect(screen.getByRole('region', { name: COPY.scheduledHeading }).querySelectorAll('li')).toHaveLength(1);
    const fold = screen.getByText('Earlier runs (2)').closest('details')!;
    expect(fold.open).toBe(false);
    expect([...fold.querySelectorAll('li')].map(row => row.textContent?.includes('Started'))).toEqual([true, false]);
    const request = vi.fn();
    window.addEventListener('gimpshop:open-automation-jobs', request, { once: true });
    const view = [...fold.querySelectorAll('button')];
    expect(view.map(button => button.textContent)).toEqual([COPY.viewInActivity]);
    await act(async () => { fireEvent.click(view[0]!); });
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ detail: { opener: 'recipe-history', projectId: 'p1' } }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(localStorage.getItem(RUN_SCHEDULE_STORAGE_KEY)).toBe(stored);
  });

  it('opens the earlier runs on its own when the latest one did not go', async () => {
    localStorage.setItem(RUN_SCHEDULE_STORAGE_KEY, JSON.stringify([
      { id: 'r1', projectId: 'p1', methodId: 'look-1', at: AT, runIfMissed: false, state: 'missed' },
    ]));
    await openDialog();
    expect(screen.getByText(COPY.earlierRuns(1)).closest('details')!.open).toBe(true);
    expect(screen.queryByRole('region', { name: COPY.scheduledHeading })).toBeNull();
  });

  it('says a run needs the app open, and never shows an internal id', async () => {
    localStorage.setItem(RUN_SCHEDULE_STORAGE_KEY, JSON.stringify([
      { id: 'sr-m4k2x-0-a81f3c', projectId: 'p1', methodId: 'look-1', at: AT, runIfMissed: false, state: 'waiting' },
    ]));
    await openDialog();
    expect(screen.getByRole('group', { name: COPY.closedHeading }).textContent).toContain('A run starts only while the app is open.');
    expect(screen.getByRole('dialog').textContent).not.toContain('sr-m4k2x');
  });

  it('shows no Scheduled section when nothing is scheduled', async () => {
    await openDialog();
    expect(screen.queryByRole('region', { name: COPY.scheduledHeading })).toBeNull();
    expect(screen.queryByText('Nothing is scheduled.')).toBeNull();
  });

  it('keeps Schedule Run unavailable until the box is ticked, and says why', async () => {
    await openDialog();
    const button = screen.getByRole('button', { name: COPY.schedule });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(describedText(button)).toBe(UNATTENDED_COPY.scheduleTickFirst);
    expect((screen.getByRole('checkbox', { name: UNATTENDED_COPY.scheduleTick }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(button);
    expect(fake.scheduler.schedule).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: UNATTENDED_COPY.scheduleTick })); });
    await vi.waitFor(() => expect(screen.getByRole('button', { name: COPY.schedule }).getAttribute('aria-disabled')).toBeNull());
    const rows = (await projectRecord().readEventsOfType(KEY, 'autonomy-set')).rows;
    expect(rows).toEqual([expect.objectContaining({ actor: 'person', on: true, folderDigest: await scheduleIdentity(KEY) })]);
  });

  it('enables Schedule Run with no reason once a Look, a time and the tick are set', async () => {
    await tickSchedule();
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
    expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.cancel }));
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

  it('schedules using the Tomorrow quick choice card and hides the custom input until Another Time is picked', async () => {
    await tickSchedule();
    await openDialog();
    expect(screen.queryByLabelText(COPY.when)).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: new RegExp(`^${COPY.presetTomorrow}(?! Night)`, 'u') }));
    fireEvent.click(screen.getByRole('button', { name: COPY.schedule }));
    expect(fake.scheduler.schedule).toHaveBeenCalledTimes(1);
    const call = fake.scheduler.schedule.mock.calls[0]?.[0];
    expect(call).toBeDefined();
    expect(call!.methodId).toBe('look-1');
    const scheduled = new Date(call!.at);
    expect(scheduled.getHours()).toBe(8);
    expect(scheduled.getMinutes()).toBe(0);
  });

  it.each([
    [21, 0, 'Tonight', 22],
    [23, 45, 'Tomorrow Night', 22],
  ])('at %i:%i the evening card reads "%s" with the time alone', async (hour, minute, label, at) => {
    vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 11, 15, hour, minute).getTime());
    try {
      await openDialog();
      const time = (h: number) => new Date(2026, 11, 15, h).toLocaleTimeString(undefined, { timeStyle: 'short' });
      expect(screen.getAllByRole('radio').map(card => card.textContent)).toEqual([
        `${label}${time(at)}`, `Tomorrow${time(8)}`, 'Another TimePick a day and time',
      ]);
    } finally {
      vi.mocked(Date.now).mockRestore();
    }
  });

  it('uses a Checkbox for openAtLogin and writes the setting on click', async () => {
    fake.login = {
      get: vi.fn(async () => ({ ok: true, value: { openAtLogin: false } })),
      set: vi.fn(async ({ openAtLogin }: { openAtLogin: boolean }) => ({ ok: true, value: { openAtLogin } })),
    };
    await openDialog();
    const loginSwitch = screen.getByRole('checkbox', { name: COPY.openAtLogin });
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
    const loginSwitch = screen.getByRole('checkbox', { name: COPY.openAtLogin }) as HTMLInputElement;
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

describe('a scheduled run', () => {
  const ids = ['kept-1', 'new-1', 'new-2', 'ready-1'];
  const entry: ScheduledRun = { id: 'r1', projectId: 'p1', methodId: 'look-1', at: AT, runIfMissed: false, state: 'starting' };
  beforeEach(async () => {
    fake.looks = [SAVED_LOOK];
    fake.projects = [{ ...project, documents: ids.map(id => ({ id })) }];
    fake.newIds = ['new-1', 'new-2'];
    // The dialog hands the scheduler the newest submit.
    await openDialog();
  });

  it('starts nothing without the tick and its row says how to let it run', async () => {
    expect(await startScheduledRun(entry)).toBe('not-turned-on');
    expect(fake.submit).not.toHaveBeenCalled();
    cleanup();
    localStorage.setItem(RUN_SCHEDULE_STORAGE_KEY, JSON.stringify([{ ...entry, state: 'not-started' }]));
    await openDialog();
    expect(screen.getByText(UNATTENDED_COPY.scheduleNotTurnedOn('Clean White'))).toBeTruthy();
  });

  it('with the tick, submits only photos without a result, as device-only drafts, and records the run', async () => {
    await tickSchedule();
    expect(await startScheduledRun(entry)).toBe('started');
    expect(fake.submit).toHaveBeenCalledTimes(1);
    const submitted = (fake.submit.mock.calls[0]?.[0] as { ids: readonly string[] }).ids;
    expect(submitted).toEqual(['new-1', 'new-2']);
    expect(submitted).not.toContain('kept-1');
    expect(fake.policies).toEqual([expect.objectContaining({ browserOnly: true, reviewDrafts: true })]);
    const started = (await projectRecord().readEventsOfType(KEY, 'run-started')).rows;
    expect(started).toEqual([expect.objectContaining({ actor: 'run', jobId: 'job-s', startedBy: 'schedule', targetCount: 2 })]);
    expect((await projectRecord().readRunBinding('job-s')).row?.limits).toEqual({ startedBy: 'schedule', leavesDevice: false, spendCeilingMicros: 0 });
  });

  it('submits nothing when the person unticks while the photos are being read, and shows no failure', async () => {
    await tickSchedule();
    fake.whileReading = untickSchedule;
    expect(await startScheduledRun(entry)).toBe('cancelled');
    expect(fake.submit).not.toHaveBeenCalled();
    expect((await projectRecord().readEventsOfType(KEY, 'run-started')).rows).toEqual([]);
    expect(fake.consume).toHaveBeenCalledWith('p1', { state: 'stopped' });
  });

  it('stops reading at the next photo once unticked, not only at the end', async () => {
    await tickSchedule();
    let stopped = false;
    fake.whileReading = async (read, signal) => {
      await untickSchedule();
      read();
      await vi.waitFor(() => expect(signal.aborted).toBe(true));
      stopped = true;
    };
    expect(await startScheduledRun(entry)).toBe('cancelled');
    expect(stopped).toBe(true);
    expect(fake.submit).not.toHaveBeenCalled();
  });

  it('cancels when unticked after the run came due but before its photos are read', async () => {
    await tickSchedule();
    vi.mocked(lookNeedsObjectModel).mockImplementationOnce(async () => { await untickSchedule(); return false; });
    expect(await startScheduledRun(entry)).toBe('cancelled');
    expect(fake.policies).toEqual([]);
    expect(fake.submit).not.toHaveBeenCalled();
  });

  it('starts nothing for a project in the trash, or one trashed while its photos are read', async () => {
    await tickSchedule();
    const [live] = fake.projects as { deletedAt?: number }[];
    fake.projects = [{ ...live, deletedAt: 1 }];
    expect(await startScheduledRun(entry)).toBe('project-deleted');
    expect(fake.policies).toEqual([]);
    fake.projects = [live];
    fake.whileReading = async () => { fake.projects = [{ ...live, deletedAt: 1 }]; };
    expect(await startScheduledRun(entry)).toBe('project-deleted');
    expect(fake.submit).not.toHaveBeenCalled();
  });

  it('a run already submitted carries on when the person unticks then', async () => {
    await tickSchedule();
    fake.submit.mockImplementationOnce(async () => { await untickSchedule(); return { status: 'created', job: { id: 'job-s' } }; });
    expect(await startScheduledRun(entry)).toBe('started');
    expect(fake.consume).not.toHaveBeenCalled();
    expect((await projectRecord().readEventsOfType(KEY, 'run-started')).rows).toHaveLength(1);
  });

  it('a tick that can no longer be read starts nothing and is a failure, not the person\'s choice', async () => {
    await tickSchedule();
    fake.whileReading = async () => { vi.spyOn(projectRecord(), 'readEventsOfType').mockRejectedValue(new Error('no read')); };
    expect(await startScheduledRun(entry)).toBe('setting-unreadable');
    expect(fake.submit).not.toHaveBeenCalled();
    expect(fake.consume).not.toHaveBeenCalled();
  });

  it('with the tick, a model check that fails starts nothing and never rejects', async () => {
    await tickSchedule();
    vi.mocked(lookNeedsObjectModel).mockRejectedValueOnce(new Error('the method code did not load'));
    expect(await startScheduledRun(entry)).toBe('model-not-on-device');
    expect(fake.submit).not.toHaveBeenCalled();
    expect(objectModelOnDevice).not.toHaveBeenCalled();
  });

  it('without the look model, starts nothing, and its row says why with one Download that waits for the click', async () => {
    await tickSchedule();
    vi.mocked(lookNeedsObjectModel).mockResolvedValue(true);
    expect(await startScheduledRun(entry)).toBe('model-not-on-device');
    expect(await startScheduledRun({ ...entry, id: 'r2' })).toBe('model-not-on-device');
    vi.mocked(lookNeedsObjectModel).mockResolvedValue(false);
    expect(fake.submit).not.toHaveBeenCalled();
    cleanup();
    localStorage.setItem(RUN_SCHEDULE_STORAGE_KEY, JSON.stringify([{ ...entry, state: 'not-started' }, { ...entry, id: 'r2', at: AT + 1, state: 'not-started' }]));
    await openDialog();
    expect(screen.getAllByText(UNATTENDED_COPY.scheduleNeedsModel('Clean White'))).toHaveLength(2);
    const download = await screen.findByRole('button', { name: 'Download' });
    expect(document.body.textContent).toContain('this look needs a one-time 176 MB download. It runs on this device.');
    expect(modelDownload).not.toHaveBeenCalled();
    fireEvent.click(download);
    expect(modelDownload).toHaveBeenCalledTimes(1);
  });

  it('with nothing new, starts nothing and its row says so', async () => {
    await tickSchedule();
    fake.newIds = [];
    expect(await startScheduledRun(entry)).toBe('nothing-new');
    expect(fake.submit).not.toHaveBeenCalled();
    cleanup();
    localStorage.setItem(RUN_SCHEDULE_STORAGE_KEY, JSON.stringify([{ ...entry, state: 'not-started' }]));
    await openDialog();
    expect(screen.getByText(UNATTENDED_COPY.scheduleNothingNew('Clean White'))).toBeTruthy();
  });

  it('names an unreadable tick when it comes due, and never says the box is off', async () => {
    await tickSchedule();
    vi.spyOn(projectRecord(), 'readEventsOfType').mockRejectedValue(new Error('no read'));
    expect(await startScheduledRun(entry)).toBe('setting-unreadable');
    cleanup();
    localStorage.setItem(RUN_SCHEDULE_STORAGE_KEY, JSON.stringify([{ ...entry, state: 'not-started' }]));
    await openDialog();
    expect(screen.queryByText(UNATTENDED_COPY.scheduleNotTurnedOn('Clean White'))).toBeNull();
  });

  it.each([
    ['the project is gone for good', 'project-deleted', () => { fake.projects = []; }],
    ['the saved looks cannot be read', 'project-unreadable', () => { fake.unreadable = true; }],
    ['a version of the look cannot be read', 'project-unreadable', () => { fake.looks = []; fake.unreadableIds = [SAVED_LOOK.methodId]; }],
    ['a version becomes unreadable while its photos are read', 'project-unreadable', () => { fake.whileReading = async () => { fake.looks = []; fake.unreadableIds = [SAVED_LOOK.methodId]; }; }],
    ['the look is no longer saved', 'look-missing', () => { fake.looks = []; }],
    ['the look is deleted while its photos are read', 'look-missing', () => { fake.whileReading = async () => { fake.looks = []; }; }],
    ['the look is from an earlier editor', 'look-outdated', () => { fake.looks = [{ ...SAVED_LOOK, versions: [{ ...SAVED_LOOK.versions[0], stale: true }] }]; }],
    ['another run is reading photos', 'busy', () => { fake.busy = true; }],
    ['the start itself fails', 'failed', () => { fake.submit.mockRejectedValueOnce(new Error('no')); }],
  ] as const)('answers its cause when %s', async (_when, cause, arrange) => {
    await tickSchedule();
    arrange();
    expect(await startScheduledRun(entry)).toBe(cause);
    if (cause === 'look-missing' || cause === 'project-unreadable') expect(fake.submit).not.toHaveBeenCalled();
  });

  it('says once that a scheduled run could not be read, beside the runs that could', async () => {
    cleanup();
    localStorage.setItem(RUN_SCHEDULE_STORAGE_KEY, JSON.stringify([{ ...entry, state: 'waiting', at: 1e300 }, { ...entry, state: 'started' }]));
    await openDialog();
    expect(screen.getAllByText(COPY.unreadableRuns(1))).toHaveLength(1);
    expect(screen.getByText(COPY.earlierRuns(1))).toBeTruthy();
  });

});

describe('opened from the project ⋯ menu', () => {
  function renderWithMenu() {
    const menuTriggerRef = createRef<HTMLButtonElement>();
    const opener: ProjectMenuOpener = { openRef: { current: null }, menuTriggerRef };
    render(<><button ref={menuTriggerRef} type="button">Project options</button><ScheduleRunDialog opener={opener} project={project} /></>);
    return { opener, menu: screen.getByRole('button', { name: 'Project options' }) };
  }

  it('leaves the header while nothing waits, opens from the menu and hands focus back to ⋯', async () => {
    const { opener, menu } = renderWithMenu();
    expect(screen.queryByRole('button', { name: COPY.launch })).toBeNull();
    await act(async () => { opener.openRef.current?.(); });
    await settle();
    expect(screen.getByRole('dialog').textContent).toContain(COPY.title);
    await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }); });
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(menu));
  });

  it('keeps the header button as Scheduled (n) while a run waits', async () => {
    const waiting: ScheduledRun = { id: 'r1', projectId: 'p1', methodId: 'look-1', at: AT, runIfMissed: false, state: 'waiting' };
    localStorage.setItem(RUN_SCHEDULE_STORAGE_KEY, JSON.stringify([waiting]));
    renderWithMenu();
    await settle();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.launchScheduled(1) })); });
    await settle();
    expect(screen.getByRole('dialog').textContent).toContain(COPY.title);
  });

  it('opens as an anchored popover: pop keyframe from the popover origin, never the centred-dialog one', async () => {
    const { opener } = renderWithMenu();
    await act(async () => { opener.openRef.current?.(); });
    await settle();
    const cls = screen.getByRole('dialog').className;
    expect(cls).toContain('data-[state=open]:animate-pop-in');
    expect(cls).toContain('data-[state=closed]:animate-pop-out');
    expect(cls).toContain('origin-[var(--radix-popover-content-transform-origin)]');
    expect(cls).not.toContain('animate-dialog-in');
  });
});
