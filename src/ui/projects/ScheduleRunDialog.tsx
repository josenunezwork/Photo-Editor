import { WaitRows } from '@/ui/primitives/Waiting';
import { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { Calendar, Moon, Sunrise, TriangleAlert, X } from 'lucide-react';
import { CalendarClock } from '@/ui/icons/moreIcons';
import { publishedAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import {
  ensureRunScheduler,
  parseLocalDateTime,
  readRunSchedule,
  unreadableScheduledRuns,
  RUN_SCHEDULE_STORAGE_KEY,
  subscribeRunSchedule,
  type RunScheduler,
  type ScheduledRun,
  type ScheduledRunNotStartedCause,
  type ScheduledRunStartResult,
  type ScheduledRunState,
} from '@/lib/automation/project/schedule/runSchedule';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import type { LibraryProject } from '@/lib/library/types';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { createScheduledRunNotifier, scheduledRunNoticeEnvironment } from '@/lib/platform/scheduledRunNotice';
import { useLibraryStore } from '@/state/libraryStore';
import { Checkbox, IconButton, Select } from '@/ui/primitives';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_HEADER_RICH_CLASS,
  DIALOG_PINNED_FOOTER_CLASS,
  DIALOG_RICH_TITLE_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_SUBTITLE_CLASS,
} from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails, DialogEmptyState, DialogIconTile } from '@/ui/primitives/dialogParts';
import { DialogChoiceCards, type DialogChoice } from '@/ui/primitives/dialogChoiceParts';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { GHOST } from './projectButtonStyles';
import type { ProjectMenuOpener } from './projectMenuOpener';
import { useProjectMenuOpener } from './useProjectMenuOpener';
import { SCHEDULE_RUN_COPY as COPY } from './scheduleRunCopy';
import { scheduleIdentity, readUnattendedTick, bindUnattendedRun, unattendedStart } from './away/unattendedRun';
import { UNATTENDED_COPY } from './away/unattendedCopy';
import { UnattendedTick, useUnattendedTick } from './away/UnattendedTick';
import { clockTimeText, exactTimeText } from '@/lib/shell/timeFormat';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';

// The project page's "Schedule a run" (desktop app only). A person picks a saved Look and a time; the app starts
// the run then, with the same device-only policy as a watched folder. A scheduled run is one nobody started: it needs
// the person's tick for this project's schedule and takes only photos without the look. The app shell starts the
// scheduler (`ScheduledRunsSeat`), so a run starts on any screen. Nothing renders without the shell's background section.

export type SchedulePreset = 'tonight' | 'tomorrow' | 'custom';

const ObjectModelAsk = retryableSurface(async () => ({ default: (await import('./away/ObjectModelAskLine')).ObjectModelAsk }), 'Look model', 'inline');

const PRESET_BUFFER_MS = 5 * 60_000;
const SUBMIT_REASON_CLASS =
  'aria-disabled:hover:ring-0 aria-disabled:active:scale-100';
const ROW_CARD_CLASS = 'flex flex-col divide-y divide-hairline rounded-floating bg-control-fill py-0.5';

const storage = (): Storage | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };
const currentProject = (projectId: string): LibraryProject | null => useLibraryStore.getState().projects.find(p => p.id === projectId) ?? null;

/** Why a schedule entry did not start, for its row. In memory only: after a relaunch the row says what the state says. */
const refusals = new Map<string, ScheduledRunNotStartedCause>();
const projectKey = (project: LibraryProject) => ({ projectId: project.id, projectCreatedAt: project.createdAt });

/**
 * A run nobody started never starts the look model's download: a look that needs it runs only once it is here. A
 * check that fails (its code did not load) reads as not ready, so nothing starts and the photos keep waiting.
 */
async function lookModelReady(definition: GeneralImageMethodDefinition): Promise<boolean> {
  try {
    const { lookNeedsObjectModel, objectModelOnDevice } = await import('./away/objectModelAsk');
    return !(await lookNeedsObjectModel(definition)) || await objectModelOnDevice();
  } catch {
    return false;
  }
}

