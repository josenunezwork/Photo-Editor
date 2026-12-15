import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { busyWorkAnnouncement, cancelBusyWorkLabel } from './busyOverlayCopy';
import { contentAwareScaleCancelButtonText } from './contentAwareScaleCopy';
import { geometryEditProgressTitle } from './geometryEditCopy';

export interface GeometryProgressWork {
  readonly label: string;
  readonly cancel: (() => void) | null;
}

function focusIsAdrift(active: Element | null): boolean {
  return active === null || active === globalThis.document.body || !active.isConnected;
}

/** Strict isolation makes the editor inert; its cancellation surface must be a sibling of that boundary. */
export function GeometryProgressDialog({ work }: { readonly work: GeometryProgressWork }) {
  const cancel = useRef<HTMLButtonElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const hasCancel = work.cancel !== null;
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
    <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center" data-geometry-progress="true">
      <div ref={surface} tabIndex={-1} aria-label={geometryEditProgressTitle} aria-modal="true" role="dialog"
        className="pointer-events-auto flex outline-none items-center gap-3 rounded-dialog bg-elevated px-4 py-3 text-[12px] font-medium text-primary [box-shadow:var(--shadow-dialog)]"
        onPointerDown={event => event.stopPropagation()}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.key === 'Escape' && work.cancel) { event.preventDefault(); work.cancel(); }
        }}>
        <span aria-hidden="true" className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-accent-muted border-t-accent motion-reduce:animate-none" />
        <span aria-live="polite" role="status">{busyWorkAnnouncement(work.label)}</span>
        {work.cancel ? <button ref={cancel} type="button" aria-keyshortcuts="Escape" aria-label={cancelBusyWorkLabel(work.label)}
          className="focus-ring h-8 rounded px-2 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary"
          onClick={work.cancel}>{contentAwareScaleCancelButtonText}</button> : null}
      </div>
    </div>, globalThis.document.body,
  );
}
