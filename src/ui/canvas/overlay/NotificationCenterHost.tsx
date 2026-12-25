import { Suspense, useCallback, useEffect, useState } from 'react';
import { notificationsInTurn, type EditorNotification } from '@/lib/platform/notifications';
import { notificationAutoDismissDelay } from '@/lib/platform/notificationTiming';
import { retryableLazy } from '@/lib/platform/retryableLazy';
import { EDITOR_NOTICE_CLASS, EDITOR_NOTICE_MESSAGE_CLASS, EditorNotice } from '@/ui/layout/EditorNoticeSeat';
import { LazySurfaceBoundary } from '@/ui/layout/LazySurfaceBoundary';
import type { NotificationCenterProps } from './NotificationCenter';
import { liveNotificationSlice } from './notificationCenterMount';

const Center = retryableLazy(async () => ({ default: (await import('./NotificationCenter')).NotificationCenter }));

const BUTTON_CLASS = 'btn btn-quiet focus-ring mo-press pointer-events-auto min-h-8 shrink-0 rounded bg-button-fill px-2.5 font-medium';

/** One notice drawn with start-up code only: the message, its own action and Close. */
function PlainNotice({ notice, onDismiss }: { notice: EditorNotification; onDismiss: (id: number) => void }) {
  const delay = notificationAutoDismissDelay(notice);
  const { id, action } = notice;
  useEffect(() => {
    if (delay === null) return;
    const timer = setTimeout(() => onDismiss(id), delay);
    return () => clearTimeout(timer);
  }, [delay, id, onDismiss]);
  return <div className={EDITOR_NOTICE_CLASS + ' bg-panel ' + (notice.tone === 'error' ? 'border-danger' : 'border-border')} data-plain-notice={notice.tone}>
    <span className={EDITOR_NOTICE_MESSAGE_CLASS} role={notice.tone === 'error' ? 'alert' : 'status'}>{notice.message}</span>
    {action ? <button className={BUTTON_CLASS} onClick={() => { onDismiss(id); action.run(); }} type="button">{action.label}</button> : null}
    <button className={BUTTON_CLASS} onClick={() => onDismiss(id)} type="button">Close</button>
  </div>;
}

/** The notices alone. A new notice or a returning connection asks for the full center again. */
function PlainNotices({ active, onDismiss, onRetry }: Pick<NotificationCenterProps, 'active' | 'onDismiss'> & { onRetry?: () => void }) {
  const newest = active.reduce((id, notice) => Math.max(id, notice.id), 0);
  const [failedAt] = useState(newest);
  useEffect(() => { if (newest > failedAt) onRetry?.(); }, [failedAt, newest, onRetry]);
  useEffect(() => {
    if (!onRetry) return;
    window.addEventListener('online', onRetry);
    return () => window.removeEventListener('online', onRetry);
  }, [onRetry]);
  return <EditorNotice>{liveNotificationSlice(notificationsInTurn(active)).shown.map(notice => <PlainNotice key={notice.id} notice={notice} onDismiss={onDismiss} />)}</EditorNotice>;
}

/**
 * The notification center, on demand. The notice waiting for it is often itself about a file that could not load, so
 * a failed load shows that notice in plain form: a card about the center would hide what went wrong.
 */
export function NotificationCenterHost(props: NotificationCenterProps) {
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => { Center.retry(); setAttempt(count => count + 1); }, []);
  const plain = { active: props.active, onDismiss: props.onDismiss };
  return <LazySurfaceBoundary key={attempt} loadFailure={<PlainNotices {...plain} onRetry={retry} />} name="Notifications" presentation="corner">
    <Suspense fallback={attempt > 0 ? <PlainNotices {...plain} /> : null}><Center {...props} /></Suspense>
  </LazySurfaceBoundary>;
}
