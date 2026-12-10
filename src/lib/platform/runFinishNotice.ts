import { GENERAL_IMAGE_AWAY_TITLE_PREFIX } from '@/lib/shell/awayTitlePrefix';

/**
 * The system notice a long run sends when it ends while the person is away. The browser's own notification
 * permission is the only setting: it is asked for only from the running view's opt-in click, never from here.
 */

/** How a run that worked in this tab ended. Counts are photos ready and photos that need a check. */
export type RunFinishEnding =
  | { readonly kind: 'finished'; readonly ready: number; readonly needsCheck: number }
  | { readonly kind: 'stopped'; readonly ready: number; readonly needsCheck: number }
  | { readonly kind: 'paused'; readonly reason: 'storage-full' | 'needs-you'; readonly ready: number; readonly needsCheck: number };

export interface RunFinishNoticeContent {
  readonly title: string;
  readonly body: string;
  readonly tag: string;
}

export const RUN_FINISH_NOTICE_COPY = {
  finishedTitle: 'Your run finished',
  stoppedTitle: 'Your run stopped',
  pausedStorageTitle: 'Your run paused: storage is full',
  pausedTitle: 'Your run paused',
  noCounts: 'Return to GIMPshop Web to see the results.',
  stoppedBody: 'Return to GIMPshop Web to see what happened.',
  pausedStorageBody: 'Free up space, then resume it in GIMPshop Web.',
  pausedBody: 'Return to GIMPshop Web to resume it.',
} as const;

const COPY = RUN_FINISH_NOTICE_COPY;

function countsText(ready: number, needsCheck: number): string {
  const parts = [] as string[];
  if (ready > 0) parts.push(`${ready} ready`);
  if (needsCheck > 0) parts.push(`${needsCheck} ${needsCheck === 1 ? 'needs' : 'need'} a check`);
  return parts.length ? `${parts.join(', ')}.` : '';
}

/** One tag per run, so a second ending of the same run replaces the first notice. */
export function runFinishNoticeTag(runId: string): string {
  return `gimpshop-run-${runId}`;
}

export function runFinishNoticeContent(runId: string, ending: RunFinishEnding): RunFinishNoticeContent {
  const tag = runFinishNoticeTag(runId);
  const counts = countsText(ending.ready, ending.needsCheck);
  if (ending.kind === 'finished') return { title: COPY.finishedTitle, body: counts || COPY.noCounts, tag };
  if (ending.kind === 'stopped') return { title: COPY.stoppedTitle, body: counts ? `${counts} ${COPY.stoppedBody}` : COPY.stoppedBody, tag };
  return ending.reason === 'storage-full'
    ? { title: COPY.pausedStorageTitle, body: COPY.pausedStorageBody, tag }
    : { title: COPY.pausedTitle, body: COPY.pausedBody, tag };
}

/** The tab-title marker for a run that ended while the tab was hidden. */
export const RUN_DONE_TITLE_PREFIX = '✓ Done — ';

/** The run progress prefix (`42% · `) the coordinator's presence puts after Ask's ready marker. */
const RUN_PROGRESS_TITLE_PREFIX = /^\d{1,3}% · /u;

/**
 * Sets or removes the done marker. Same wrapping rule as the run progress prefix: Ask's ready marker stays in
 * front, and only the marker is touched, so a title the editor set meanwhile survives. A next run's progress
 * prefix can land in front of the marker before it is cleared, so removal looks behind that prefix too.
 */
export function runDoneTitle(title: string, done: boolean): string {
  const ready = title.startsWith(GENERAL_IMAGE_AWAY_TITLE_PREFIX) ? GENERAL_IMAGE_AWAY_TITLE_PREFIX : '';
  const afterReady = title.slice(ready.length);
  const progress = done ? '' : (RUN_PROGRESS_TITLE_PREFIX.exec(afterReady)?.[0] ?? '');
  const rest = afterReady.slice(progress.length);
  const base = rest.startsWith(RUN_DONE_TITLE_PREFIX) ? rest.slice(RUN_DONE_TITLE_PREFIX.length) : rest;
  return done ? `${ready}${RUN_DONE_TITLE_PREFIX}${base}` : `${ready}${progress}${base}`;
}

export type RunNoticePermission = NotificationPermission | 'unsupported';

/** The browser's current answer; `unsupported` where there is no Notification API. */
export function readRunNoticePermission(): RunNoticePermission {
  if (typeof Notification !== 'function') return 'unsupported';
  return Notification.permission;
}

/** Call only from a click: the one place this app asks for notification permission. */
export async function requestRunNoticePermission(): Promise<RunNoticePermission> {
  if (typeof Notification !== 'function' || typeof Notification.requestPermission !== 'function') return 'unsupported';
  try {
    // Older Safari answers through a callback only; the promise form covers the rest.
    const answer = await new Promise<NotificationPermission>((resolve) => {
      const maybe = Notification.requestPermission(resolve);
      if (maybe && typeof maybe.then === 'function') void maybe.then(resolve, () => resolve(Notification.permission));
    });
    return answer;
  } catch {
    return readRunNoticePermission();
  }
}

export interface RunFinishNoticeHandle {
  onclick: ((event: Event) => void) | null;
  close(): void;
}

export interface RunFinishNoticeEnvironment {
  readonly document: {
    readonly hidden: boolean;
    title: string;
    addEventListener(type: 'visibilitychange', listener: () => void): void;
    removeEventListener(type: 'visibilitychange', listener: () => void): void;
  };
  readonly permission: () => RunNoticePermission;
  readonly createNotice: (title: string, options: { body: string; tag: string }) => RunFinishNoticeHandle;
  readonly focusWindow: () => void;
}

export interface RunFinishNotifier {
  /** Marks the title and, with permission, sends the notice; only while the tab is hidden. True when it marked. */
  notify(runId: string, ending: RunFinishEnding): boolean;
  /** Closes the notice and removes the title marker (the person came back, or a new run started here). */
  clear(): void;
  dispose(): void;
}

export function createRunFinishNotifier(environment: RunFinishNoticeEnvironment): RunFinishNotifier {
  let notice = null as RunFinishNoticeHandle | null;
  let marked = false;
  const closeNotice = (): void => {
    try { notice?.close(); } catch { /* Closing a dismissed notification is a no-op. */ }
    notice = null;
  };
  const clear = (): void => {
    environment.document.removeEventListener('visibilitychange', onVisibility);
    closeNotice();
    if (marked) {
      const next = runDoneTitle(environment.document.title, false);
      if (next !== environment.document.title) environment.document.title = next;
      marked = false;
    }
  };
  function onVisibility(): void {
    if (!environment.document.hidden) clear();
  }
  return {
    notify(runId, ending) {
      if (!environment.document.hidden) return false;
      closeNotice();
      environment.document.title = runDoneTitle(environment.document.title, true);
      if (!marked) environment.document.addEventListener('visibilitychange', onVisibility);
      marked = true;
      if (environment.permission() !== 'granted') return true;
      const content = runFinishNoticeContent(runId, ending);
      try {
        const sent = environment.createNotice(content.title, { body: content.body, tag: content.tag });
        sent.onclick = () => {
          environment.focusWindow();
          clear();
        };
        notice = sent;
      } catch {
        notice = null;
      }
      return true;
    },
    clear,
    dispose: clear,
  };
}

export function browserRunFinishEnvironment(): RunFinishNoticeEnvironment {
  return {
    document,
    permission: readRunNoticePermission,
    createNotice: (title, options) => new Notification(title, options),
    focusWindow: () => { try { window.focus(); } catch { /* A browser may refuse focus; the notice still closes. */ } },
  };
}
