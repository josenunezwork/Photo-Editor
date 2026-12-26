import { Crop, FlipHorizontal, Maximize2, RotateCw, type LucideIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { dimensionText } from '@/lib/shell/copyFormat';
import { useEditorStore } from '@/state/editorStore';
import { ProgressFill } from '@/ui/primitives/ProgressFill';
import { useThrottledLiveAnnouncement } from '@/ui/hooks/useThrottledLiveAnnouncement';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_RICH_TITLE_CLASS,
  DIALOG_SUBTITLE_CLASS,
} from '@/ui/primitives/dialogLayout';
import { DialogIconTile } from '@/ui/primitives/dialogParts';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { busyWorkAnnouncement, cancelBusyWorkLabel } from './busyOverlayCopy';
import { contentAwareScaleCancelButtonText } from './contentAwareScaleCopy';
import { geometryEditProgressTitle } from './geometryEditCopy';
import { enterGeometryProgress } from './geometryProgressPresence';

export interface GeometryProgressWork {
  readonly label: string;
  readonly cancel: (() => void) | null;
}

/** The bar's shortest fill, held until the work passes it so the bar never shrinks. */
const MIN_PROGRESS_FILL_PERCENT = 4;
const PROGRESS_LABEL_PATTERN = /^(.*?)\s*·\s*(\d{1,3})%$/;

interface ParsedGeometryProgress {
  readonly operation: string;
  readonly percent: number | null;
}

function parseGeometryProgress(label: string): ParsedGeometryProgress {
  const trimmed = label.trim();
  const match = PROGRESS_LABEL_PATTERN.exec(trimmed);
  if (!match) {
    return { operation: trimmed, percent: null };
  }
  const operation = match[1].trim() || trimmed;
  const percent = Math.min(100, Math.max(0, Number(match[2])));
  return { operation, percent };
}

/** A still glyph for the operation; the bar alone shows that work is running. */
function operationGlyph(operation: string): LucideIcon {
  if (/flip/i.test(operation)) return FlipHorizontal;
  if (/rotat/i.test(operation)) return RotateCw;
  if (/crop/i.test(operation)) return Crop;
  return Maximize2;
}

function displayOperationText(operation: string): string {
  return operation.endsWith('…') ? operation : busyWorkAnnouncement(operation);
}

function focusIsAdrift(active: Element | null): boolean {
  return active === null || active === globalThis.document.body || !active.isConnected;
}

