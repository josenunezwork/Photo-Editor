import { useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode, type RefObject } from 'react';

import type { ExportFormat } from '@/lib/export/exportFormats';
import type { ExportPreviewBackdrop } from '@/lib/export/exportSizePresets';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import type { ExportPreviewView } from './exportPreviewView';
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
  backdrop: ExportPreviewBackdrop;
  /** Shared with the preview, so the reference shows the same place at the same zoom. */
  view: ExportPreviewView;
  ownerRef: RefObject<ExportComparisonOwner>;
  /** The preview frame; the reference is shown in the same frame, so the two switch in place. */
  children: ReactNode;
}

/** Beside the settings the picture takes the height that is left; stacked above them it keeps a fixed one. */
export const EXPORT_PREVIEW_SEAT_CLASS = 'relative h-[min(340px,34vh)] shrink-0 md:h-auto md:min-h-0 md:flex-1';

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

  return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2" ref={wrapperRef}>
    {load.phase === 'ready' ? <load.Surface {...props} ownerRef={bodyRef} /> : <div className={EXPORT_PREVIEW_SEAT_CLASS}>{children}</div>}
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
      {viewControls}
      {load.phase === 'ready' ? null : <button aria-disabled={load.phase === 'loading'} className={BUTTON_SECONDARY}
        onClick={launch} ref={launcherRef} type="button">{load.phase === 'failed' ? COPY.retry : COPY.launch}</button>}
    </div>
    <p className="text-[11px] leading-4 text-secondary empty:hidden" role="status">{load.phase === 'loading' ? COPY.loading : load.phase === 'failed' ? COPY.failed : null}</p>
  </div>;
}
