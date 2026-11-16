import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { busyWorkAnnouncement, cancelBusyWorkLabel } from './busyOverlayCopy';
import { contentAwareScaleCancelButtonText } from './contentAwareScaleCopy';
import { geometryEditProgressTitle } from './geometryEditCopy';

export interface GeometryProgressWork {
  readonly label: string;
  readonly cancel: (() => void) | null;
}

/** Strict isolation makes the editor inert; its cancellation surface must be a sibling of that boundary. */
export function GeometryProgressDialog({ work }: { readonly work: GeometryProgressWork }) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { cancel.current?.focus(); }, []);
  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center" data-geometry-progress="true">
      <div aria-label={geometryEditProgressTitle} aria-modal="true" role="dialog"
        className="pointer-events-auto flex items-center gap-3 rounded-lg border border-border bg-panel px-4 py-3 text-[12px] font-medium text-primary shadow-xl shadow-black/40"
        onPointerDown={event => event.stopPropagation()}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.key === 'Escape' && work.cancel) { event.preventDefault(); work.cancel(); }
        }}>
        <span aria-hidden="true" className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-accent-muted border-t-accent motion-reduce:animate-none" />
        <span aria-live="polite" role="status">{busyWorkAnnouncement(work.label)}</span>
        {work.cancel ? <button ref={cancel} type="button" aria-keyshortcuts="Escape" aria-label={cancelBusyWorkLabel(work.label)}
          className="focus-ring h-8 rounded border border-border px-2 text-[11px] font-medium text-secondary hover:bg-hover hover:text-primary"
          onClick={work.cancel}>{contentAwareScaleCancelButtonText}</button> : null}
      </div>
    </div>, globalThis.document.body,
  );
}
