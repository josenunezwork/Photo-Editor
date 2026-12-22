import { useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentType, type CSSProperties, type ReactNode, type RefObject } from 'react';

import type { ExportFormat } from '@/lib/export/encode';
import type { ExportDialogVisit } from './useExportSourceReview';
import { EXPORT_ENCODING_COMPARISON_OWNER_COPY as COPY } from './exportEncodingComparisonOwnerCopy';

export interface SettledExportEncoding {
  readonly blob: Blob;
  readonly binding: string;
  readonly encodingKey: string;
  readonly requestId: number;
  readonly format: ExportFormat;
  readonly quality: number;
  readonly width: number;
  readonly height: number;
  readonly metadataFields: number;
}

export interface ExportComparisonOwner { retire: () => void }

export interface ExportEncodingComparisonProps {
  binding: string;
  publication: SettledExportEncoding | null;
  publicationNotice: string | null;
  isCurrent: (publication: SettledExportEncoding) => boolean;
  restoreSettings: (publication: SettledExportEncoding) => boolean;
  exporting: boolean;
  backdropStyle: CSSProperties;
  ownerRef: RefObject<ExportComparisonOwner>;
  /** The preview frame; the reference is shown in the same frame, so the two switch in place. */
  children: ReactNode;
}

type ComparisonLoad = { phase: 'idle' | 'loading' | 'failed' }
  | { phase: 'ready'; Surface: ComponentType<ExportEncodingComparisonProps> };

/** Only the explicit launcher imports the optional comparison body; source retirement cancels late loading. */
export function ExportEncodingComparisonOwner({ visit, viewControls, ...props }: ExportEncodingComparisonProps & {
  visit: ExportDialogVisit;
  /** The preview's own view switch, which shares its row with the launcher. */
  viewControls: ReactNode;
}) {
  const { binding, children, ownerRef } = props;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const takeFocusRef = useRef(false);
  const [load, setLoad] = useState<ComparisonLoad>({ phase: 'idle' });
  const requestRef = useRef<{ active: boolean } | null>(null);
  const bodyRef = useRef<ExportComparisonOwner>(null);

  useImperativeHandle(ownerRef, () => ({ retire: () => {
    if (requestRef.current) requestRef.current.active = false;
    requestRef.current = null;
    bodyRef.current?.retire();
    setLoad((current) => current.phase === 'loading' ? { phase: 'idle' } : current);
  } }), []);

  useLayoutEffect(() => {
    setLoad((current) => current.phase === 'loading' ? { phase: 'idle' } : current);
    return () => {
      if (requestRef.current) requestRef.current.active = false;
      requestRef.current = null;
    };
  }, [binding, visit]);

  // The launcher leaves once the comparison is open; its focus goes to the comparison's first action.
  useLayoutEffect(() => {
    if (load.phase !== 'ready' || !takeFocusRef.current) return;
    takeFocusRef.current = false;
    wrapperRef.current?.querySelector<HTMLElement>('[data-comparison-hold]')?.focus();
  }, [load.phase]);

  const launch = () => {
    if (!visit.active || requestRef.current || load.phase === 'ready') return;
    const request = { active: true };
    requestRef.current = request;
    setLoad({ phase: 'loading' });
    void import('@/ui/dialogs/export-comparison-lazy/ExportEncodingComparison').then(
      ({ ExportEncodingComparison }) => {
        if (!request.active || requestRef.current !== request || !visit.active) return;
        requestRef.current = null;
        takeFocusRef.current = document.activeElement === launcherRef.current;
        setLoad({ phase: 'ready', Surface: ExportEncodingComparison });
      },
      () => {
        if (!request.active || requestRef.current !== request || !visit.active) return;
        requestRef.current = null;
        setLoad({ phase: 'failed' });
      },
    );
  };

  return <div className="flex min-w-0 flex-col gap-2" ref={wrapperRef}>
    {load.phase === 'ready' ? <load.Surface {...props} ownerRef={bodyRef} /> : children}
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      {viewControls}
      {load.phase === 'ready' ? null : <button aria-disabled={load.phase === 'loading'} className="btn btn-quiet focus-ring mo-press min-h-8 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
        onClick={launch} ref={launcherRef} type="button">{load.phase === 'failed' ? COPY.retry : COPY.launch}</button>}
    </div>
    <p className="text-[11px] leading-4 text-secondary empty:hidden" role="status">{load.phase === 'loading' ? COPY.loading : load.phase === 'failed' ? COPY.failed : null}</p>
  </div>;
}
