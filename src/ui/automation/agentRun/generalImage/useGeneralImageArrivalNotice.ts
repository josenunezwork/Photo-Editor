import { useEffect, useRef, useState } from 'react';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';

export interface GeneralImageArrivalNoticeInput {
  readonly taskId: string | null;
  readonly candidateId: string | null;
  readonly activeResultPhase: boolean;
  readonly container: HTMLElement | null;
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

  useEffect(() => {
    if (!taskId || !candidateId || !activeResultPhase) {
      if (awayWaitingReturn) setAwayWaitingReturn(false);
      restoreTitleAndNotification();
      if (!taskId) announcedKey.current = null;
      return undefined;
    }
    const key = `${taskId}:${candidateId}`;
    if (announcedKey.current === key) return undefined;
    announcedKey.current = key;
    if (!isPersonAway(container)) return undefined;

    setAwayWaitingReturn(true);
    if (typeof document !== 'undefined') {
      const clean = stripReadyPrefix(document.title);
      baseTitle.current = clean;
      document.title = `${COPY.awayTitlePrefix}${clean}`;
    }
    if (typeof Notification === 'function' && Notification.permission === 'granted') {
      try {
        activeNotification.current = new Notification(COPY.notificationTitle, {
          body: COPY.notificationBody,
          tag: 'gimpshop-engine-ready',
        });
      } catch {
        activeNotification.current = null;
      }
    }
    return undefined;
  }, [activeResultPhase, awayWaitingReturn, candidateId, container, taskId]);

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
