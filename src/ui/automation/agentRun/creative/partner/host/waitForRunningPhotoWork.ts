import type { LinkedReadResult } from '@/lib/library/linkedSource';
import { canvasDraftUndoLabel } from '@/lib/shell/canvasDraftUndo';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { hasLiveRasterGesture, liveRasterGestureSettled, useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { saveIsWaiting } from '@/ui/canvas/hooks/saveAfterWork';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';

export type RunningPhotoWorkKind = 'fill' | 'edit';

export type RunningPhotoWorkOutcome =
  | { readonly status: 'none' }
  | { readonly status: 'completed' }
  | { readonly status: 'cancelled'; readonly reason: string }
  | { readonly status: 'failed'; readonly reason: string }
  | { readonly status: 'abandoned' };

export const PHOTO_WORK_WAIT_COPY = Object.freeze({
  waitingButton: 'Waiting…',
  waitingForFill: 'Waiting for the fill to finish…',
  waitingForEdit: 'Waiting for the current edit to finish…',
  fillCanceled: 'Not saved. The fill was canceled.',
  fillUnclear: 'Not saved. Could not tell what to remove.',
  fillFailed: 'Not saved. The fill could not finish.',
  editCanceled: 'Not saved. The current edit was canceled.',
  fillStillRunning: 'Not saved yet. The fill is still running.',
  editStillRunning: 'Not saved yet. The current edit is still running.',
  notSavedWithReason: (reason: string) => (reason.startsWith('Not saved.') ? reason : `Not saved. ${reason}`),
  nextMissing: 'The original file could not be found.',
  nextNoAccess: PROJECT_LINKED_COPY.exportReadDenied,
  nextCanceled: 'Opening was canceled.',
});

const TAKE_OUT_BUSY_SELECTOR = '[data-ask-take-out="looking"], [data-ask-take-out="filling"]';
const CANVAS_BUSY_SELECTOR = '#canvas-workspace[aria-busy="true"]';
const NOTICE_SELECTOR = '[data-notification-tone], [data-plain-notice]';
const POLL_MS = 25;
/** Brief quiet window so hand-offs (Ask click lookup -> fill -> canvas busy) settle as one piece of work. */
const SETTLE_MS = 60;
const MAX_WAIT_MS = 120_000;

function withPeriod(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  return /[.?!…]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

interface VisibleNotice {
  readonly tone: string;
  readonly message: string;
}

function readNoticeElement(card: Element): VisibleNotice | null {
  const tone = card.getAttribute('data-notification-tone') ?? card.getAttribute('data-plain-notice') ?? '';
  const labelledBy = card.getAttribute('aria-labelledby');
  const messageNode = (labelledBy ? window.document.getElementById(labelledBy) : null)
    ?? card.querySelector('[role="alert"], [role="status"], span');
  const message = messageNode?.textContent?.trim() ?? '';
  return message ? { tone, message } : null;
}

/** Captures notices already on screen so a failure/cancel toast shown while waiting can be told apart from old ones. */
export function snapshotVisibleNotices(): Map<Element, string> {
  const seen = new Map<Element, string>();
  if (typeof window === 'undefined') return seen;
  for (const card of window.document.querySelectorAll(NOTICE_SELECTOR)) {
    seen.set(card, card.textContent ?? '');
  }
  return seen;
}

/** Returns the newest notice added or updated since `seenBefore`. */
export function readNewestNoticeSince(seenBefore: ReadonlyMap<Element, string>): VisibleNotice | null {
  if (typeof window === 'undefined') return null;
  const cards = [...window.document.querySelectorAll(NOTICE_SELECTOR)];
  for (let index = cards.length - 1; index >= 0; index -= 1) {
    const card = cards[index]!;
    if (seenBefore.get(card) === (card.textContent ?? '')) continue;
    const parsed = readNoticeElement(card);
    if (parsed) return parsed;
  }
  return null;
}

/** Reports whether the open photo currently has an in-flight fill, worker filter, live stroke, or queued save. */
export function readRunningPhotoWork(): RunningPhotoWorkKind | null {
  if (typeof window !== 'undefined') {
    if (window.document.querySelector(TAKE_OUT_BUSY_SELECTOR) !== null) return 'fill';
    if (window.document.querySelector(CANVAS_BUSY_SELECTOR) !== null) {
      const label = canvasDraftUndoLabel()?.toLowerCase() ?? '';
      return label.includes('fill') ? 'fill' : 'edit';
    }
  }
  if (hasLiveRasterGesture() || saveIsWaiting()) return 'edit';
  const tabs = useDocumentTabsStore.getState();
  if (tabs.busy || tabs.arrivingTabId !== null || tabs.transitioning) return 'edit';
  return null;
}

function didNewEditLand(
  startDoc: Document,
  startTop: Command | undefined,
  startUndoStack: readonly Command[],
): boolean {
  const { document: nowDoc, history } = useEditorStore.getState();
  if (!nowDoc || nowDoc.id !== startDoc.id) return false;
  const nowTop = history.undoStack.at(-1);
  if (nowTop !== undefined && nowTop !== startTop && !startUndoStack.includes(nowTop)) return true;
  return nowDoc !== startDoc && nowDoc.revision > startDoc.revision && history.undoStack.length >= startUndoStack.length;
}

/**
 * Waits for an in-flight edit on the open photo to finish before saving or moving on.
 * Reports whether the edit landed (`completed`), failed/canceled (with a plain reason), or was abandoned because
 * the person left the photo or Ask.
 */
export function waitForRunningPhotoWork(
  startDoc: Document,
  stillActive: () => boolean,
): Promise<RunningPhotoWorkOutcome> {
  const kind = readRunningPhotoWork();
  if (kind === null) return Promise.resolve({ status: 'none' });

  const startUndoStack = [...useEditorStore.getState().history.undoStack];
  const startTop = startUndoStack.at(-1);
  const seenNotices = snapshotVisibleNotices();

  return new Promise<RunningPhotoWorkOutcome>((resolve) => {
    let settled = false;
    let quietSince: number | null = null;
    let gestureWait = false;
    let observer: MutationObserver | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let maxTimer: ReturnType<typeof setTimeout> | null = null;
    let unsubscribeEditor: (() => void) | null = null;
    let unsubscribeTabs: (() => void) | null = null;

    const finish = (outcome: RunningPhotoWorkOutcome) => {
      if (settled) return;
      settled = true;
      observer?.disconnect();
      if (pollTimer !== null) clearInterval(pollTimer);
      if (settleTimer !== null) clearTimeout(settleTimer);
      if (maxTimer !== null) clearTimeout(maxTimer);
      unsubscribeEditor?.();
      unsubscribeTabs?.();
      resolve(outcome);
    };

    const evaluateEnded = () => {
      if (!stillActive() || useEditorStore.getState().hubOpen || useEditorStore.getState().document?.id !== startDoc.id) {
        finish({ status: 'abandoned' });
        return;
      }
      if (didNewEditLand(startDoc, startTop, startUndoStack)) {
        finish({ status: 'completed' });
        return;
      }
      const takeOutStage = typeof window !== 'undefined'
        ? window.document.querySelector('[data-ask-take-out]')?.getAttribute('data-ask-take-out') ?? null
        : null;
      const notice = readNewestNoticeSince(seenNotices);
      const isCanceled = takeOutStage === 'rests'
        || (notice !== null && /\bcancel(?:ed|led)\b/i.test(notice.message));
      if (isCanceled) {
        finish({
          status: 'cancelled',
          reason: kind === 'fill' ? PHOTO_WORK_WAIT_COPY.fillCanceled : PHOTO_WORK_WAIT_COPY.editCanceled,
        });
        return;
      }
      if (notice && notice.tone !== 'success') {
        finish({
          status: 'failed',
          reason: PHOTO_WORK_WAIT_COPY.notSavedWithReason(withPeriod(notice.message)),
        });
        return;
      }
      if (takeOutStage === 'unclear') {
        finish({ status: 'failed', reason: PHOTO_WORK_WAIT_COPY.fillUnclear });
        return;
      }
      // A click that changed nothing, a queued save or a tab that settled leaves no new step and no notice: nothing failed.
      finish(kind === 'fill' ? { status: 'failed', reason: PHOTO_WORK_WAIT_COPY.fillFailed } : { status: 'completed' });
    };

    const check = () => {
      if (settled) return;
      if (!stillActive() || useEditorStore.getState().hubOpen || useEditorStore.getState().document?.id !== startDoc.id) {
        finish({ status: 'abandoned' });
        return;
      }
      if (hasLiveRasterGesture()) {
        quietSince = null;
        if (settleTimer !== null) { clearTimeout(settleTimer); settleTimer = null; }
        if (!gestureWait) {
          gestureWait = true;
          void liveRasterGestureSettled(Infinity).then(() => { gestureWait = false; check(); });
        }
        return;
      }
      if (readRunningPhotoWork() !== null) {
        quietSince = null;
        if (settleTimer !== null) { clearTimeout(settleTimer); settleTimer = null; }
        return;
      }
      const now = Date.now();
      if (quietSince === null) {
        quietSince = now;
        settleTimer = setTimeout(() => { settleTimer = null; check(); }, SETTLE_MS);
        return;
      }
      if (now - quietSince >= SETTLE_MS) evaluateEnded();
    };

    unsubscribeEditor = useEditorStore.subscribe(check);
    unsubscribeTabs = useDocumentTabsStore.subscribe(check);
    if (typeof MutationObserver !== 'undefined' && typeof window !== 'undefined' && window.document.body) {
      observer = new MutationObserver(check);
      observer.observe(window.document.body, {
        attributes: true,
        attributeFilter: ['aria-busy', 'data-ask-take-out'],
        childList: true,
        subtree: true,
      });
    }
    pollTimer = setInterval(check, POLL_MS);
    maxTimer = setTimeout(() => {
      finish({
        status: 'failed',
        reason: kind === 'fill' ? PHOTO_WORK_WAIT_COPY.fillStillRunning : PHOTO_WORK_WAIT_COPY.editStillRunning,
      });
    }, MAX_WAIT_MS);
    check();
  });
}

export function formatNextNotOpened(baseMessage: string, reason?: string): string {
  const trimmed = reason?.trim();
  if (!trimmed) return baseMessage;
  return `${baseMessage} ${withPeriod(trimmed)}`;
}

export function linkedReadFailureReason(read: Exclude<LinkedReadResult, { ok: true }>): string | undefined {
  if (read.reason === 'missing') return PHOTO_WORK_WAIT_COPY.nextMissing;
  if (read.reason === 'replaced') return read.error.message;
  if (read.reason === 'denied' || read.reason === 'no-access') return PHOTO_WORK_WAIT_COPY.nextNoAccess;
  if (read.reason === 'cancelled') return PHOTO_WORK_WAIT_COPY.nextCanceled;
  return undefined;
}
