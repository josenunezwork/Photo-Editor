import type { ShowNotification } from '@/lib/platform/notifications';
import { hasOpenModalLayer } from '@/lib/shell/focusLayer';
import { getHubOpenTransitionFrame } from '@/lib/shell/hubOpenTransition';
import { isEditableTarget } from '@/lib/shell/shortcutBoundaries';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { ToastAction } from '@/ui/canvas/CanvasActionsContext';
import { OPEN_BATCH_NOTICE_POLICY } from './openImportCopy';

/** An opening that starts now would be refused, because another tab is loading. */
export function tabsAreBusy(): boolean {
  const { busy, transitioning } = useDocumentTabsStore.getState();
  return busy || transitioning;
}

/**
 * The hub closes before the photo opened from it is painted; until then the person still sees the start screen, and a
 * drop is made on it. A frame with a document's id covers a change of tabs instead.
 */
export function startScreenShows(): boolean {
  const arriving = getHubOpenTransitionFrame();
  return useEditorStore.getState().hubOpen || (arriving !== null && arriving.documentId === undefined);
}

function hasDroppedFiles(transfer: DataTransfer): boolean {
  if ((transfer.files?.length ?? 0) > 0) return true;
  return Array.from(transfer.items ?? []).some((item) => item.kind === 'file');
}

/**
 * File drops that arrive while another photo is loading: any drop on the start screen, an Option+drop,
 * or any drop carrying files or folders. The busy fence lets them through so `handleCanvasDrop` can queue
 * them in `inOpeningTurn` in drop order instead of silently losing them.
 */
export function dropWaitsItsTurn(event: Event): boolean {
  if (event.type !== 'drop' || hasOpenModalLayer()) return false;
  const drag = event as DragEvent;
  const transfer = drag.dataTransfer;
  if (!transfer || !Array.from(transfer.types ?? []).includes('Files')) return false;
  return startScreenShows() || drag.altKey || hasDroppedFiles(transfer);
}

/** Cmd+O / Ctrl+O opens another photo in its own tab, so it may run while one is loading. */
export function isOpenShortcut(event: Event): boolean {
  return event instanceof KeyboardEvent && event.type === 'keydown' && !event.repeat && !event.isComposing
    && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'o'
    && !hasOpenModalLayer() && !isEditableTarget(event.target);
}

/** Resolves once no tab transition holds the editor, or right away if `signal` aborts. */
export function untilTabsAreIdle(signal?: AbortSignal): Promise<void> {
  if (!tabsAreBusy() || signal?.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = () => {
      stop();
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const stop = useDocumentTabsStore.subscribe(() => {
      if (!tabsAreBusy()) done();
    });
    signal?.addEventListener('abort', done, { once: true });
    if (!tabsAreBusy() || signal?.aborted) done();
  });
}

let last: Promise<void> | null = null;
let waiting = 0;

/** True when at least one more photo is already queued behind the current opening turn. */
export function hasPendingOpeningTurn(): boolean {
  return waiting > 0;
}

/** A file that failed to open belongs to no document tab, so its notice stays visible across later opens. */
export function showOpenFailure(showToast: ShowNotification, message: string, action?: ToastAction): void {
  showToast(message, 'error', action, undefined, OPEN_BATCH_NOTICE_POLICY);
}

/**
 * Opens photos one after another in the order asked, since only one tab transition may hold the editor at a time.
 * With nothing running or queued before it, `open` starts in this same call, not a tick later.
 */
export function inOpeningTurn<T>(open: () => Promise<T>): Promise<T> {
  const mustWait = last !== null || tabsAreBusy();
  const previous = last;
  let turn: Promise<T>;
  if (mustWait) {
    waiting += 1;
    turn = (previous ?? Promise.resolve()).then(async () => {
      while (tabsAreBusy()) await untilTabsAreIdle();
      waiting = Math.max(0, waiting - 1);
      return open();
    });
  } else {
    try {
      turn = open();
    } catch (error) {
      return Promise.reject(error);
    }
  }
  const settled: Promise<void> = turn.then(() => undefined, () => undefined).then(() => {
    if (last === settled) last = null;
  });
  last = settled;
  return turn;
}