/** Photos of the project with no result for this look version, or null when that cannot be read (nothing starts). */
async function photosWithoutLook(project: LibraryProject, methodId: string, contentDigest: string): Promise<ReadonlySet<string> | null> {
  try {
    const [{ readProjectMethodCoverage }, { automationJobsDatabase }] = await Promise.all([
      import('@/lib/automation/project/jobs/projectMethodCoverage'),
      import('@/lib/automation/project/jobs/database'),
    ]);
    const coverage = await readProjectMethodCoverage(project, [{ methodId, contentDigest }], automationJobsDatabase);
    return new Set(coverage.get(methodId)?.newPhotoIds ?? []);
  } catch {
    return null;
  }
}

/**
 * The existing Look run entry on the project's photos without the look, after the unattended gate; loaded on first use.
 * Taking the tick away before the run is submitted cancels it: reading the photos can take minutes.
 */
export async function startScheduledRun(entry: ScheduledRun): Promise<ScheduledRunStartResult> {
  const submit = publishedAutomationJobCoordinator()?.submitProjectMethod;
  const due = currentProject(entry.projectId);
  // Its record is there but this version cannot read it: not deleted.
  if (!due && useLibraryStore.getState().closedProjects.some(closed => closed.id === entry.projectId && !closed.inTrash)) return 'project-unreadable';
  if (!due || due.deletedAt !== undefined) return 'project-deleted';
  // Some of its photos cannot be read: nothing may write to this project, so an unattended run leaves it alone.
  if (due.unreadablePhotos?.length) return 'project-unreadable';
  if (!submit) return 'failed';
  const identity = await scheduleIdentity(projectKey(due));
  const tick = () => readUnattendedTick(projectKey(due), identity);
  const wasOn = await tick() === 'on';
  const [{ readSavedProjectMethods, projectMethodRunSubmission, startProjectMethodRun, projectMethodRunStart, consumeProjectMethodRunStart }, { readSource }, { readValidPhotoPreps }] = await Promise.all([
    import('@/ui/projects/project-methods-lazy/projectMethodFlow'),
    import('@/ui/projects/catalogue-flow/useProjectLookAuthoring'),
    import('@/lib/library/projectPhotoPrepStore'),
  ]);
  const project = currentProject(entry.projectId);
  const saved = await readSavedProjectMethods(entry.projectId);
  const latest = saved?.methods.find(method => method.methodId === entry.methodId)?.versions.at(-1);
  if (!project || project.createdAt !== due.createdAt || project.deletedAt !== undefined) return 'project-deleted';
  if (!saved) return 'project-unreadable';
  if (!latest) return saved.unreadableMethodIds?.includes(entry.methodId) ? 'project-unreadable' : 'look-missing';
  if (latest.stale) return 'look-outdated';
  const newIds = await photosWithoutLook(project, entry.methodId, latest.version.contentDigest);
  if (!newIds) return 'project-unreadable';
  const gate = await unattendedStart({
    project: projectKey(project), startedBy: 'schedule', identity,
    targets: project.documents.map(ref => ref.id), newTargets: newIds, modelOnDevice: await lookModelReady(latest.version.definition),
  });
  if (!gate.ok) {
    const { why } = gate;
    // The gate answers an unreadable tick as one that is off, or as refused; only the tick itself tells them apart.
    const now = why === 'not-turned-on' || why === 'refused' ? await tick() : 'on';
    if (why === 'not-turned-on' && wasOn && now === 'off') return 'cancelled';
    const cause = now === 'unreadable' ? 'setting-unreadable' : why === 'refused' ? 'failed' : why;
    refusals.set(entry.id, cause);
    return cause;
  }
  refusals.delete(entry.id);
  const ids = gate.targets;
  // Device only: a schedule approves nothing, so a Look that would need a paid or cloud step is not started.
  let withdrawn = false;
  let cause: ScheduledRunNotStartedCause = 'failed';
  const outcome = await startProjectMethodRun(entry.projectId, ids.length, async (progress, signal) => {
    // This run's own controller, taken now: a check that ends late must never stop a later run of the project.
    const reading = projectMethodRunStart(entry.projectId);
    const withdraw = () => { withdrawn = true; if (reading?.state === 'reading') reading.controller.abort(); };
    let checking = false;
    const checkTick = async () => {
      if (checking) return;
      checking = true;
      if (await tick() === 'off') withdraw();
      checking = false;
    };
    const { submission, unreadable } = await projectMethodRunSubmission(project, latest.version, latest.proof, ids, readSource, (done) => { progress(done); void checkTick(); }, {
      browserOnly: true,
      reviewDrafts: true,
      ...(latest.markLearningDocumentIds?.length ? { markLearningDocumentIds: latest.markLearningDocumentIds } : {}),
      ...(latest.provedWithLearnedMarks ? { provedWithLearnedMarks: true } : {}),
    }, signal, readValidPhotoPreps, ensureReadPermission);
    const now = await tick();
    if (now === 'off') withdraw();
    signal.throwIfAborted();
    if (now !== 'on') { cause = 'setting-unreadable'; throw new Error('The tick could not be read.'); }
    // Moved to the trash, or removed, while its photos were read.
    const still = currentProject(entry.projectId);
    if (still?.createdAt !== due.createdAt || still.deletedAt !== undefined) { cause = 'project-deleted'; throw new Error('The project is gone.'); }
    // The look, too, may have been deleted meanwhile.
    const looks = await readSavedProjectMethods(entry.projectId);
    if (!looks || looks.unreadableMethodIds?.includes(entry.methodId)) { cause = 'project-unreadable'; throw new Error('The looks could not be read.'); }
    if (!looks.methods.some(method => method.methodId === entry.methodId)) { cause = 'look-missing'; throw new Error('The look is gone.'); }
    const result = await submit(submission);
    if (result.status === 'conflict') throw new Error('conflict');
    return { jobId: result.job.id, unreadable };
  });
  // Stopped by the person, here or with the run's own Stop: not a failure. The page shows nothing for a run they unticked.
  if (outcome?.state === 'stopped') {
    if (withdrawn) consumeProjectMethodRunStart(entry.projectId, outcome);
    return 'cancelled';
  }
  if (outcome?.state === 'submitted') {
    await bindUnattendedRun({
      project: projectKey(project), jobId: outcome.jobId, lookMethodId: entry.methodId, lookContentDigest: latest.version.contentDigest,
      limits: gate.limits, targetCount: ids.length,
    });
  }
  return outcome === null ? 'busy' : outcome.state === 'submitted' ? 'started' : cause;
}

