import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';

import { ShopReady } from '@/ui/icons/glyphs/place';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { ProgressStatus } from '@/ui/projects/ProgressStatus';
import { GHOST, ICON_GHOST } from '@/ui/projects/projectButtonStyles';

import {
  activeProjectShopReadyId,
  dismissProjectShopReady,
  ensureShopReadyUndoStep,
  isAnyProjectShopReadyRunning,
  isProjectShopReadyRunning,
  readProjectShopReady,
  refuseIfShopReadyRunning,
  SHOP_READY_CANCELLING,
  SHOP_READY_RUNNING_REFUSAL,
  shopReadyEndedSummary,
  stopProjectShopReady,
  subscribeProjectShopReady,
} from './shop-ready-lazy/shopReadyRunState';

export { dismissProjectShopReady, isAnyProjectShopReadyRunning, isProjectShopReadyRunning, refuseIfShopReadyRunning, SHOP_READY_RUNNING_REFUSAL };

/** Subscribes a project page to whether Make Shop-Ready is running here or on another project. */
export function useProjectShopReadyState(projectId: string) {
  const activeId = useSyncExternalStore(subscribeProjectShopReady, activeProjectShopReadyId);
  const showing = useSyncExternalStore(
    subscribeProjectShopReady,
    useCallback(() => readProjectShopReady(projectId) !== null, [projectId]),
  );
  const running = activeId === projectId;
  return { running, showing, elsewhere: activeId !== null && !running, refusal: running ? SHOP_READY_RUNNING_REFUSAL : null };
}

function restoreProjectFocus(): void {
  const detail = document.querySelector<HTMLElement>('[data-project-detail]');
  if (!detail) return;
  const target = detail.querySelector<HTMLElement>(
    '[data-catalogue-band], [data-project-photo-target][tabindex="0"], [data-project-photo-target], button:not([disabled])',
  );
  target?.focus({ preventScroll: true });
}

export interface ProjectShopReadyLineProps {
  readonly projectId: string;
  readonly onShow: () => void;
}

/**
 * One quiet status line on the project page while Make Shop-Ready runs behind it or waits with its result.
 * Matches the Ask drafts bar (`data-ask-set-grid-bar`) and takes its full height at once so closing the window
 * does not move photos under the pointer.
 */
export function ProjectShopReadyLine({ onShow, projectId }: ProjectShopReadyLineProps) {
  const run = useSyncExternalStore(
    subscribeProjectShopReady,
    useCallback(() => readProjectShopReady(projectId), [projectId]),
  );
  const sectionRef = useRef<HTMLElement | null>(null);
  const hadFocusRef = useRef(false);
  const awayChange = run?.endedAway ? run.outcome?.change ?? null : null;
  useEffect(() => {
    if (awayChange) ensureShopReadyUndoStep(projectId, awayChange);
  }, [awayChange, projectId]);
  useEffect(() => {
    if (run || !hadFocusRef.current) return;
    hadFocusRef.current = false;
    if (!document.activeElement || document.activeElement === document.body) restoreProjectFocus();
  }, [run]);
  if (!run) return null;

  const total = run.refs.length;
  const { finished, held, made } = run.progress;
  const isDone = run.outcome !== null;
  const line = isDone
    ? shopReadyEndedSummary(made.length, held.length, run.outcome.stopped)
    : run.stopping
      ? SHOP_READY_CANCELLING
      : `Making photos shop-ready: ${finished.toLocaleString()} of ${total.toLocaleString()}`;
  const markProgress = !isDone && !run.stopping && finished > 0 && total > 0 ? finished / total : null;

  return (
    <section
      aria-label={`Make Shop-Ready: ${line}`}
      className="mt-2 flex min-h-9 w-full min-w-0 items-center gap-2 rounded-panel bg-panel pl-3 pr-1 text-[13px] text-primary"
      data-project-shop-ready-line={isDone ? 'done' : 'running'}
      onBlur={(event) => {
        if (!sectionRef.current?.contains(event.relatedTarget as Node | null)) hadFocusRef.current = false;
      }}
      onFocus={() => { hadFocusRef.current = true; }}
      ref={sectionRef}
    >
      {isDone
        ? <ShopReady aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-secondary" />
        : <BusyMark progress={markProgress} size={14} />}
      <ProgressStatus
        className="min-w-0 flex-1 truncate tabular-nums"
        done={isDone ? undefined : finished}
        phase={isDone || run.stopping ? null : 'making'}
        text={line}
        title={line}
        total={isDone ? undefined : total}
      />
      <span className="flex shrink-0 items-center gap-1">
        <button className={GHOST} data-project-shop-ready-line-show="true" onClick={onShow} type="button">Show</button>
        {isDone ? (
          <button
            aria-label="Close"
            className={ICON_GHOST}
            data-project-shop-ready-line-close="true"
            onClick={() => dismissProjectShopReady(projectId)}
            title="Close"
            type="button"
          >
            <X aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        ) : (
          <button
            aria-disabled={run.stopping || undefined}
            className={GHOST}
            data-project-shop-ready-line-stop="true"
            onClick={() => { if (!run.stopping) stopProjectShopReady(projectId); }}
            type="button"
          >
            Stop and Undo
          </button>
        )}
      </span>
    </section>
  );
}
