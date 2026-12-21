import { GENERAL_IMAGE_AWAY_TITLE_PREFIX } from '@/lib/shell/awayTitlePrefix';
import { getPlatformHost, type PlatformNotifySection } from '@/lib/platform/host/platformHost';

/**
 * The system notice a long run sends when it ends while the person is away. The browser's own notification
 * permission is the only setting: it is asked for only from the running view's opt-in click, never from here.
 */

/** How a run that worked in this tab ended. Counts are photos ready and photos that need a check. */
export type RunFinishEnding =
  | { readonly kind: 'finished'; readonly ready: number; readonly needsCheck: number }
  | { readonly kind: 'stopped'; readonly ready: number; readonly needsCheck: number }
  | { readonly kind: 'paused'; readonly reason: 'storage-full' | 'needs-you'; readonly ready: number; readonly needsCheck: number }
  | { readonly kind: 'export'; readonly outcome: 'completed' | 'stopped' | 'unconfirmed'; readonly exported: number; readonly toCheck: number };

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
  /** A named title: the project name in quotes, then what happened. */
  namedFinished: 'finished',
  namedStopped: 'stopped',
  namedPausedStorage: 'paused: storage is full',
  namedPaused: 'paused',
  exportFinishedTitle: 'Export finished',
  exportStoppedTitle: 'Export stopped',
  exportUnconfirmedTitle: 'Export needs a look',
  namedExportFinished: 'export finished',
  namedExportStopped: 'export stopped',
  namedExportUnconfirmed: 'export needs a look',
  exportNoCounts: 'Return to GIMPshop Web to see the export.',
  exportStoppedBody: 'Return to GIMPshop Web to see what was saved.',
  exportUnconfirmedBody: 'Return to GIMPshop Web to check what was saved.',
} as const;

/** Product name in web-copy templates; swapped out when a desktop-shell app name is passed. */
const WEB_APP_NAME = 'GIMPshop Web';

/** Desktop app name shown in operating-system notices. */
export const DESKTOP_APP_NAME = 'GIMPshop';

/** Longest project name a title carries before it is shortened with an ellipsis. */
export const RUN_FINISH_NOTICE_NAME_LIMIT = 40;

const COPY = RUN_FINISH_NOTICE_COPY;

function countsText(ready: number, needsCheck: number): string {
  const parts = [] as string[];
  if (ready > 0) parts.push(`${ready} ready`);
  if (needsCheck > 0) parts.push(`${needsCheck} ${needsCheck === 1 ? 'needs' : 'need'} you`);
  return parts.length ? `${parts.join(', ')}.` : '';
}

/** One tag per run, so a second ending of the same run replaces the first notice. */
export function runFinishNoticeTag(runId: string): string {
  return `gimpshop-run-${runId}`;
}

function exportCountsText(exported: number, toCheck: number): string {
  const parts = [] as string[];
  if (exported > 0) parts.push(`${exported} ${exported === 1 ? 'photo' : 'photos'} exported`);
  // Same word as the export band: "not exported", with the noun only when no exported clause carries it.
  if (toCheck > 0) parts.push(`${exported > 0 ? toCheck : `${toCheck} ${toCheck === 1 ? 'photo' : 'photos'}`} not exported`);
  return parts.join(' · ');
}

/** The project name as a title shows it: trimmed, cut to the limit with an ellipsis, `null` when blank. */
export function runFinishNoticeName(name: string | null | undefined): string | null {
  const trimmed = name?.replace(/\s+/gu, ' ').trim() ?? '';
  if (!trimmed) return null;
  const chars = Array.from(trimmed);
  return chars.length > RUN_FINISH_NOTICE_NAME_LIMIT ? `${chars.slice(0, RUN_FINISH_NOTICE_NAME_LIMIT - 1).join('').trimEnd()}…` : trimmed;
}

function titleFor(name: string | null, plain: string, named: string): string {
  return name === null ? plain : `“${name}” ${named}`;
}