/** The row's line for an entry that did not start because of the gate; null otherwise. */
function refusalLine(entry: ScheduledRun, look: string): string | null {
  if (entry.state !== 'not-started') return null;
  const why = refusals.get(entry.id);
  return why === 'not-turned-on' ? UNATTENDED_COPY.scheduleNotTurnedOn(look) : why === 'nothing-new' ? UNATTENDED_COPY.scheduleNothingNew(look)
    : why === 'model-not-on-device' ? UNATTENDED_COPY.scheduleNeedsModel(look) : null;
}

/** Pages of one browser share the schedule, so only one of them looks at the clock at a time. */
async function onlyInThisTab(work: () => Promise<void>): Promise<void> {
  const locks = globalThis.navigator?.locks;
  if (!locks) return work();
  try {
    await locks.request(`${RUN_SCHEDULE_STORAGE_KEY}:lock`, { ifAvailable: true }, lock => (lock ? work() : undefined));
  } catch { /* Refused: nothing starts now, and the next tick asks again. */ }
}

/** The app's scheduler, started on the first call; null without the shell's background section (every browser). */
export function realScheduler(): RunScheduler | null {
  const host = getPlatformHost();
  const background = host.background;
  if (!background) return null;
  // Told once per entry when it starts, does not start or is missed, and only while the person is away.
  const showNotice = createScheduledRunNotifier(scheduledRunNoticeEnvironment(host));
  return ensureRunScheduler({
    storage: storage(),
    now: () => Date.now(),
    setTimer: (callback, ms) => setTimeout(callback, ms),
    clearTimer: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
    exclusive: onlyInThisTab,
    start: startScheduledRun,
    onOutcome: (entry, state, cause) => { showNotice(entry, state, cause); },
    async hold() {
      const reply = await background.hold({});
      if (!reply.ok) return null;
      const { id } = reply.value;
      let released = false;
      return () => { if (!released) { released = true; void background.release({ id }); } };
    },
    onWake: (listener) => {
      const onVisible = () => { if (document.visibilityState === 'visible') listener(); };
      window.addEventListener('focus', listener);
      document.addEventListener('visibilitychange', onVisible);
      return () => { window.removeEventListener('focus', listener); document.removeEventListener('visibilitychange', onVisible); };
    },
  });
}

