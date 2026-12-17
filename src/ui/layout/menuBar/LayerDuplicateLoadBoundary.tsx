import { Component, Suspense, useRef, type ReactNode } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Copy, X } from 'lucide-react';

import { layerTypeLabel } from '@/lib/layer/layerMeta';
import { isModulePreloadError } from '@/lib/platform/errorLog';
import { countNoun } from '@/lib/shell/copyFormat';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { LAYER_DUPLICATE_HOST_COPY as COPY } from '@/ui/dialogs/layerDuplicateCopy';
import { useQuietCloseTooltip } from '@/ui/primitives/Dialog';
import {
  DIALOG_BODY_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_HEADER_RICH_CLASS,
  DIALOG_RICH_TITLE_CLASS,
  DIALOG_SUBTITLE_CLASS,
  dialogSurfaceClass,
} from '@/ui/primitives/dialogLayout';
import { DialogIconTile } from '@/ui/primitives/dialogParts';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';
import { IconButton } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';

import type { LayerDuplicateWorkflow } from './useLayerDuplicateWorkflow';

class DuplicateImportBoundary extends Component<{
  children: ReactNode; visit: object; onFailure: (visit: object) => void; onClose: () => void;
}, { failed: false } | { failed: true; error: unknown }> {
  state: { failed: false } | { failed: true; error: unknown } = { failed: false };

  static getDerivedStateFromError(error: unknown): { failed: true; error: unknown } { return { failed: true, error }; }

  componentDidCatch(error: unknown): void {
    if (isModulePreloadError(error)) this.props.onFailure(this.props.visit);
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    if (!isModulePreloadError(this.state.error)) throw this.state.error;
    return <div className="space-y-4">
      <p aria-atomic="true" className="text-[12px] leading-5 text-primary" role="status">{COPY.loadFailed}</p>
      <div className="flex justify-end">
        <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={this.props.onClose} type="button">{COPY.close}</button>
      </div>
    </div>;
  }
}

/** One modal/focus owner spans loading, review and settlement, including a failed import. */
export function LayerDuplicateLoadBoundary({ workflow, children }: { workflow: LayerDuplicateWorkflow; children: ReactNode }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const review = workflow.review;
  const admission = review?.admission;
  const visit = admission?.visit;
  const close = () => { if (visit) workflow.close(visit); };
  const closeMeta = dialogCloseMeta(COPY.title);
  const closeTooltip = useQuietCloseTooltip(!!review);
  const sourceLayer = admission?.layer.deref() ?? null;
  const subtitle = admission
    ? admission.includeSelection && admission.selectedIds.length > 1
      ? `${admission.sourceName} · ${countNoun(admission.selectedIds.length, 'selected layer')}`
      : sourceLayer
        ? `${admission.sourceName} · ${layerTypeLabel(sourceLayer)}`
        : admission.sourceName
    : null;

  return <DialogPrimitive.Root open={!!review} onOpenChange={(open) => { if (!open) close(); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
      <DialogPrimitive.Content
        aria-describedby={undefined}
        className={dialogSurfaceClass() + ' data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out'}
        data-gimpshop-focus-layer="true"
        data-layer-duplicate-visit={workflow.focusId}
        id={`${workflow.focusId}-surface`}
        onKeyDownCapture={closeTooltip.wake}
        onPointerMove={closeTooltip.wake}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          workflow.finishClose(event.target);
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const input = globalThis.document.getElementById(`${workflow.focusId}-name`);
          if (visit && workflow.canFocus(visit) && input instanceof HTMLInputElement) {
            input.focus(); input.select();
          } else headingRef.current?.focus();
        }}
        onEscapeKeyDown={(event) => {
          if (review?.phase === 'pending' || event.isComposing || event.keyCode === 229
            || escapeBelongsToActiveDraft(event.target)) event.preventDefault();
        }}
        onInteractOutside={(event) => { if (review?.phase === 'pending') event.preventDefault(); }}
      >
        <div className={DIALOG_HEADER_RICH_CLASS}>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <DialogIconTile icon={Copy} tone="tool" />
            <div className="flex min-w-0 flex-1 flex-col">
              <DialogPrimitive.Title className={DIALOG_RICH_TITLE_CLASS} ref={headingRef} tabIndex={-1}>{COPY.title}</DialogPrimitive.Title>
              {subtitle ? <p className={DIALOG_SUBTITLE_CLASS}>{subtitle}</p> : null}
            </div>
          </div>
          <Tooltip content={closeMeta.tooltip} {...closeTooltip.tooltip} side="bottom">
            <IconButton disabled={review?.phase === 'pending'} label={closeMeta.ariaLabel} onClick={close} size="lg">
              <X aria-hidden="true" className="h-4 w-4" />
            </IconButton>
          </Tooltip>
        </div>
        <div className={DIALOG_BODY_CLASS}>
          {visit ? <DuplicateImportBoundary onClose={close} onFailure={workflow.failLoad} visit={visit}>
            <Suspense fallback={<p aria-atomic="true" className="text-[12px] text-secondary" role="status">{COPY.loading}</p>}>
              {children}
            </Suspense>
          </DuplicateImportBoundary> : null}
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
