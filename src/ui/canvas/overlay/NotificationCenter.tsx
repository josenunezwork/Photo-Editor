import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import { Bell, CheckCircle2, CircleAlert, ClipboardCopy, Info, X } from 'lucide-react';
import { Trash2 } from '@/ui/icons/startupIcons';

import { serializeDiagnostics } from '@/lib/platform/errorLog';
import { isStandingNotification, MIN_FAILURE_DISPLAY_MS, NOTICE_KINDS, type EditorNotification, type NoticeKind } from '@/lib/platform/notifications';
import { notificationsForDocument, notificationAutoDismissDelay, notificationAgeLabel } from '@/lib/platform/notificationTiming';
import { EDITOR_NOTICE_CLASS, EDITOR_NOTICE_MESSAGE_CLASS, EditorNotice } from '@/ui/layout/EditorNoticeSeat';
import { IconButton, Tooltip } from '@/ui/primitives';
import { ExitMotion } from '@/ui/primitives/layoutMotion';
import { playMotion } from '@/ui/primitives/motion';
import { DialogDetails, DialogIconTile } from '@/ui/primitives/dialogParts';
import { DIALOG_HEADER_RICH_CLASS, DIALOG_SUBTITLE_CLASS } from '@/ui/primitives/dialogLayout';

import { NOTIFICATION_TRIGGER_INSET_CLASS, NOTIFICATION_TRIGGER_SEAT_VARIABLE, NOTIFICATION_TRIGGER_WIDTH_REM } from './canvasCornerSeats';
import { NOTIFICATION_CENTER_COPY, withFullStop } from './notificationCenterCopy';
import { liveNotificationSlice } from './notificationCenterMount';
import { NoticeStackMotion } from './noticeStackMotion';
import { NotificationAnnouncer } from './NotificationAnnouncer';
import { notificationRows } from './notificationRows';
import { countNoun } from '@/lib/shell/copyFormat';
import { exactTimeTitle } from '@/lib/shell/timeFormat';
import { hasOpenModalLayer } from '@/lib/shell/focusLayer';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';

/*
  CR1 — the notification bell owns its own bottom-right corner, separately from
  CanvasView's zoom bar, so it honours the same measured phone-peek inset:
  outside peek the variable is `0px` and this is the position it has always had.
  It is the SECOND seat of that corner's four-seat stack, and the whole stack's
  arithmetic — including why this tier is a class rather than an inline style —
  lives in `canvasCornerSeats.ts`.
*/

// The whole card takes the pointer: its edge or icon let a press through to the photo or tile underneath.
const TOAST_CARD_CLASS = EDITOR_NOTICE_CLASS + ' mo-reveal pointer-events-auto border-border';
/** A card arrives from the edge its seat hangs on: the top of the photo in the editor, the foot of the page in the hub. */
const ARRIVES: Record<'down' | 'up', CSSProperties> = {
  down: { '--mo-arrive': 'var(--mo-enter)', '--mo-rise': 'calc(-1 * var(--motion-distance))' } as CSSProperties,
  up: { '--mo-arrive': 'var(--mo-enter)' } as CSSProperties,
};
const TOAST_MARK_CLASS: Record<NoticeKind['mark'], string> = {
  failed: 'bg-danger-surface-strong font-medium',
  note: 'bg-panel',
  done: 'bg-success-surface',
};

const AGE_REFRESH_MS = 30_000;

type DiagnosticExportOutcome = 'copied' | 'downloaded' | 'unavailable';

async function exportDiagnostics(): Promise<DiagnosticExportOutcome> {
  const text = serializeDiagnostics();

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return 'copied';
    } catch {
      /* fall through to the download fallback below */
    }
  }

  if (typeof document !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
    let anchor: HTMLAnchorElement | null = null;
    let href: string | null = null;
    try {
      const blob = new Blob([text], { type: 'application/json' });
      href = URL.createObjectURL(blob);
      anchor = document.createElement('a');
      anchor.href = href;
      anchor.download = 'gimpshop-diagnostics.json';
      document.body.appendChild(anchor);
      anchor.click();
      return 'downloaded';
    } catch {
      return 'unavailable';
    } finally {
      if (anchor?.isConnected) {
        try {
          document.body.removeChild(anchor);
        } catch {
          // The fallback has already settled. Cleanup cannot change its outcome.
        }
      }
      if (href) {
        try {
          URL.revokeObjectURL(href);
        } catch {
          // A browser may revoke the temporary URL itself after download.
        }
      }
    }
  }

  return 'unavailable';
}

