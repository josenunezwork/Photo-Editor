import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { CalendarClock } from 'lucide-react';
import { useAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import {
  ensureRunScheduler,
  parseLocalDateTime,
  readRunSchedule,
  RUN_SCHEDULE_STORAGE_KEY,
  subscribeRunSchedule,
  type RunScheduler,
  type ScheduledRun,
  type ScheduledRunStartResult,
} from '@/lib/automation/project/schedule/runSchedule';
import type { LibraryProject } from '@/lib/library/types';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { createScheduledRunNotifier, scheduledRunNoticeEnvironment } from '@/lib/platform/scheduledRunNotice';
import { useLibraryStore } from '@/state/libraryStore';
import { Select } from '@/ui/primitives';
import { PRIMARY, GHOST, DANGER_GHOST } from './projectButtonStyles';
import { SCHEDULE_RUN_COPY as COPY } from './scheduleRunCopy';

// The project page's "Schedule a run" (desktop app only). A person picks a saved Look and a time; the app starts
// the run then, with the same device-only policy as a watched folder. The scheduler outlives this page, so it keeps
// its timer when the person goes elsewhere in the app. Nothing renders without the shell's background section.

const storage = (): Storage | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };
const currentProject = (projectId: string): LibraryProject | null => useLibraryStore.getState().projects.find(p => p.id === projectId) ?? null;

type Submit = ReturnType<typeof useAutomationJobCoordinator>['submitProjectMethod'];
/** The newest coordinator's submit, so the scheduler (made once) never calls a stale one. */
let latestSubmit = null as Submit | null;

/** The existing Look run entry on every photo in the project, loaded on first use. */
async function startScheduledRun(entry: ScheduledRun): Promise<ScheduledRunStartResult> {
  const submit = latestSubmit;
  if (!submit) return 'failed';
  const [{ readSavedProjectMethods, projectMethodRunSubmission, startProjectMethodRun }, { readSource }, { readValidPhotoPreps }, { ensureReadPermission }] = await Promise.all([
    import('@/ui/projects/project-methods-lazy/projectMethodFlow'),
    import('@/ui/projects/catalogue-flow/useProjectLookAuthoring'),
    import('@/lib/library/projectPhotoPrepStore'),
    import('@/lib/platform/fsAccess'),
  ]);
  const project = currentProject(entry.projectId);
  const saved = await readSavedProjectMethods(entry.projectId);
  const latest = saved?.methods.find(method => method.methodId === entry.methodId)?.versions.at(-1);
  if (!project || !latest || latest.stale) return 'failed';
  const ids = project.documents.map(ref => ref.id);
  if (!ids.length) return 'failed';
  // Device only: a schedule approves nothing, so a Look that would need a paid or cloud step is not started.
  const outcome = await startProjectMethodRun(entry.projectId, ids.length, async (progress, signal) => {
    const { submission, unreadable } = await projectMethodRunSubmission(project, latest.version, latest.proof, ids, readSource, progress, {
      browserOnly: true,
      reviewDrafts: true,
      ...(latest.markLearningDocumentIds?.length ? { markLearningDocumentIds: latest.markLearningDocumentIds } : {}),
      ...(latest.provedWithLearnedMarks ? { provedWithLearnedMarks: true } : {}),
    }, signal, readValidPhotoPreps, ensureReadPermission);
    signal.throwIfAborted();
    const result = await submit(submission);
    if (result.status === 'conflict') throw new Error('conflict');
    return { jobId: result.job.id, unreadable };
  });
  return outcome === null ? 'busy' : outcome.state === 'submitted' ? 'started' : 'failed';
}