const useSchedule = (projectId: string): readonly ScheduledRun[] => {
  const raw = useSyncExternalStore(subscribeRunSchedule, () => storage()?.getItem(RUN_SCHEDULE_STORAGE_KEY) ?? '', () => '');
  // The raw text is the snapshot (a stable string); the entries are parsed from it.
  return raw === '' ? EMPTY : readRunSchedule({ getItem: () => raw, setItem: () => undefined }).filter(entry => entry.projectId === projectId);
};
const EMPTY: readonly ScheduledRun[] = [];
const useUnreadableRuns = (projectId: string): number => unreadableScheduledRuns(
  useSyncExternalStore(subscribeRunSchedule, () => storage()?.getItem(RUN_SCHEDULE_STORAGE_KEY) ?? '', () => ''), projectId);

/** Computes a strictly-future wall-clock instant for the quick schedule choices. */
export function computeSchedulePreset(preset: Exclude<SchedulePreset, 'custom'>, now: number): {
  readonly at: number;
  readonly isNextDay: boolean;
} {
  const base = new Date(now);
  if (preset === 'tomorrow') {
    const morning = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, 8, 0, 0, 0);
    return { at: morning.getTime(), isNextDay: true };
  }
  const tenPm = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 22, 0, 0, 0);
  if (tenPm.getTime() > now + PRESET_BUFFER_MS) {
    return { at: tenPm.getTime(), isNextDay: false };
  }
  const lateEvening = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 23, 30, 0, 0);
  if (lateEvening.getTime() > now + PRESET_BUFFER_MS) {
    return { at: lateEvening.getTime(), isNextDay: false };
  }
  const nextEvening = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, 22, 0, 0, 0);
  return { at: nextEvening.getTime(), isNextDay: true };
}

/** Renders nothing unless the desktop shell can keep the Mac awake for a run (it is not offered in a browser). */
export function ScheduleRunDialog({ project, opener }: { readonly project: LibraryProject; readonly opener?: ProjectMenuOpener }) {
  const host = getPlatformHost();
  return host.background ? <ScheduleRunDialogBody opener={opener} project={project} /> : null;
}