/** The notice for an ending. A project name, when given, leads the title; `appName` replaces `GIMPshop Web` in the body. */
export function runFinishNoticeContent(runId: string, ending: RunFinishEnding, projectName?: string | null, appName = WEB_APP_NAME): RunFinishNoticeContent {
  const tag = runFinishNoticeTag(runId);
  const name = runFinishNoticeName(projectName);
  const withApp = (body: string): string => (appName === WEB_APP_NAME ? body : body.replaceAll(WEB_APP_NAME, () => appName));
  if (ending.kind === 'export') {
    const counts = exportCountsText(ending.exported, ending.toCheck);
    if (ending.outcome === 'completed') return { title: titleFor(name, COPY.exportFinishedTitle, COPY.namedExportFinished), body: withApp(counts || COPY.exportNoCounts), tag };
    if (ending.outcome === 'stopped') return { title: titleFor(name, COPY.exportStoppedTitle, COPY.namedExportStopped), body: withApp(counts ? `${counts}. ${COPY.exportStoppedBody}` : COPY.exportStoppedBody), tag };
    return { title: titleFor(name, COPY.exportUnconfirmedTitle, COPY.namedExportUnconfirmed), body: withApp(COPY.exportUnconfirmedBody), tag };
  }
  const counts = countsText(ending.ready, ending.needsCheck);
  if (ending.kind === 'finished') return { title: titleFor(name, COPY.finishedTitle, COPY.namedFinished), body: withApp(counts || COPY.noCounts), tag };
  if (ending.kind === 'stopped') return { title: titleFor(name, COPY.stoppedTitle, COPY.namedStopped), body: withApp(counts ? `${counts} ${COPY.stoppedBody}` : COPY.stoppedBody), tag };
  return ending.reason === 'storage-full'
    ? { title: titleFor(name, COPY.pausedStorageTitle, COPY.namedPausedStorage), body: withApp(COPY.pausedStorageBody), tag }
    : { title: titleFor(name, COPY.pausedTitle, COPY.namedPaused), body: withApp(COPY.pausedBody), tag };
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
  /** `false`: the notice never carries the project name (counts only), but a click still opens the run. */
  readonly includeProjectName?: boolean;
  /** App name swapped into notice bodies in place of `GIMPshop Web`; omitted on the web. */
  readonly appName?: string;
}

export interface RunFinishNotifier {
  /** Marks the title and, with permission, sends the notice; only while the tab is hidden. True when it marked. */
  notify(runId: string, ending: RunFinishEnding, projectName?: string | null, open?: () => void): boolean;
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
    notify(runId, ending, projectName, open) {
      if (!environment.document.hidden) return false;
      closeNotice();
      environment.document.title = runDoneTitle(environment.document.title, true);
      if (!marked) environment.document.addEventListener('visibilitychange', onVisibility);
      marked = true;
      if (environment.permission() !== 'granted') return true;
      const content = runFinishNoticeContent(runId, ending, environment.includeProjectName === false ? null : projectName, environment.appName);
      try {
        const sent = environment.createNotice(content.title, { body: content.body, tag: content.tag });
        sent.onclick = () => {
          environment.focusWindow();
          // Where the person lands is the opener's job; whatever it does, the notice still clears.
          if (open) {
            try { open(); } catch { /* A failed route leaves the tab focused, as before. */ }
          }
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

/**
 * The desktop shell's own notification: where the host offers a notify section, the notice goes through it
 * (an operating-system notification with a Dock and menu-bar presence) and the shell needs no browser
 * permission. A click reaches the notice's `onclick` through the section's click event, matched by tag.
 * The text is counts only: a project name never goes into the system notice.
 */
export function desktopRunFinishEnvironment(notify: PlatformNotifySection): RunFinishNoticeEnvironment {
  return {
    document,
    permission: () => 'granted',
    includeProjectName: false,
    appName: DESKTOP_APP_NAME,
    createNotice: (title, options) => {
      let off = null as (() => void) | null;
      const handle: RunFinishNoticeHandle = {
        onclick: null,
        close: () => { off?.(); off = null; },
      };
      off = notify.onClicked((click) => {
        if (click.tag === options.tag) handle.onclick?.(new Event('click'));
      });
      void notify.show({ title, body: options.body, tag: options.tag }).catch(() => undefined);
      return handle;
    },
    focusWindow: () => getPlatformHost().window.focus(),
  };
}

export function browserRunFinishEnvironment(): RunFinishNoticeEnvironment {
  const notify = getPlatformHost().notify;
  if (notify !== null) return desktopRunFinishEnvironment(notify);
  return {
    document,
    permission: readRunNoticePermission,
    createNotice: (title, options) => new Notification(title, options),
    // The host's focus never throws: a browser may refuse it, and the notice still closes.
    focusWindow: () => getPlatformHost().window.focus(),
  };
}