/** Strict isolation makes the editor inert; its cancellation surface must be a sibling of that boundary. */
export function GeometryProgressDialog({ onSave, work }: { readonly onSave?: () => void; readonly work: GeometryProgressWork }) {
  const cancel = useRef<HTMLButtonElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const hasCancel = work.cancel !== null;
  const activeDocument = useEditorStore((state) => state.document);
  const { operation, percent } = parseGeometryProgress(work.label);
  const statusAnnouncement = work.label.endsWith('…') ? work.label : busyWorkAnnouncement(work.label);
  const liveAnnouncement = useThrottledLiveAnnouncement({
    phase: percent !== null ? `progress:${operation}` : `indeterminate:${operation}`,
    text: statusAnnouncement,
    progress: percent !== null ? percent / 100 : null,
    throttle: percent !== null,
  });
  const subtitle = activeDocument && Number.isFinite(activeDocument.width) && Number.isFinite(activeDocument.height)
    ? `${activeDocument.name} · ${dimensionText(activeDocument.width, activeDocument.height, '')}`
    : null;
  // Suppress the redundant bottom isolation pill while this modal progress screen owns the interaction.
  useLayoutEffect(() => enterGeometryProgress(), []);
  // Cancel unmounts when work republishes as "Restoring…"; keep focus in the dialog, never steal it from elsewhere.
  const mounted = useRef(false);
  useLayoutEffect(() => {
    const active = globalThis.document.activeElement;
    const adrift = focusIsAdrift(active) || (active !== null && surface.current?.contains(active) === true);
    const first = !mounted.current; mounted.current = true;
    if (!first && !adrift) return;
    (cancel.current ?? surface.current)?.focus();
  }, [hasCancel]);
  // The editor behind was inert while this was open; hand focus back to the canvas once it is live again.
  useEffect(() => () => {
    globalThis.requestAnimationFrame(() => {
      if (!focusIsAdrift(globalThis.document.activeElement)) return;
      const workspace = globalThis.document.getElementById('canvas-workspace');
      if (workspace && !workspace.closest('[inert]')) workspace.focus();
    });
  }, []);
  return createPortal(
    <div
      className="pointer-events-none fixed inset-0 z-dialog grid place-items-center bg-black/15 backdrop-blur-[1px] animate-fade-in"
      data-geometry-progress="true"
    >
      <div
        ref={surface}
        tabIndex={-1}
        aria-label={geometryEditProgressTitle}
        aria-modal="true"
        role="dialog"
        className="pointer-events-auto flex w-[min(360px,calc(100vw-32px))] flex-col overflow-hidden rounded-dialog bg-elevated text-primary [box-shadow:var(--shadow-dialog)] outline-none animate-pop-in"
        onPointerDown={event => event.stopPropagation()}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.key === 'Escape' && work.cancel) { event.preventDefault(); work.cancel(); }
          // Left alone, the browser would save its page. The photo is saved once this work is over.
          if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 's') { event.preventDefault(); onSave?.(); }
        }}
      >
        <div className="flex items-center gap-3 px-4 pt-3.5 pb-3">
          <span className="shrink-0" data-geometry-progress-glyph="true">
            <DialogIconTile icon={operationGlyph(operation)} tone="tool" />
          </span>
          <div className="flex min-w-0 flex-1 flex-col">
            <h2 className={DIALOG_RICH_TITLE_CLASS}>{geometryEditProgressTitle}</h2>
            {subtitle ? <p className={DIALOG_SUBTITLE_CLASS}>{subtitle}</p> : null}
          </div>
        </div>
        <div className="px-4 pb-4">
          <div className="flex flex-col gap-2 rounded-floating bg-control-fill px-3.5 py-3">
            <div className="flex items-center justify-between gap-3">
              <span aria-hidden="true" className="min-w-0 flex-1 text-[13px] font-medium leading-4 text-primary">
                {displayOperationText(operation)}
              </span>
              {percent !== null ? (
                <span aria-hidden="true" className="shrink-0 text-[12px] font-semibold tabular-nums leading-4 text-secondary">
                  {percent}%
                </span>
              ) : null}
              <span aria-atomic="true" aria-live="polite" className="sr-only" role="status">
                {liveAnnouncement}
              </span>
            </div>
            <div
              aria-label={operation || geometryEditProgressTitle}
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={percent ?? undefined}
              className="relative h-1.5 w-full overflow-hidden rounded-full bg-control-track"
              role="progressbar"
            >
              {percent !== null ? (
                <ProgressFill data-geometry-progress-fill="true" percent={Math.max(MIN_PROGRESS_FILL_PERCENT, percent)}>
                  <SkeletonSheen />
                </ProgressFill>
              ) : (
                <div className="relative h-full w-full rounded-full bg-[color-mix(in_srgb,var(--accent)_40%,transparent)]" data-geometry-progress-waiting="true">
                  <SkeletonSheen />
                </div>
              )}
            </div>
          </div>
        </div>
        {work.cancel ? (
          <div className="flex items-center justify-between gap-3 border-t border-hairline bg-dialog-footer px-4 py-2.5">
            <span className="text-[11px] text-muted">Esc cancels</span>
            <button
              ref={cancel}
              type="button"
              aria-keyshortcuts="Escape"
              // The operation without its percentage: a focused button whose name changes is read out again each time.
              aria-label={cancelBusyWorkLabel(operation)}
              className={DIALOG_CANCEL_BUTTON_CLASS}
              onClick={work.cancel}
            >
              {contentAwareScaleCancelButtonText}
            </button>
          </div>
        ) : null}
      </div>
    </div>,
    globalThis.document.body,
  );
}