const toLocalInput = (at: number): string => {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function statePillClass(state: ScheduledRunState): string {
  switch (state) {
    case 'waiting':
    case 'starting':
      return 'bg-accent-surface text-primary';
    case 'started':
      return 'bg-success-surface text-success';
    default:
      return 'bg-warn-surface text-warn';
  }
}

function findEnabledLooksLauncher(): HTMLButtonElement | null {
  try {
    return document.querySelector<HTMLButtonElement>('[data-project-methods-open="true"]:not([aria-disabled="true"])');
  } catch {
    return null;
  }
}

function ScheduleRunDialogBody({ project, opener }: { readonly project: LibraryProject; readonly opener: ProjectMenuOpener | undefined }) {
  const login = getPlatformHost().login;
  const entries = useSchedule(project.id);
  const unreadableRuns = useUnreadableRuns(project.id);
  const [open, setOpen] = useState(false);
  const menuOpener = useProjectMenuOpener(opener, setOpen);
  const [looks, setLooks] = useState<readonly { value: string; label: string }[] | null>(null);
  const [readError, setReadError] = useState(false);
  const [loadNonce, setLoadNonce] = useState(0);
  const [methodId, setMethodId] = useState('');
  const [preset, setPreset] = useState<SchedulePreset>('tonight');
  const [openedAt, setOpenedAt] = useState(() => Date.now());
  const [when, setWhen] = useState(() => toLocalInput(computeSchedulePreset('tonight', Date.now()).at));
  const [catchUp, setCatchUp] = useState(false);
  const [openAtLogin, setOpenAtLogin] = useState<boolean | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [canOpenLooks, setCanOpenLooks] = useState(false);
  const live = useRef(true);
  const popoverContentRef = useRef<HTMLDivElement | null>(null);
  const lookTriggerRef = useRef<HTMLButtonElement | null>(null);
  const customInputRef = useRef<HTMLInputElement | null>(null);
  const submitButtonRef = useRef<HTMLButtonElement | null>(null);
  const emptyPrimaryRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  const subtitleId = useId();
  const reasonId = useId();
  const closedId = useId();
  const scheduleKeyOf = useCallback(() => scheduleIdentity(projectKey(project)), [project]);
  const tick = useUnattendedTick(projectKey(project), open ? 'schedule' : null, scheduleKeyOf);

  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const now = Date.now();
    setOpenedAt(now);
    setPreset('tonight');
    setWhen(toLocalInput(computeSchedulePreset('tonight', now).at));
    setMessage(null);
    setReadError(false);
    setCanOpenLooks(findEnabledLooksLauncher() !== null);
    void import('@/ui/projects/project-methods-lazy/projectMethodFlow')
      .then(({ readSavedProjectMethods }) => readSavedProjectMethods(project.id))
      .then((list) => {
        if (cancelled) return;
        if (!list) { setReadError(true); setLooks([]); return; }
        const options = list.methods.filter(method => method.versions.length > 0).map(method => ({ value: method.methodId, label: method.name }));
        setReadError(!options.length && Boolean(list.unreadableMethodIds));
        setMessage(null);
        setLooks(options);
        setMethodId(current => (options.some(option => option.value === current) ? current : options[0]?.value ?? ''));
      }, () => { if (!cancelled) { setReadError(true); setLooks([]); } });
    void login?.get({}).then((reply) => { if (!cancelled && reply.ok) setOpenAtLogin(reply.value.openAtLogin); });
    return () => { cancelled = true; };
  }, [open, project.id, login, loadNonce]);

  const focusInitialTarget = useCallback(() => {
    if (looks && looks.length > 0) {
      (lookTriggerRef.current ?? submitButtonRef.current)?.focus();
      return;
    }
    if (looks && looks.length === 0) {
      (emptyPrimaryRef.current ?? popoverContentRef.current)?.focus();
      return;
    }
    // While saved Looks are still loading, keep focus on the popover surface — never on ×.
    popoverContentRef.current?.focus();
  }, [looks]);

  // Once saved Looks finish loading, hand focus from the container to the primary field or button without stealing user focus.
  useEffect(() => {
    if (!open || looks === null) return;
    const surface = popoverContentRef.current;
    if (!surface) return;
    const active = surface.ownerDocument.activeElement;
    const focusedCloseButton = Boolean(
      active instanceof HTMLButtonElement && active.getAttribute('aria-label') === COPY.close,
    );
    if (!active || active === surface.ownerDocument.body || active === surface || focusedCloseButton) {
      focusInitialTarget();
    }
  }, [open, looks, focusInitialTarget]);

  const tonightPreset = useMemo(() => computeSchedulePreset('tonight', openedAt), [openedAt]);
  const tomorrowPreset = useMemo(() => computeSchedulePreset('tomorrow', openedAt), [openedAt]);

  const timingChoices: readonly DialogChoice<SchedulePreset>[] = useMemo(() => [
    {
      value: 'tonight',
      label: tonightPreset.isNextDay ? COPY.presetTomorrowNight : COPY.presetTonight,
      hint: clockTimeText(tonightPreset.at),
      icon: Moon,
    },
    {
      value: 'tomorrow',
      label: COPY.presetTomorrow,
      hint: clockTimeText(tomorrowPreset.at),
      icon: Sunrise,
    },
    {
      value: 'custom',
      label: COPY.presetCustom,
      hint: COPY.presetCustomHint,
      icon: Calendar,
    },
  ], [tonightPreset, tomorrowPreset]);

  const selectPreset = (next: SchedulePreset) => {
    setPreset(next);
    setMessage(null);
    if (next === 'tonight') {
      setWhen(toLocalInput(computeSchedulePreset('tonight', Date.now()).at));
    } else if (next === 'tomorrow') {
      setWhen(toLocalInput(computeSchedulePreset('tomorrow', Date.now()).at));
    } else {
      // Focus the custom datetime field right after it mounts.
      queueMicrotask(() => { customInputRef.current?.focus(); });
    }
  };

  // Never leak raw internal methodId values into the main list if a Look was removed or is still loading.
  const lookName = (id: string) => looks?.find(look => look.value === id)?.label ?? COPY.savedLookFallback;
  const at = parseLocalDateTime(when);
  const waiting = entries.filter(entry => entry.state === 'waiting').length;
  // Opened from ⋯, the header button shows only while a run waits, with today's "Scheduled (n)".
  const headerShown = !opener || waiting > 0;
  const canSchedule = looks !== null && looks.length > 0;
  // Why Schedule Run cannot go yet; shown under the field and tied via aria-describedby so the button stays focusable.
  const blocked = !methodId ? COPY.chooseLook : at === null ? COPY.timeInvalid : tick.on !== true ? UNATTENDED_COPY.scheduleTickFirst : null;

  const submit = () => {
    if (!canSchedule || blocked || at === null) return;
    setMessage(null);
    if (at <= Date.now()) { setMessage(COPY.timePast); return; }
    const scheduler = realScheduler();
    const saved = scheduler?.schedule({ projectId: project.id, methodId, at, runIfMissed: catchUp }) ?? null;
    if (!saved) setMessage(COPY.saveFailed);
  };

  const toggleLogin = (next: boolean) => {
    // Only this switch, a person's click, writes the system setting.
    void login?.set({ openAtLogin: next }).then((reply) => {
      if (!live.current) return;
      if (reply.ok) { setOpenAtLogin(reply.value.openAtLogin); setMessage(reply.value.openAtLogin === next ? null : COPY.openAtLoginFailed); }
      else setMessage(COPY.openAtLoginFailed);
    });
  };

  const handleOpenLooks = () => {
    setOpen(false);
    findEnabledLooksLauncher()?.click();
  };

  // Only runs still to come stay above the form; everything else waits in the fold-out, newest first.
  const upcoming = entries.filter(entry => entry.state === 'waiting' || entry.state === 'starting');
  const earlier = entries.filter(entry => !upcoming.includes(entry)).sort((a, b) => b.at - a.at);

  // One question for the model however many runs stopped for it: under the newest.
  const modelAskEntry = earlier.find(entry => entry.state === 'not-started' && refusals.get(entry.id) === 'model-not-on-device')?.id;

  const viewInActivity = () => {
    setOpen(false);
    // The same request as Project Activity… in ⋯; focus comes back to the project's options from there.
    window.dispatchEvent(new CustomEvent('gimpshop:open-automation-jobs', { detail: { opener: 'recipe-history', projectId: project.id } }));
  };

  const runRow = (entry: ScheduledRun) => {
    const resolvedName = lookName(entry.methodId);
    const formattedWhen = exactTimeText(entry.at);
    const refusal = refusalLine(entry, resolvedName);
    return (
      <li className="flex min-h-9 items-center justify-between gap-2 px-3 py-2" key={entry.id}>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium leading-5 text-primary">{resolvedName}</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] tabular-nums text-secondary">{formattedWhen}</span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 ${statePillClass(entry.state)}`}>
              {COPY.state(entry.state)}
            </span>
          </div>
          {refusal ? <p className="mt-0.5 text-[11px] leading-4 text-secondary">{refusal}</p> : null}
          {entry.id === modelAskEntry ? <Suspense fallback={<div className="min-h-7" />}><ObjectModelAsk quiet /></Suspense> : null}
        </div>
        {entry.state === 'waiting' ? (
          <button
            aria-label={COPY.cancelRunLabel(resolvedName, formattedWhen)}
            className={GHOST}
            onClick={() => { realScheduler()?.cancel(entry.id); }}
            type="button"
          >
            {COPY.cancelRun}
          </button>
        ) : entry.state === 'started' ? (
          // Only a run that started has anything in Activity.
          <button
            aria-label={COPY.viewInActivityLabel(resolvedName, formattedWhen)}
            className={GHOST}
            onClick={viewInActivity}
            type="button"
          >
            {COPY.viewInActivity}
          </button>
        ) : null}
      </li>
    );
  };

  const scheduledSection = upcoming.length > 0 ? (
    <section aria-label={COPY.scheduledHeading} className="space-y-2 border-b border-hairline pb-3">
      <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.scheduledHeading}</h3>
      <ul aria-label={COPY.scheduledHeading} className={ROW_CARD_CLASS}>{upcoming.map(runRow)}</ul>
    </section>
  ) : null;

  const unreadableNotice = unreadableRuns > 0
    ? <p className="text-[12px] leading-5 text-primary" role="status">{COPY.unreadableRuns(unreadableRuns)}</p> : null;

  // Open on its own only when the latest run did not go, so the reason is not hidden behind a click.
  const earlierSection = earlier[0] ? (
    <DialogDetails defaultOpen={earlier[0].state !== 'started'} summary={COPY.earlierRuns(earlier.length)}>
      <ul aria-label={COPY.earlierRuns(earlier.length)} className={ROW_CARD_CLASS}>{earlier.map(runRow)}</ul>
    </DialogDetails>
  ) : null;

  return (
    <Popover.Root open={open} onOpenChange={menuOpener.onOpenChange}>
      {headerShown ? <Popover.Trigger asChild>
        <button aria-label={waiting > 0 ? COPY.launchScheduled(waiting) : COPY.launch} className={GHOST} type="button">
          <CalendarClock aria-hidden="true" className="h-3.5 w-3.5" />
          {waiting > 0 ? COPY.launchScheduled(waiting) : COPY.launch}
        </button>
      </Popover.Trigger> : <Popover.Anchor virtualRef={opener?.menuTriggerRef} />}
      <Popover.Portal>
        <Popover.Content
          align="end"
          aria-describedby={subtitleId}
          aria-labelledby={titleId}
          onCloseAutoFocus={event => menuOpener.onCloseAutoFocus(event, headerShown)}
          className="z-dialog flex max-h-[min(680px,var(--radix-popover-content-available-height))] w-[min(420px,calc(100vw-24px))] flex-col overflow-hidden rounded-dialog bg-elevated text-primary [box-shadow:var(--shadow-dialog)] outline-none origin-[var(--radix-popover-content-transform-origin)] data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            focusInitialTarget();
          }}
          ref={popoverContentRef}
          sideOffset={6}
          collisionPadding={8}
          tabIndex={-1}
        >
          <div className={DIALOG_HEADER_RICH_CLASS}>
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <DialogIconTile icon={CalendarClock} tone="tool" />
              <div className="flex min-w-0 flex-1 flex-col">
                <h2 className={DIALOG_RICH_TITLE_CLASS} id={titleId}>{COPY.title}</h2>
                <p className={DIALOG_SUBTITLE_CLASS} id={subtitleId}>
                  {COPY.subtitle(project.name)}
                </p>
                <p className={DIALOG_SUBTITLE_CLASS}>{COPY.onDevice}</p>
              </div>
            </div>
            <Popover.Close asChild>
              <IconButton
                className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                label={COPY.close}
                size="sm"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </IconButton>
            </Popover.Close>
          </div>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4 pt-1">
            {looks === null ? (
              <WaitRows local className="py-2" name="your saved Looks" rows={3} status={COPY.loadingLooks} />
            ) : !canSchedule ? (
              <>
                {scheduledSection}
                {unreadableNotice}
                {readError ? (
                  <div role="alert">
                    <DialogEmptyState icon={TriangleAlert} message={COPY.looksUnavailable} />
                  </div>
                ) : (
                  <DialogEmptyState spot="looks" message={COPY.noLooks} />
                )}
                {earlierSection}
              </>
            ) : (
              <>
                {scheduledSection}
                {unreadableNotice}
                <div className="space-y-1.5">
                  <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.look}</span>
                  <Select
                    className="h-8 w-full text-[13px]"
                    label={COPY.look}
                    onChange={(next) => { setMethodId(next); setMessage(null); }}
                    options={[...looks]}
                    triggerRef={lookTriggerRef}
                    value={methodId}
                  />
                </div>

                <DialogChoiceCards
                  choices={timingChoices}
                  label={COPY.whenHeading}
                  onChange={selectPreset}
                  value={preset}
                />

                {preset === 'custom' ? (
                  <label className="block space-y-1.5">
                    <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.when}</span>
                    <input
                      aria-describedby={at === null && blocked === COPY.timeInvalid ? reasonId : undefined}
                      aria-invalid={at === null ? true : undefined}
                      className={TEXT_FIELD_CLASS.dialog + ' tabular-nums [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-60 hover:[&::-webkit-calendar-picker-indicator]:opacity-100'}
                      onChange={(event) => {
                        setWhen(event.currentTarget.value);
                        setMessage(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          submit();
                        }
                      }}
                      ref={customInputRef}
                      type="datetime-local"
                      value={when}
                    />
                    {blocked === COPY.timeInvalid ? (
                      <p className="text-[11px] leading-4 text-ai-error-raised" id={reasonId}>{blocked}</p>
                    ) : null}
                  </label>
                ) : null}

                <div aria-labelledby={closedId} className="flex flex-col gap-1.5" role="group">
                  <span className={DIALOG_SECTION_LABEL_CLASS} id={closedId}>{COPY.closedHeading}</span>
                  <p className="text-[12px] leading-4 text-secondary">{COPY.mustBeOpen}</p>
                  <Checkbox
                    checked={catchUp}
                    label={COPY.catchUp}
                    onChange={event => setCatchUp(event.currentTarget.checked)}
                  />
                  {login && openAtLogin !== null ? (
                    <Checkbox
                      checked={openAtLogin}
                      label={COPY.openAtLogin}
                      onChange={event => toggleLogin(event.currentTarget.checked)}
                    />
                  ) : null}
                </div>

                {earlierSection}

                {/* The permission sits last, next to the button it unlocks. */}
                <div className="flex flex-col gap-1.5 rounded-floating bg-control-fill px-3 py-2.5">
                  <UnattendedTick
                    busy={tick.busy}
                    failed={tick.failed ?? false}
                    folderName=""
                    on={tick.on}
                    onChange={tick.onChange}
                    variant="schedule"
                  />
                  {blocked && blocked !== COPY.timeInvalid ? (
                    <p className="text-[11px] leading-4 text-muted" id={reasonId}>{blocked}</p>
                  ) : null}
                </div>

                {message ? (
                  <div className="flex items-start gap-2 rounded-floating bg-danger-surface px-3 py-2 text-[12px] leading-4 text-primary" role="alert">
                    <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" strokeWidth={2} />
                    <span>{message}</span>
                  </div>
                ) : null}
              </>
            )}
          </div>

          <div className={DIALOG_PINNED_FOOTER_CLASS}>
            {looks === null ? (
              <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => setOpen(false)} type="button">
                {COPY.cancel}
              </button>
            ) : !canSchedule ? (
              readError ? (
                <>
                  <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => setOpen(false)} type="button">
                    {COPY.cancel}
                  </button>
                  <button
                    className={DIALOG_SUBMIT_BUTTON_CLASS}
                    onClick={() => { setLooks(null); setLoadNonce(n => n + 1); }}
                    ref={emptyPrimaryRef}
                    type="button"
                  >
                    {COPY.retry}
                  </button>
                </>
              ) : canOpenLooks ? (
                <>
                  <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => setOpen(false)} type="button">
                    {COPY.cancel}
                  </button>
                  <button
                    className={DIALOG_SUBMIT_BUTTON_CLASS}
                    onClick={handleOpenLooks}
                    ref={emptyPrimaryRef}
                    type="button"
                  >
                    {COPY.openLooks}
                  </button>
                </>
              ) : (
                <button
                  className={DIALOG_SUBMIT_BUTTON_CLASS}
                  onClick={() => setOpen(false)}
                  ref={emptyPrimaryRef}
                  type="button"
                >
                  {COPY.cancel}
                </button>
              )
            ) : (
              <>
                <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => setOpen(false)} type="button">
                  {COPY.cancel}
                </button>
                <button
                  aria-describedby={blocked ? reasonId : undefined}
                  aria-disabled={blocked ? 'true' : undefined}
                  className={blocked ? `${DIALOG_SUBMIT_BUTTON_CLASS} ${SUBMIT_REASON_CLASS}` : DIALOG_SUBMIT_BUTTON_CLASS}
                  onClick={submit}
                  ref={submitButtonRef}
                  type="button"
                >
                  {COPY.schedule}
                </button>
              </>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
