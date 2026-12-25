import type { ScheduledRun, ScheduledRunNotStartedCause, ScheduledRunOutcome } from '@/lib/automation/project/schedule/runSchedule';
import { APP_SHORT_NAME } from '@/lib/brand';
import type { PlatformNotifySection } from '@/lib/platform/host/platformHost';

/**
 * The system notice a scheduled run sends when it starts, does not start, or is missed while the person is away.
 * Desktop shell only (it needs the host's notify section); a browser shows nothing. Like the run-end notice on
 * the desktop, the text is fixed words only: no project or Look name ever goes into the system notice.
 */

export const SCHEDULED_RUN_NOTICE_COPY = {
  startedTitle: 'Scheduled run started',
  startedBody: `Return to ${APP_SHORT_NAME} to follow it.`,
  notStartedTitle: 'A scheduled run did not start',
  missedTitle: 'A scheduled run was missed',
  missedBody: 'The app was closed at that time.',
} as const;

/** The body of a "did not start" notice: the cause, in one sentence. A cause without one does not compile. */
export const SCHEDULED_RUN_NOT_STARTED_COPY: Readonly<Record<ScheduledRunNotStartedCause, string>> = {
  'not-turned-on': 'The box that lets it start by itself isn’t ticked.',
  'setting-unreadable': 'The setting that lets it start by itself could not be read.',
  'nothing-new': 'There were no new photos.',
  'project-deleted': 'Its project was deleted.',
  'project-unreadable': 'The project’s saved looks or results could not be read.',
  'look-missing': 'Its saved look could not be found.',
  'look-outdated': 'Its saved look was made with an earlier version of the editor.',
  'model-not-on-device': 'The look’s model wasn’t ready on this device.',
  busy: 'Another run was already starting in that project.',
  failed: 'Something went wrong while it was starting.',
};

const COPY = SCHEDULED_RUN_NOTICE_COPY;

export interface ScheduledRunNoticeContent {
  readonly title: string;
  readonly body: string;
  readonly tag: string;
}

/** One tag per schedule entry, inside the shell's tag rule (`[A-Za-z0-9._:-]{1,64}`). */
export function scheduledRunNoticeTag(entryId: string): string {
  return `gimpshop-schedule-${entryId.replace(/[^A-Za-z0-9._:-]/gu, '-')}`.slice(0, 64);
}

export function scheduledRunNoticeContent(entry: Pick<ScheduledRun, 'id'>, state: ScheduledRunOutcome, cause: ScheduledRunNotStartedCause = 'failed'): ScheduledRunNoticeContent {
  const tag = scheduledRunNoticeTag(entry.id);
  if (state === 'started') return { title: COPY.startedTitle, body: COPY.startedBody, tag };
  if (state === 'not-started') return { title: COPY.notStartedTitle, body: SCHEDULED_RUN_NOT_STARTED_COPY[cause], tag };
  return { title: COPY.missedTitle, body: COPY.missedBody, tag };
}

export interface ScheduledRunNoticeEnvironment {
  /** The shell's notify section; null in a browser, where nothing is shown. */
  readonly notify: PlatformNotifySection | null;
  /** True when the app is not in front: the page is hidden or the window does not have focus. */
  away(): boolean;
  focusWindow(): void;
}

/** Shows one notice for an outcome when the person is away; true when a notice was sent. A click focuses the window. */
export function createScheduledRunNotifier(environment: ScheduledRunNoticeEnvironment): (entry: Pick<ScheduledRun, 'id'>, state: ScheduledRunOutcome, cause?: ScheduledRunNotStartedCause) => boolean {
  const open = new Map<string, () => void>();
  return (entry, state, cause) => {
    const notify = environment.notify;
    if (!notify || !environment.away()) return false;
    const content = scheduledRunNoticeContent(entry, state, cause);
    open.get(content.tag)?.();
    let off = null as (() => void) | null;
    const clear = () => { off?.(); off = null; open.delete(content.tag); };
    try {
      off = notify.onClicked((click) => {
        if (click.tag !== content.tag) return;
        clear();
        environment.focusWindow();
      });
      open.set(content.tag, clear);
      void notify.show({ title: content.title, body: content.body, tag: content.tag }).catch(() => undefined);
    } catch {
      clear();
      return false;
    }
    return true;
  };
}

/** The app's environment: the platform host's notify section, the document's focus, the host's window focus. */
export function scheduledRunNoticeEnvironment(host: { readonly notify: PlatformNotifySection | null; readonly window: { focus(): void } }): ScheduledRunNoticeEnvironment {
  return {
    notify: host.notify,
    away: () => {
      try { return document.hidden || !document.hasFocus(); } catch { return false; }
    },
    focusWindow: () => host.window.focus(),
  };
}
