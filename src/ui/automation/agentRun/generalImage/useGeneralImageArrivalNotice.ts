import { useEffect, useRef, useState } from 'react';
import { APP_NAME } from '@/lib/brand';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';

export interface GeneralImageArrivalNoticeInput {
  readonly taskId: string | null;
  readonly candidateId: string | null;
  readonly activeResultPhase: boolean;
  readonly container: HTMLElement | null;
  /** The run stopped on a question or failed. Optional so existing callers keep the ready notice only. */
  readonly stop?: GeneralImageStopNotice | null;
}

export interface GeneralImageStopNotice {
  readonly kind: 'question' | 'stopped';
  /** Changes for each new question or failure so each one is announced once. */
  readonly id: string;
  /** The person's request, shortened to fit a notification. */
  readonly request: string;
  /** Short plain reason, used by the stopped notice only. */
  readonly reason?: string;
}

const MAX_REQUEST_CHARS = 60;
const MAX_REASON_CHARS = 80;

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/** The three tagged notices; a later one replaces an earlier one. */
export function generalImageNoticeContent(stop: GeneralImageStopNotice | null | undefined): { title: string; body: string; tag: string } {
  if (stop?.kind === 'question') {
    const request = clip(stop.request, MAX_REQUEST_CHARS) || 'Your photo edit';
    return { title: `${request} needs a quick answer`, body: `Return to ${APP_NAME} to answer before it times out.`, tag: 'gimpshop-engine-question' };
  }
  if (stop?.kind === 'stopped') {
    const request = clip(stop.request, MAX_REQUEST_CHARS) || 'Your photo edit';
    const reason = clip(stop.reason ?? '', MAX_REASON_CHARS);
    return { title: reason ? `${request} stopped: ${reason}` : `${request} stopped`, body: `Return to ${APP_NAME} to see what happened.`, tag: 'gimpshop-engine-stopped' };
  }
  return { title: COPY.notificationTitle, body: COPY.notificationBody, tag: 'gimpshop-engine-ready' };
}

function stripReadyPrefix(title: string): string {
  return title.startsWith(COPY.awayTitlePrefix) ? title.slice(COPY.awayTitlePrefix.length) : title;
}

function isScrolledAway(container: HTMLElement | null): boolean {
  if (!container) return false;
  const scrollBody = container.querySelector<HTMLElement>('[data-general-image-body="true"]');
  if (scrollBody && scrollBody.scrollTop > 120) return true;
  if (typeof window === 'undefined' || window.innerHeight <= 0 || window.innerWidth <= 0) return false;
  const rect = container.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;
  return rect.bottom <= 0 || rect.top >= window.innerHeight || rect.right <= 0 || rect.left >= window.innerWidth;
}

function isPersonAway(container: HTMLElement | null): boolean {
  if (typeof document !== 'undefined' && document.hidden) return true;
  return isScrolledAway(container);
}

/**
 * Marks the document title and, only when Notification permission is already granted, sends one ready notice
 * when a keepable result arrives while the tab is hidden or Ask is scrolled out of view. Never requests permission.
 */
export function useGeneralImageArrivalNotice({
  taskId,
  candidateId,
  activeResultPhase,
  container,
  stop = null,
}: GeneralImageArrivalNoticeInput): boolean {
  const [awayWaitingReturn, setAwayWaitingReturn] = useState(false);
  const announcedKey = useRef<string | null>(null);
  const baseTitle = useRef<string | null>(null);
  const activeNotification = useRef<{ close?: () => void } | null>(null);

  const restoreTitleAndNotification = () => {
    if (typeof document !== 'undefined' && baseTitle.current !== null) {
      if (document.title.startsWith(COPY.awayTitlePrefix)) {
        document.title = stripReadyPrefix(document.title) || baseTitle.current;
      }
      baseTitle.current = null;
    }
    try { activeNotification.current?.close?.(); } catch { /* Closing a dismissed notification is a no-op. */ }
    activeNotification.current = null;
  };

  const stopKind = stop?.kind ?? null;
  const stopId = stop?.id ?? null;
  const stopRequest = stop?.request ?? '';
  const stopReason = stop?.reason;

  useEffect(() => {
    if (!taskId) {
      if (awayWaitingReturn) setAwayWaitingReturn(false);
      restoreTitleAndNotification();
      announcedKey.current = null;
      return undefined;
    }
    let key: string;
    let notice: GeneralImageStopNotice | null = null;
    if (stopKind && stopId !== null) {
      notice = { kind: stopKind, id: stopId, request: stopRequest, reason: stopReason };
      key = `${taskId}:${stopKind}:${stopId}`;
    } else if (candidateId && activeResultPhase) {
      key = `${taskId}:${candidateId}`;
    } else {
      if (awayWaitingReturn) setAwayWaitingReturn(false);
      restoreTitleAndNotification();
      return undefined;
    }
    if (announcedKey.current === key) return undefined;
    announcedKey.current = key;
    if (!isPersonAway(container)) return undefined;

    setAwayWaitingReturn(true);
    if (typeof document !== 'undefined') {
      const clean = stripReadyPrefix(document.title);
      baseTitle.current = baseTitle.current ?? clean;
      document.title = `${COPY.awayTitlePrefix}${clean}`;
    }
    // A later notice replaces an earlier one: close it before showing the next.
    try { activeNotification.current?.close?.(); } catch { /* Closing a dismissed notification is a no-op. */ }
    activeNotification.current = null;
    if (typeof Notification === 'function' && Notification.permission === 'granted') {
      const content = generalImageNoticeContent(notice);
      try {
        const notification = new Notification(content.title, { body: content.body, tag: content.tag });
        // Clicking the notice brings the editor forward, as a finished run's notice does; the host's focus never throws.
        notification.onclick = () => getPlatformHost().window.focus();
        activeNotification.current = notification;
      } catch {
        activeNotification.current = null;
      }
    }
    return undefined;
  }, [activeResultPhase, awayWaitingReturn, candidateId, container, stopId, stopKind, stopReason, stopRequest, taskId]);

  useEffect(() => {
    if (!awayWaitingReturn) return undefined;
    const checkReturned = () => {
      if (isPersonAway(container)) return;
      restoreTitleAndNotification();
      setAwayWaitingReturn(false);
    };
    const scrollBody = container?.querySelector<HTMLElement>('[data-general-image-body="true"]') ?? null;
    document.addEventListener('visibilitychange', checkReturned);
    window.addEventListener('focus', checkReturned);
    window.addEventListener('scroll', checkReturned, { passive: true });
    scrollBody?.addEventListener('scroll', checkReturned, { passive: true });
    return () => {
      document.removeEventListener('visibilitychange', checkReturned);
      window.removeEventListener('focus', checkReturned);
      window.removeEventListener('scroll', checkReturned);
      scrollBody?.removeEventListener('scroll', checkReturned);
    };
  }, [awayWaitingReturn, container]);

  useEffect(() => () => {
    restoreTitleAndNotification();
  }, []);

  return awayWaitingReturn;
}