function realScheduler(): RunScheduler | null {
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
    start: startScheduledRun,
    onOutcome: (entry, state) => { showNotice(entry, state); },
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

/** Renders nothing unless the desktop shell can keep the Mac awake for a run (it is not offered in a browser). */
export function ScheduleRunDialog({ project }: { readonly project: LibraryProject }) {
  const host = getPlatformHost();
  return host.background ? <ScheduleRunDialogBody project={project} /> : null;
}

const formatWhen = (at: number): string => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const toLocalInput = (at: number): string => {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function ScheduleRunDialogBody({ project }: { readonly project: LibraryProject }) {
  const coordinator = useAutomationJobCoordinator();
  latestSubmit = coordinator.submitProjectMethod;
  const login = getPlatformHost().login;
  const entries = useSchedule(project.id);
  const [open, setOpen] = useState(false);
  const [looks, setLooks] = useState<readonly { value: string; label: string }[] | null>(null);
  const [methodId, setMethodId] = useState('');
  const [when, setWhen] = useState(() => toLocalInput(Date.now() + 8 * 3_600_000));
  const [catchUp, setCatchUp] = useState(false);
  const [openAtLogin, setOpenAtLogin] = useState<boolean | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const live = useRef(true);
  const reasonId = useId();
  useEffect(() => () => { live.current = false; }, []);

  // The scheduler starts with the first project page the app shows, so a time missed while closed is judged then.
  useEffect(() => { realScheduler(); }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setMessage(null);
    void import('@/ui/projects/project-methods-lazy/projectMethodFlow')
      .then(({ readSavedProjectMethods }) => readSavedProjectMethods(project.id))
      .then((list) => {
        if (cancelled) return;
        if (!list) { setMessage(COPY.looksUnavailable); setLooks([]); return; }
        const options = list.methods.filter(method => method.versions.length > 0).map(method => ({ value: method.methodId, label: method.name }));
        setMessage(null);
        setLooks(options);
        setMethodId(current => (options.some(option => option.value === current) ? current : options[0]?.value ?? ''));
      }, () => { if (!cancelled) { setMessage(COPY.looksUnavailable); setLooks([]); } });
    void login?.get({}).then((reply) => { if (!cancelled && reply.ok) setOpenAtLogin(reply.value.openAtLogin); });
    return () => { cancelled = true; };
  }, [open, project.id, login]);

  const lookName = (id: string) => looks?.find(look => look.value === id)?.label ?? id;
  const at = parseLocalDateTime(when);
  const waiting = entries.filter(entry => entry.state === 'waiting').length;
  // Why Schedule Run cannot go yet; shown under it, so the button stays focusable and says so.
  const blocked = !methodId ? COPY.chooseLook : at === null ? COPY.timeInvalid : null;

  const submit = () => {
    if (blocked || at === null) return;
    setMessage(null);
    if (at <= Date.now()) { setMessage(COPY.timePast); return; }
    const scheduler = realScheduler();
    const saved = scheduler?.schedule({ projectId: project.id, methodId, at, runIfMissed: catchUp }) ?? null;
    if (!saved) setMessage(COPY.saveFailed);
  };

  const toggleLogin = (next: boolean) => {
    // Only this checkbox, a person's click, writes the system setting.
    void login?.set({ openAtLogin: next }).then((reply) => {
      if (!live.current) return;
      if (reply.ok) { setOpenAtLogin(reply.value.openAtLogin); setMessage(reply.value.openAtLogin === next ? null : COPY.openAtLoginFailed); }
      else setMessage(COPY.openAtLoginFailed);
    });
  };

  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger asChild>
      <button className={GHOST} type="button" aria-label={waiting > 0 ? COPY.launchScheduled(waiting) : COPY.launch}>
        <CalendarClock aria-hidden="true" className="h-3.5 w-3.5" />
        {waiting > 0 ? COPY.launchScheduled(waiting) : COPY.launch}
      </button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content align="end" aria-label={COPY.title} sideOffset={6}
        className="z-40 w-[340px] space-y-3 rounded border border-border bg-panel-raised p-3 text-[12px] text-secondary shadow-xl">
        <p className="font-medium text-primary">{COPY.title}</p>
        <p>{COPY.intro}</p>
        {looks && looks.length === 0 ? <p>{COPY.noLooks}</p> : null}
        {looks && looks.length > 0 ? <Select label={COPY.look} options={[...looks]} value={methodId} onChange={setMethodId} /> : null}
        <label className="block space-y-1">
          <span>{COPY.when}</span>
          <input className="focus-ring h-7 w-full rounded border border-control bg-input px-2 text-primary" type="datetime-local" value={when}
            aria-invalid={at === null ? true : undefined} aria-describedby={at === null && blocked === COPY.timeInvalid ? reasonId : undefined} onChange={event => setWhen(event.currentTarget.value)} />
        </label>
        <label className="flex items-start gap-2">
          <input className="focus-ring mt-0.5 accent-accent" type="checkbox" checked={catchUp} onChange={event => setCatchUp(event.currentTarget.checked)} />
          <span>{COPY.catchUp}</span>
        </label>
        {login && openAtLogin !== null ? <label className="flex items-start gap-2">
          <input className="focus-ring mt-0.5 accent-accent" type="checkbox" checked={openAtLogin} onChange={event => toggleLogin(event.currentTarget.checked)} />
          <span>{COPY.openAtLogin}</span>
        </label> : null}
        {message ? <p className="text-danger" role="alert">{message}</p> : null}
        <div className="flex flex-col items-end gap-1">
          <button className={PRIMARY} type="button" aria-disabled={blocked ? true : undefined} aria-describedby={blocked ? reasonId : undefined}
            onClick={submit}>{COPY.schedule}</button>
          {blocked ? <p id={reasonId}>{blocked}</p> : null}
        </div>
        <p className="font-medium text-primary">{COPY.scheduledHeading}</p>
        {entries.length === 0 ? <p>{COPY.none}</p> : <ul className="space-y-1" aria-label={COPY.scheduledHeading}>
          {entries.map(entry => <li key={entry.id} className="flex items-center justify-between gap-2">
            <span className="min-w-0">{COPY.row(lookName(entry.methodId), formatWhen(entry.at), entry.state)}</span>
            {entry.state === 'waiting'
              ? <button className={DANGER_GHOST} type="button" aria-label={COPY.cancelRunLabel(lookName(entry.methodId), formatWhen(entry.at))}
                onClick={() => { realScheduler()?.cancel(entry.id); }}>{COPY.cancelRun}</button>
              : null}
          </li>)}
        </ul>}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
