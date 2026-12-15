import { useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';

import type { ExportFormat } from '@/lib/export/encode';
import type { ExportSizeTarget } from '@/lib/export/workspace';
import type { ExportScope } from '@/ui/canvas/CanvasActionsContext';
import type { ExportQueueDraft } from './exportWorkspaceModel';
import type { ExportDialogVisit, ExportSourceReview } from './useExportSourceReview';
import { EXPORT_WIDTH_SET_OWNER_COPY as COPY } from './exportWidthSetOwnerCopy';

/** Committed correspondence for a UI queue replacement, never export or persistence authority. */
export interface ExportWidthSetContext {
  readonly visit: ExportDialogVisit;
  readonly review: ExportSourceReview | null;
  readonly queue: ExportQueueDraft;
  readonly scope: ExportScope;
  readonly width: number | null;
  readonly height: number | null;
  readonly fileName: string;
  readonly format: ExportFormat;
  /** The largest scale that can be saved in every chosen format. */
  readonly maxScale: number;
  readonly unavailableReason: string | null;
  readonly isLive: () => boolean;
}

export function sameExportWidthSetContext(expected: ExportWidthSetContext, current: ExportWidthSetContext): boolean {
  return expected.visit === current.visit && expected.visit.active
    && expected.review === current.review && expected.review?.expectation === current.review?.expectation
    && expected.review?.generation === current.review?.generation
    && expected.queue === current.queue && expected.scope === current.scope
    && expected.width === current.width && expected.height === current.height
    && expected.fileName === current.fileName && expected.format === current.format && expected.maxScale === current.maxScale
    && current.unavailableReason === null;
}

export type ExportWidthSetApply = (
  expected: ExportWidthSetContext,
  targets: readonly ExportSizeTarget[],
  verify: (current: ExportWidthSetContext, targets: readonly ExportSizeTarget[]) => boolean,
) => ExportQueueDraft | null;

export interface ExportWidthSetReviewProps {
  context: ExportWidthSetContext;
  expected: ExportWidthSetContext;
  getCurrent: () => ExportWidthSetContext | null;
  onApply: ExportWidthSetApply;
  onReturn: (origin: HTMLElement) => void;
}

interface WidthSetRequest {
  active: boolean;
  expected: ExportWidthSetContext;
  launcher: WeakRef<HTMLButtonElement>;
}
type WidthSetLoad = { phase: 'idle' | 'loading' | 'failed' | 'stale' }
  | { phase: 'ready'; Surface: ComponentType<ExportWidthSetReviewProps>; request: WidthSetRequest };

/** A gesture imports the optional review; late imports have no focus or queue authority. */
export function ExportWidthSetOwner({ context, getCurrent, onApply, children }: {
  context: ExportWidthSetContext;
  getCurrent: () => ExportWidthSetContext | null;
  onApply: ExportWidthSetApply;
  children: (launcher: ReactNode) => ReactNode;
}) {
  const [load, setLoad] = useState<WidthSetLoad>({ phase: 'idle' });
  const requestRef = useRef<WidthSetRequest | null>(null);
  // The context a stale load was measured against; any later live, available context clears the stale line.
  const staleAtRef = useRef<ExportWidthSetContext | null>(null);
  const contextRef = useRef(context);
  // Recorded synchronously on return so focus lands back on the launcher once hiding clears on idle commit.
  const pendingReturnFocusRef = useRef<{ dialog: HTMLElement | null; target: WeakRef<HTMLButtonElement> } | null>(null);

  useLayoutEffect(() => {
    contextRef.current = context;
    const request = requestRef.current;
    if (request && load.phase === 'loading'
      && (!sameExportWidthSetContext(request.expected, context) || !context.isLive())) {
      request.active = false;
      requestRef.current = null;
      staleAtRef.current = context;
      setLoad({ phase: 'stale' });
    } else if (load.phase === 'stale' && context !== staleAtRef.current && context.isLive() && !context.unavailableReason) {
      staleAtRef.current = null;
      setLoad({ phase: 'idle' });
    }
  }, [context, load.phase]);

  useLayoutEffect(() => {
    if (load.phase !== 'idle' || !pendingReturnFocusRef.current) return;
    const pending = pendingReturnFocusRef.current;
    pendingReturnFocusRef.current = null;
    const target = pending.target.deref();
    const dialog = pending.dialog;
    const active = document.activeElement;
    const focusDropped = !active || active === document.body || active === document.documentElement || active === dialog;
    if (focusDropped && document.hasFocus() && document.visibilityState === 'visible'
      && target?.isConnected && dialog?.isConnected && dialog.contains(target)
      && target.closest('[role="dialog"]') === dialog && !target.disabled
      && !target.closest('[hidden], [inert], [aria-hidden="true"], [data-state="closed"]')
      && target.getClientRects().length > 0) target.focus();
  }, [load.phase]);

  useLayoutEffect(() => () => {
    if (requestRef.current) requestRef.current.active = false;
    requestRef.current = null;
    pendingReturnFocusRef.current = null;
  }, []);

  const launch = (launcher: HTMLButtonElement) => {
    const current = getCurrent();
    if (!current || !current.isLive() || current.unavailableReason
      || requestRef.current || load.phase === 'ready') return;
    const request: WidthSetRequest = { active: true, expected: current, launcher: new WeakRef(launcher) };
    requestRef.current = request;
    setLoad({ phase: 'loading' });
    void import('@/ui/dialogs/export-size-set-lazy/ExportWidthSetReview').then(
      ({ ExportWidthSetReview }) => {
        const latest = getCurrent();
        if (!request.active || requestRef.current !== request) return;
        if (!latest || !latest.isLive() || !sameExportWidthSetContext(request.expected, latest)) {
          request.active = false;
          requestRef.current = null;
          staleAtRef.current = latest ?? contextRef.current;
          setLoad({ phase: 'stale' });
          return;
        }
        setLoad({ phase: 'ready', Surface: ExportWidthSetReview, request });
      },
      () => {
        if (!request.active || requestRef.current !== request) return;
        request.active = false;
        requestRef.current = null;
        setLoad({ phase: 'failed' });
      },
    );
  };

  const returnToSizes = (origin: HTMLElement) => {
    if (load.phase !== 'ready') return;
    const dialog = origin.closest<HTMLElement>('[role="dialog"]');
    const ownsFocus = document.hasFocus() && document.visibilityState === 'visible'
      && document.activeElement === origin && origin.isConnected && dialog?.isConnected
      && !origin.closest('[hidden], [inert], [aria-hidden="true"], [data-state="closed"]');
    pendingReturnFocusRef.current = ownsFocus ? { dialog, target: load.request.launcher } : null;
    load.request.active = false;
    requestRef.current = null;
    setLoad({ phase: 'idle' });
  };

  const statusText = load.phase === 'loading' ? COPY.loading : context.unavailableReason
    ?? (load.phase === 'failed' ? COPY.failed : load.phase === 'stale' ? COPY.stale : null);

  return <>
    {children(<div className={load.phase === 'ready' && !statusText ? 'contents' : 'space-y-1'}>
      <button aria-disabled={Boolean(context.unavailableReason) || load.phase === 'loading' || load.phase === 'ready'}
        aria-expanded={load.phase === 'ready'} aria-controls={load.phase === 'ready' ? 'export-width-set-review' : undefined}
        className="focus-ring inline-flex min-h-8 items-center rounded bg-control-fill px-2.5 text-[12px] font-medium text-primary transition-[background-color,transform] duration-[var(--motion-fast)] ease-pro hover:bg-control-fill-hover active:scale-[.98] aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:active:scale-100 [@media(pointer:coarse)]:min-h-11"
        hidden={load.phase === 'ready'}
        onClick={(event) => launch(event.currentTarget)} type="button">
        {load.phase === 'failed' ? COPY.retry : COPY.launch}
      </button>
      <p className={statusText ? 'text-[11px] leading-4 text-secondary' : 'sr-only'} role="status">
        {statusText}
      </p>
    </div>)}
    {load.phase === 'ready' ? <load.Surface context={context} expected={load.request.expected}
      getCurrent={getCurrent} onApply={onApply} onReturn={returnToSizes} /> : null}
  </>;
}