/**
 * A header button's tooltip. Opening the drawer moves focus onto the first button so the
 * keyboard can reach the history; that focus must not float a tooltip over the header, so
 * the tooltip stays shut until the pointer or the keyboard acts inside the drawer.
 */
function HeaderTip({ armed, children, content }: { armed: boolean; children: ReactNode; content: string }) {
  const [shown, setShown] = useState(false);
  return <Tooltip content={content} onOpenChange={setShown} open={armed && shown} side="top">{children}</Tooltip>;
}

export interface NotificationCenterProps {
  active: readonly EditorNotification[];
  activeDocumentId?: string | null;
  history: readonly EditorNotification[];
  historyVisible?: boolean;
  onClearHistory: () => void;
  onDismiss: (id: number) => void;
}

function toneIcon(tone: EditorNotification['tone'], arriving = false) {
  const { mark } = NOTICE_KINDS[tone];
  switch (mark) {
    case 'failed':
      return <CircleAlert aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-danger" />;
    case 'done':
      return <CheckCircle2 aria-hidden="true" className={'h-3.5 w-3.5 shrink-0 text-success' + (arriving ? ' animate-done' : '')} />;
    case 'note':
      return <Info aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-secondary" />;
    default:
      return mark satisfies never;
  }
}

interface ToastTimer {
  count: number;
  handle: number | null;
  remaining: number;
  resolved: boolean;
  startedAt: number;
}

interface VisibleClock {
  elapsed: number;
  since: number | null;
}

/**
 * Timed toasts and resolved failures expire here rather than where they are raised, so the clock starts
 * when the center first sees a toast (after the lazy chunk loads) and pauses while the pointer or keyboard
 * focus is in the toast stack (WCAG 2.2.1) or the page is hidden. A held toast resumes with the time it had
 * left. Repeated notices keep their standing card's id and refresh their timer when `count` increases.
 * A resolved failure stays at least `MIN_FAILURE_DISPLAY_MS` on screen before leaving quietly.
 */
function useToastAutoDismiss(
  active: readonly EditorNotification[],
  shownIds: ReadonlySet<number>,
  paused: boolean,
  onExpire: (id: number) => void,
  onResolveDismiss: (id: number) => void,
) {
  const timers = useRef(new Map<number, ToastTimer>());
  const visible = useRef(new Map<number, VisibleClock>());
  const onExpireRef = useRef(onExpire);
  const onResolveRef = useRef(onResolveDismiss);
  useEffect(() => { onExpireRef.current = onExpire; }, [onExpire]);
  useEffect(() => { onResolveRef.current = onResolveDismiss; }, [onResolveDismiss]);

  useEffect(() => {
    const map = timers.current;
    const clocks = visible.current;
    const now = Date.now();
    const activeSet = new Set(active.map((notification) => notification.id));

    // Update visible-on-screen time for every live card so resolved failures always get >= 2 s of real reading time.
    for (const [id, clock] of clocks) {
      if (!activeSet.has(id)) {
        clocks.delete(id);
        continue;
      }
      if (clock.since !== null && (paused || !shownIds.has(id))) {
        clock.elapsed += Math.max(0, now - clock.since);
        clock.since = null;
      } else if (clock.since === null && !paused && shownIds.has(id)) {
        clock.since = now;
      }
    }
    for (const id of shownIds) {
      if (!clocks.has(id)) clocks.set(id, { elapsed: 0, since: paused ? null : now });
    }

    const live = new Set<number>();
    for (const notification of active) {
      const isResolvedFailure = notification.ending.kind === 'dismissed' && notification.resolvedAt !== undefined;
      let delay: number | null;
      if (isResolvedFailure) {
        const clock = clocks.get(notification.id);
        const shownMs = clock
          ? clock.elapsed + (clock.since === null ? 0 : Math.max(0, now - clock.since))
          : Math.max(0, notification.resolvedAt! - notification.createdAt);
        delay = Math.max(0, MIN_FAILURE_DISPLAY_MS - shownMs);
      } else {
        delay = notificationAutoDismissDelay(notification);
      }
      if (delay === null) continue;
      live.add(notification.id);
      const count = notification.count ?? 1;
      const existing = map.get(notification.id);
      if (!existing || existing.count !== count || existing.resolved !== isResolvedFailure) {
        if (existing?.handle !== null && existing?.handle !== undefined) window.clearTimeout(existing.handle);
        map.set(notification.id, { count, handle: null, remaining: delay, resolved: isResolvedFailure, startedAt: now });
      }
    }
    for (const [id, timer] of map) {
      if (!live.has(id)) {
        if (timer.handle !== null) window.clearTimeout(timer.handle);
        map.delete(id);
      } else if (paused && timer.handle !== null) {
        window.clearTimeout(timer.handle);
        timer.handle = null;
        timer.remaining = Math.max(0, timer.remaining - (now - timer.startedAt));
      } else if (!paused && timer.handle === null) {
        timer.startedAt = now;
        const resolved = timer.resolved;
        timer.handle = window.setTimeout(() => {
          map.delete(id);
          if (resolved) onResolveRef.current(id);
          else onExpireRef.current(id);
        }, timer.remaining);
      }
    }
  }, [active, paused, shownIds]);

  useEffect(() => () => {
    // Unmount (or a StrictMode remount): stop the clocks but keep what each toast has left.
    const now = Date.now();
    for (const timer of timers.current.values()) {
      if (timer.handle === null) continue;
      window.clearTimeout(timer.handle);
      timer.handle = null;
      timer.remaining = Math.max(0, timer.remaining - (now - timer.startedAt));
    }
    for (const clock of visible.current.values()) {
      if (clock.since === null) continue;
      clock.elapsed += Math.max(0, now - clock.since);
      clock.since = null;
    }
  }, []);
}

export function NotificationCenter({ active, activeDocumentId = null, history, historyVisible = true, onClearHistory, onDismiss }: NotificationCenterProps) {
  const [open, setOpen] = useState(false);
  const [tipsArmed, setTipsArmed] = useState(false);
  const [diagnosticExportNotice, setDiagnosticExportNotice] = useState({ generation: 0, message: '' });
  const [detailsRequest, setDetailsRequest] = useState(0);
  const detailsFocusRef = useRef<number | null>(null);
  const panelId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  // Where F8 left, for the panel it opened; null when the bell opened it.
  const panelOrigin = useRef<HTMLElement | null>(null);
  // The red count says "errors you have not looked at". Opening the panel shows every one, so it goes then
  // and returns only with a newer error; the panel and the accessible name keep the whole count.
  const newestId = history.reduce((newest, notification) => Math.max(newest, notification.id), 0);
  const [seenId, setSeenId] = useState(0);
  if (open && seenId < newestId) setSeenId(newestId);
  // Read lags seen until the panel closes, so no line changes weight or place while it is being read.
  const [readId, setReadId] = useState(0);
  if (!open && readId !== seenId) setReadId(seenId);
  const rows = useMemo(() => notificationRows({ active, activeDocumentId, history, readId }), [active, activeDocumentId, history, readId]);
  if (open && rows.length === 0) setOpen(false);
  const errorCount = rows.filter((row) => row.notification.tone === 'error').length;
  // Weight tells new from read, so it says nothing when every line is new.
  const marksUnread = rows.some((row) => !row.unread);
  const panelAvailable = historyVisible && rows.length > 0;
  const activeIds = useMemo(() => new Set(active.map((item) => item.id)), [active]);
  const clearable = history.some((item) => !isStandingNotification(item, activeIds));
  const current = notificationsForDocument(active, activeDocumentId);
  const live = liveNotificationSlice(current);
  const shownKey = live.shown.map((notification) => notification.id).join(',');
  const shownIds = useMemo(
    () => new Set(shownKey ? shownKey.split(',').map((id) => Number(id)) : []),
    [shownKey],
  );
  const arrives: 'down' | 'up' = historyVisible ? 'down' : 'up';
  const showOverflow = live.hidden > 0 && panelAvailable && !open;
  const stackOrder = useMemo(
    () => [...(shownKey ? shownKey.split(',') : []), ...(showOverflow ? ['__overflow__'] : [])],
    [shownKey, showOverflow],
  );
  // The badge counts what waits behind the bell, not the error already on its card.
  const unseenErrorCount = rows.filter(({ notification }) => notification.tone === 'error' && notification.id > seenId
    && !live.shown.some((shown) => shown.id === notification.id)).length;
  const hiddenError = current.some((item) => item.tone === 'error' && !live.shown.includes(item));
  // Notices whose time ran out, as opposed to those a person closed or answered.
  const [expired, setExpired] = useState<ReadonlySet<number>>(() => new Set());
  const expire = useCallback((id: number) => {
    setExpired((ids) => new Set(ids).add(id));
    onDismiss(id);
  }, [onDismiss]);
  // The bell stands only while something waits behind it: a notice no card has room for, one that left unanswered, or
  // a warning that may still hold. F8 opens the panel with or without it.
  const bellShown = panelAvailable && (open || history.some((item) => item.id > readId && item.tone !== 'success' && !item.quiet
    && item.tool === undefined && !live.shown.some((shown) => shown.id === item.id)
    && (activeIds.has(item.id) || expired.has(item.id) || (item.tone === 'error' && item.ending.kind === 'condition'))));
  const bellSeatRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!bellShown) return;
    const { style } = document.documentElement;
    style.setProperty(NOTIFICATION_TRIGGER_SEAT_VARIABLE, `${String(NOTIFICATION_TRIGGER_WIDTH_REM + 0.375)}rem`);
    return () => { style.removeProperty(NOTIFICATION_TRIGGER_SEAT_VARIABLE); };
  }, [bellShown]);
  const stackRef = useRef<HTMLDivElement | null>(null);
  const [pointerInStack, setPointerInStack] = useState(false);
  const [focusInStack, setFocusInStack] = useState(false);
  const [pageHidden, setPageHidden] = useState(() => document.visibilityState === 'hidden');
  useEffect(() => {
    const onVisibility = () => setPageHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);
  const stackShown = live.shown.length > 0;
  useEffect(() => {
    // A toast removed under the pointer or focus fires no leave or blur, so re-check.
    if (!stackShown) {
      setPointerInStack(false);
      setFocusInStack(false);
    } else if (stackRef.current && !stackRef.current.contains(document.activeElement)) {
      setFocusInStack(false);
    }
  }, [active, stackShown]);
  useToastAutoDismiss(active, shownIds, pointerInStack || focusInStack || pageHidden, expire, onDismiss);
  // The last control focused inside the stack. A toast removed under focus (dismissed,
  // its action run, re-keyed by a merged repeat or pushed out of the slice) drops focus
  // on body, so after that commit focus goes to the first remaining toast's action or
  // Dismiss button, else back to where F8 left, else the canvas, as dialogs restore focus. Focus that went anywhere
  // else, including wherever an action's own run() put it, is left alone.
  const lastStackFocus = useRef<HTMLElement | null>(null);
  const jumpOrigin = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const last = lastStackFocus.current;
    if (!last || last.isConnected) return;
    lastStackFocus.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    // The first button in the stack is the first toast's action, or its Dismiss button.
    const nextToast = stackRef.current?.querySelector<HTMLElement>('button:not(:disabled)');
    const origin = jumpOrigin.current?.isConnected ? jumpOrigin.current : null;
    if (!nextToast) jumpOrigin.current = null;
    (nextToast ?? origin ?? document.getElementById('canvas-workspace'))?.focus();
  }, [shownKey]);
  const closePanel = useCallback((restoreFocus = true) => {
    detailsFocusRef.current = null;
    const origin = panelOrigin.current;
    panelOrigin.current = null;
    setOpen(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => (origin?.isConnected ? origin : triggerRef.current ?? document.getElementById('canvas-workspace'))?.focus());
    }
  }, []);
  // The stack precedes the workspace in tab order, many stops from the canvas, so F8 goes straight to
  // it, or to the panel when no toast is showing, and F8 or Escape returns. A dialog keeps its own focus.
  useEffect(() => {
    if (!stackShown && !panelAvailable) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const stack = stackRef.current;
      const focused = document.activeElement;
      const inside = stack !== null && stack.contains(focused);
      if (inside && (event.key === 'Escape' || event.key === 'F8')) {
        event.preventDefault();
        const origin = jumpOrigin.current?.isConnected ? jumpOrigin.current : document.getElementById('canvas-workspace');
        jumpOrigin.current = null;
        origin?.focus();
      } else if (event.key === 'F8' && !hasOpenModalLayer()) {
        if (panelRef.current?.contains(focused)) {
          event.preventDefault();
          closePanel();
          return;
        }
        const origin = focused instanceof HTMLElement && focused !== document.body ? focused : null;
        const toast = stack?.querySelector<HTMLElement>('button:not(:disabled)');
        if (toast) {
          jumpOrigin.current = origin;
          toast.focus();
        } else if (panelAvailable) {
          panelOrigin.current = origin ?? document.getElementById('canvas-workspace');
          setOpen(true);
          panelRef.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
        } else return;
        event.preventDefault();
      }
    };
    return addCanvasKeyListener(window, 'keydown', onKeyDown, {
      runsBehindHub: 'F8 and Escape move between the canvas, a toast and the notification panel, which the Hub hides',
    });
  }, [closePanel, panelAvailable, stackShown]);
  // A line that moves, or a button withdrawn with its condition, drops focus on body. Keep the keyboard in the panel.
  const lastPanelFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const last = lastPanelFocus.current;
    if (!last || document.activeElement !== document.body) return;
    if (last.isConnected) {
      last.focus();
      return;
    }
    lastPanelFocus.current = null;
    if (open) panelRef.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    else if (historyVisible && !panelAvailable) document.getElementById('canvas-workspace')?.focus();
  }, [historyVisible, open, panelAvailable, rows]);
  const showDetails = useCallback((id: number) => {
    if (!historyVisible || !history.some((item) => item.id === id)) return;
    detailsFocusRef.current = id;
    setOpen(true);
    setDetailsRequest((current) => current + 1);
  }, [history, historyVisible]);
  const exportDiagnosticDetails = async () => {
    const outcome = await exportDiagnostics().catch((): DiagnosticExportOutcome => 'unavailable');
    const message =
      outcome === 'copied'
        ? NOTIFICATION_CENTER_COPY.diagnosticsCopied
        : outcome === 'downloaded'
          ? NOTIFICATION_CENTER_COPY.diagnosticsDownloaded
          : NOTIFICATION_CENTER_COPY.diagnosticsUnavailable;
    setDiagnosticExportNotice((current) => ({ generation: current.generation + 1, message }));
  };

  useEffect(() => {
    if (!open) {
      setTipsArmed(false);
      // "Copied" answers one press; reopening the panel later must not say it again.
      setDiagnosticExportNotice((current) => (current.message ? { ...current, message: '' } : current));
      return;
    }
    if (!historyVisible) {
      closePanel(false);
      return;
    }

    // The panel precedes its trigger in DOM order. Enter it when opened so
    // forward Tab reaches the history's actions, including recovery actions.
    if (detailsFocusRef.current === null) {
      panelRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    }

    const ownsHistoryFocus = (target: EventTarget | null) => target instanceof Node
      && (panelRef.current?.contains(target) === true || triggerRef.current?.contains(target) === true);
    const onKeyDown = (event: KeyboardEvent) => {
      // A recovery action may open a dialog while this nonmodal panel stays mounted.
      if (event.key !== 'Escape' || event.defaultPrevented
        || (!ownsHistoryFocus(event.target) && !ownsHistoryFocus(document.activeElement))) return;
      event.preventDefault();
      closePanel();
    };
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target;

      if (!(target instanceof Node) || panelRef.current?.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }

      closePanel(false);
    };

    const removeKeyDown = addCanvasKeyListener(window, 'keydown', onKeyDown, {
      runsBehindHub: 'Escape closes the notification panel, which the Hub hides',
    });
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      removeKeyDown();
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [closePanel, historyVisible, open]);

  // The ages are read from the clock, so an open panel re-reads them; "Just now" must not outlive its minute.
  const [, setAgeTick] = useState(0);
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setAgeTick((current) => current + 1), AGE_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [open]);

  useEffect(() => {
    if (!open || detailsFocusRef.current === null) return;
    const id = detailsFocusRef.current;
    detailsFocusRef.current = null;
    const details = panelRef.current?.querySelector<HTMLDetailsElement>(
      `[data-notification-details="${id.toString()}"] details`,
    );
    if (details) {
      details.open = true;
      details.querySelector<HTMLElement>('summary')?.focus();
    } else {
      panelRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    }
  }, [open, detailsRequest]);

  return (
    <>
      <EditorNotice><NotificationAnnouncer active={[...current, ...notificationsForDocument(history.filter((item) => item.quiet), activeDocumentId)]} /></EditorNotice>
      <NoticeStackMotion arrives={arrives} of={stackRef} order={stackOrder} />
      {live.shown.length > 0 ? (
        <EditorNotice>
          <div
            className="contents"
            data-canvas-toast-stack="true"
            onBlur={(event) => {
              if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
                // React ignores the blur a browser may fire while it removes a node during
                // commit, so only a real departure clears the record.
                lastStackFocus.current = null;
                setFocusInStack(false);
              }
            }}
            onFocus={(event) => {
              if (event.target instanceof HTMLElement) lastStackFocus.current = event.target;
              setFocusInStack(true);
            }}
            onPointerEnter={() => setPointerInStack(true)}
            onPointerLeave={() => setPointerInStack(false)}
            ref={stackRef}
          >
            {live.shown.map((notification) => (
              // Not a live region: a card remounts when it returns to the slice or repeats, and would be read again.
              <div aria-labelledby={panelId + '-toast-' + notification.id.toString()} className="min-w-0 max-w-[min(100%,29rem)]" data-notification-tone={notification.tone} key={notification.id} role="group">
                <NotificationToast
                  arrives={arrives}
                  messageId={panelId + '-toast-' + notification.id.toString()}
                  notification={notification}
                  onDismiss={onDismiss}
                  onShowDetails={historyVisible && notification.details?.length && history.some((item) => item.id === notification.id) ? showDetails : undefined}
                />
              </div>
            ))}
            {showOverflow ? (
              <button
                aria-label={NOTIFICATION_CENTER_COPY.liveOverflow(live.hidden)}
                className="btn focus-ring mo-press mo-reveal floating-material flex items-center gap-1.5 rounded-full border border-border px-2.5 text-[11px] font-medium text-secondary hover:text-primary"
                data-notice-overflow="true"
                key="__overflow__"
                onClick={() => setOpen(true)}
                // Quiet footer line tucked under up to three cards so the whole stack fits without scrolling.
                style={{ ...ARRIVES[arrives], boxShadow: 'none', height: '1.5rem', marginTop: '-0.25rem' }}
                type="button"
              >
                {hiddenError ? <CircleAlert aria-hidden="true" className="h-3 w-3 shrink-0 text-danger" /> : null}
                <span className="numeric">{NOTIFICATION_CENTER_COPY.more(live.hidden)}</span>
              </button>
            ) : null}
          </div>
        </EditorNotice>
      ) : null}

      <ExitMotion of={bellSeatRef} shown={bellShown} />
      {bellShown ? (
        <div data-canvas-notification-seat="true" className={'absolute right-3 z-page animate-pop-in ' + NOTIFICATION_TRIGGER_INSET_CLASS} ref={bellSeatRef}>
          {open ? (
            <div
              aria-label={NOTIFICATION_CENTER_COPY.title}
              className="absolute bottom-11 right-0 flex origin-bottom-right animate-pop-in max-h-[min(360px,55vh)] w-[min(400px,calc(100vw-80px))] flex-col overflow-hidden rounded-dialog bg-elevated text-primary [box-shadow:var(--shadow-dialog)] [@media(pointer:coarse)]:bottom-12"
              onKeyDownCapture={() => setTipsArmed(true)}
              onPointerMoveCapture={() => setTipsArmed(true)}
              data-notification-center-open="true"
              onBlur={(event) => {
                // React ignores the blur of a node it moves or removes, so only a real departure clears the record.
                if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) lastPanelFocus.current = null;
              }}
              onFocus={(event) => { if (event.target instanceof HTMLElement) lastPanelFocus.current = event.target; }}
              id={panelId}
              ref={panelRef}
              role="region"
            >
              <header className={DIALOG_HEADER_RICH_CLASS + ' [@media(pointer:coarse)]:flex-wrap'}>
                <DialogIconTile icon={Bell} tone="tool" />
                <div className="flex min-w-0 flex-1 flex-col [@media(pointer:coarse)]:min-w-28">
                  <span className="min-w-0 text-[13px] font-semibold leading-5 text-primary">{NOTIFICATION_CENTER_COPY.title}</span>
                  <span className={DIALOG_SUBTITLE_CLASS}>{countNoun(rows.length, 'notification')}{errorCount > 0 ? ' · ' + countNoun(errorCount, 'error') : ''}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1 [@media(pointer:coarse)]:ml-auto">
                  <HeaderTip armed={tipsArmed} content="Copy diagnostic details for a bug report">
                    <IconButton className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" label="Copy diagnostics" onClick={() => void exportDiagnosticDetails()} size="sm">
                      <ClipboardCopy aria-hidden="true" className="h-4 w-4" />
                    </IconButton>
                  </HeaderTip>
                  {clearable ? <HeaderTip armed={tipsArmed} content="Clear notification history">
                    <IconButton className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" label="Clear notification history" onClick={() => {
                      // Clearing removes the bell as well as this focused button.
                      // Return to the stable canvas and keep later history closed.
                      // A condition that still holds stays, and lastPanelFocus keeps the keyboard beside it.
                      const workspace = panelRef.current?.closest<HTMLElement>('#canvas-workspace');
                      const stays = rows.some((row) => isStandingNotification(row.notification, activeIds));
                      onClearHistory();
                      if (stays) return;
                      closePanel(false);
                      workspace?.focus();
                    }} size="sm">
                      <Trash2 aria-hidden="true" className="h-4 w-4" />
                    </IconButton>
                  </HeaderTip> : null}
                  <IconButton className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" label="Close recent notifications" onClick={() => closePanel()} size="sm">
                    <X aria-hidden="true" className="h-4 w-4" />
                  </IconButton>
                </div>
              </header>
              <p aria-atomic="true" aria-live="polite" className={diagnosticExportNotice.message ? 'px-4 pb-2 text-[12px] text-secondary' : 'sr-only'} role="status">
                <span data-diagnostic-export-generation={diagnosticExportNotice.generation} key={diagnosticExportNotice.generation}>
                  {diagnosticExportNotice.message}
                </span>
              </p>
              <div className="min-h-0 overflow-y-auto px-2 pb-2">
                {rows.map(({ actionOffered, count, key, needsYou, notification, unread }, index) => (
                  <Fragment key={key}>
                    {rows[0]!.needsYou && (index === 0 || rows[index - 1]!.needsYou !== needsYou) ? (
                      <p className="px-2 pb-0.5 pt-1 text-[11px] font-medium leading-4 text-secondary">
                        {needsYou ? NOTIFICATION_CENTER_COPY.needsYou : NOTIFICATION_CENTER_COPY.earlier}
                      </p>
                    ) : null}
                    <div className="flex items-start gap-2 px-2" data-notification-row={needsYou ? 'needs-you' : unread ? 'new' : 'read'}>
                      <span className="grid h-7 shrink-0 place-items-center">{toneIcon(notification.tone)}</span>
                      <div className="min-w-0 flex-1 py-1.5 text-[12px] leading-4 text-primary">
                        {unread ? <span className="sr-only">{NOTIFICATION_CENTER_COPY.unread}</span> : null}
                        <span className={'break-words' + (unread && marksUnread ? ' font-semibold' : '')}>{withFullStop(notification.message)}</span>
                        <RepeatCount className="ml-1.5 text-secondary" count={count} />
                        {notification.details?.length ? (
                          <div className="mt-1" data-notification-details={notification.id}>
                            <DialogDetails summary={NOTIFICATION_CENTER_COPY.details}>
                              <ul className="space-y-1 text-[12px] leading-4">
                                {notification.details.map((detail, detailIndex) => (
                                  <li className="break-words [overflow-wrap:anywhere]" key={detailIndex}>
                                    {detail.layerName ? <span>“{detail.layerName}” — </span> : null}{detail.message}
                                  </li>
                                ))}
                              </ul>
                            </DialogDetails>
                          </div>
                        ) : null}
                      </div>
                      {actionOffered && notification.action ? (
                        <button
                          className="btn btn-quiet focus-ring mo-press h-7 shrink-0 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                          onClick={() => {
                            // Its card, if still up, offers the same thing; a standing condition keeps its card until it ends.
                            if (notification.ending.kind !== 'condition') onDismiss(notification.id);
                            notification.action?.run();
                          }}
                          type="button"
                        >
                          {notification.action.label}
                        </button>
                      ) : null}
                      {actionOffered && notification.action?.second ? (
                        <button
                          className="btn btn-quiet focus-ring mo-press h-7 shrink-0 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                          onClick={() => {
                            if (notification.ending.kind !== 'condition') onDismiss(notification.id);
                            notification.action?.second?.run();
                          }}
                          type="button"
                        >
                          {notification.action.second.label}
                        </button>
                      ) : null}
                      <span className="shrink-0 whitespace-nowrap py-1.5 text-[11px] leading-4 tabular-nums text-secondary" title={exactTimeTitle(notification.createdAt)}>{notificationAgeLabel(notification.createdAt)}</span>
                    </div>
                  </Fragment>
                ))}
              </div>
            </div>
          ) : null}
          <Tooltip content={NOTIFICATION_CENTER_COPY.title} shortcut="F8" side="top">
            <button
              aria-controls={open ? panelId : undefined}
              aria-expanded={open}
              aria-label={'Recent notifications, ' + rows.length.toString() + ' total' + (errorCount > 0 ? ', ' + countNoun(errorCount, 'error') : '') + (live.hidden > 0 ? ', ' + NOTIFICATION_CENTER_COPY.liveOverflow(live.hidden) : '')}
              className="btn focus-ring mo-press floating-material group relative grid h-9 w-9 place-items-center rounded-floating text-secondary shadow-xl shadow-black/30 ring-1 ring-inset ring-border transition-colors duration-150 ease-pro hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
              aria-keyshortcuts="F8"
              onClick={() => { if (open) closePanel(); else setOpen(true); }}
              ref={triggerRef}
              type="button"
            >
              {/* E2-1: a 28 px ghost icon inside the 36 px floating capsule, like the view bar's controls beside it. */}
              <span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded transition-colors duration-150 ease-pro group-hover:bg-hover">
                <Bell className="h-3.5 w-3.5" />
              </span>
              {/* One badge, one meaning. Notices waiting behind the two cards are in the accessible name and the panel. */}
              {unseenErrorCount > 0 ? <span aria-hidden="true" data-notification-unseen-error="true" className="numeric absolute -right-1 -top-1 min-w-4 rounded-full bg-danger-surface-strong px-1 text-center text-[11px] font-semibold leading-4 text-primary">{unseenErrorCount}</span> : null}
            </button>
          </Tooltip>
        </div>
      ) : null}
    </>
  );
}

function RepeatCount({ className, count }: { className: string; count: number }) {
  if (count <= 1) return null;
  return <span className={'numeric text-[11px] ' + className}><span aria-hidden="true">×{count}</span><span className="sr-only">{NOTIFICATION_CENTER_COPY.repeated(count)}</span></span>;
}

function NotificationToast({
  arrives,
  messageId,
  notification,
  onDismiss,
  onShowDetails,
}: {
  arrives: 'down' | 'up';
  messageId: string;
  notification: EditorNotification;
  onDismiss: (id: number) => void;
  onShowDetails?: (id: number) => void;
}) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const repeatCount = notification.count ?? 1;
  const previousCount = useRef(repeatCount);
  useEffect(() => {
    if (repeatCount <= previousCount.current) {
      previousCount.current = repeatCount;
      return;
    }
    previousCount.current = repeatCount;
    const card = cardRef.current;
    if (!card) return;
    // Replay the light wash and, for a repeated refusal, a gentle horizontal nudge so the standing card answers again.
    card.classList.remove('mo-glow');
    void card.offsetWidth;
    card.classList.add('mo-glow');
    const nudge = notification.tone === 'refused' ? playMotion(card, 'nudge') : null;
    return () => { nudge?.cancel(); };
  }, [notification.tone, repeatCount]);
  const detailCount = notification.details?.length ?? 0;
  const second = notification.action?.second;
  const actions = (
    <>
      {notification.action ? (
        <button
          className="btn btn-quiet focus-ring mo-press pointer-events-auto min-h-8 shrink-0 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
          onClick={() => {
            onDismiss(notification.id);
            notification.action?.run();
          }}
          type="button"
        >
          {notification.action.label}
        </button>
      ) : null}
      {second ? (
        <button
          className="btn btn-quiet focus-ring mo-press pointer-events-auto min-h-8 shrink-0 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
          onClick={() => {
            onDismiss(notification.id);
            second.run();
          }}
          type="button"
        >
          {second.label}
        </button>
      ) : null}
    </>
  );
  return (
    <div className={TOAST_CARD_CLASS + ' ' + TOAST_MARK_CLASS[NOTICE_KINDS[notification.tone].mark]} ref={cardRef} style={ARRIVES[arrives]}>
      {toneIcon(notification.tone, true)}
      {second ? (
        // Two buttons beside the sentence would squeeze it into a scrolling column, so they sit under it.
        <div className="grid min-w-0 gap-1.5 py-1.5">
          <span className={EDITOR_NOTICE_MESSAGE_CLASS} id={messageId}>{withFullStop(notification.message)}</span>
          <div className="flex flex-wrap gap-1.5">{actions}</div>
        </div>
      ) : <span className={EDITOR_NOTICE_MESSAGE_CLASS} id={messageId}>{withFullStop(notification.message)}</span>}
      {notification.tone !== 'success' ? <RepeatCount className="shrink-0" count={notification.count ?? 1} /> : null}
      {detailCount > 0 && onShowDetails ? (
        <button
          aria-label={NOTIFICATION_CENTER_COPY.showDetailsLabel(detailCount)}
          className="btn btn-quiet focus-ring mo-press pointer-events-auto min-h-8 shrink-0 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
          onClick={() => onShowDetails(notification.id)}
          type="button"
        >
          {NOTIFICATION_CENTER_COPY.details}
        </button>
      ) : null}
      {second ? null : actions}
      <Tooltip content="Dismiss">
        <IconButton
          className="pointer-events-auto [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
          label={'Dismiss notification: ' + notification.message}
          onClick={() => onDismiss(notification.id)}
          size="sm"
        >
          <X aria-hidden="true" className="h-3.5 w-3.5" />
        </IconButton>
      </Tooltip>
    </div>
  );
}
