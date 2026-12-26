import { useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode, type RefObject } from 'react';

import type { ExportFormat } from '@/lib/export/exportFormats';
import type { ExportPreviewBackdrop } from '@/lib/export/exportSizePresets';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import type { MeasuredSize } from './exportPreviewStatus';
import type { ExportDialogVisit } from './useExportSourceReview';
import { EXPORT_ENCODING_COMPARISON_OWNER_COPY as COPY } from './exportEncodingComparisonOwnerCopy';

/** One format at one quality; the size, background and everything else come from the export settings. */
export interface ComparedEncoding { readonly format: ExportFormat; readonly quality: number }
/** `part`: the picture is the middle of the photo at its own pixels, and the size of the whole file is estimated. */
export interface ComparedFile { readonly blob: Blob; readonly size: MeasuredSize; readonly part: boolean }

/** `close` hands focus back to the launcher and says whether there was a comparison to close; `retire` only closes. */
export interface ExportComparisonOwner { close: () => boolean; retire: () => void }

export interface ExportEncodingComparisonProps {
  /** What the export writes now. */
  current: ComparedEncoding;
  formats: readonly ExportFormat[];
  /** Equal while the photo, area, size, background and author details are. */
  settings: string;
  /** The quality a format starts at beside the current one. */
  startQuality: (format: ExportFormat) => number;
  encode: (encoding: ComparedEncoding, signal: AbortSignal) => Promise<ComparedFile | null>;
  onChoose: (encoding: ComparedEncoding) => void;
  onClose: () => void;
  exporting: boolean;
  backdrop: ExportPreviewBackdrop;
}

/** Beside the settings the picture takes the height that is left; stacked above them it keeps a fixed one. */
export const EXPORT_PREVIEW_SEAT_CLASS = 'relative h-[min(340px,34vh)] shrink-0 md:h-auto md:min-h-0 md:flex-1';

type ComparisonLoad = { phase: 'idle' | 'loading' | 'failed' }
  | { phase: 'ready'; Surface: ComponentType<ExportEncodingComparisonProps> };

/** The preview, or two formats side by side in its place. Only the launcher imports the comparison. */
export function ExportEncodingComparisonOwner({ visit, viewControls, unavailable, ownerRef, children, ...props }: Omit<ExportEncodingComparisonProps, 'onClose'> & {
  visit: ExportDialogVisit;
  /** The preview's own view switch, which shares its row with the launcher. */
  viewControls: ReactNode;
  /** Why the current settings cannot be compared. */
  unavailable: string | null;
  ownerRef: RefObject<ExportComparisonOwner>;
  /** The preview frame. */
  children: ReactNode;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const focusRef = useRef<'comparison' | 'launcher' | null>(null);
  const [load, setLoad] = useState<ComparisonLoad>({ phase: 'idle' });
  const requestRef = useRef<{ active: boolean } | null>(null);
  const open = load.phase === 'ready' && unavailable === null;

  const retire = () => {
    if (requestRef.current) requestRef.current.active = false;
    requestRef.current = null;
    setLoad({ phase: 'idle' });
  };
  const close = () => {
    if (!open) return false;
    focusRef.current = 'launcher';
    retire();
    return true;
  };
  useImperativeHandle(ownerRef, () => ({ close, retire }));
  useLayoutEffect(() => () => {
    if (requestRef.current) requestRef.current.active = false;
    requestRef.current = null;
  }, [visit]);
  // The launcher and the comparison replace each other; focus goes to whichever took the place.
  useLayoutEffect(() => {
    const target = focusRef.current;
    focusRef.current = null;
    if (target === 'comparison' && open) wrapperRef.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
    else if (target === 'launcher') launcherRef.current?.focus();
  }, [open]);

  const launch = () => {
    if (!visit.active || requestRef.current || unavailable) return;
    const request = { active: true };
    requestRef.current = request;
    setLoad({ phase: 'loading' });
    void import('@/ui/dialogs/export-comparison-lazy/ExportEncodingComparison').then(
      ({ ExportEncodingComparison }) => {
        if (!request.active || requestRef.current !== request || !visit.active) return;
        requestRef.current = null;
        if (document.activeElement === launcherRef.current) focusRef.current = 'comparison';
        setLoad({ phase: 'ready', Surface: ExportEncodingComparison });
      },
      () => {
        if (!request.active || requestRef.current !== request || !visit.active) return;
        requestRef.current = null;
        setLoad({ phase: 'failed' });
      },
    );
  };

  return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 [container-type:inline-size]" ref={wrapperRef}>
    {open ? <load.Surface {...props} onClose={close} /> : <>
      <div className={EXPORT_PREVIEW_SEAT_CLASS}>{children}</div>
      <div className="flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1">
        {viewControls}
        <button aria-disabled={load.phase === 'loading' || unavailable !== null || undefined} className={BUTTON_SECONDARY + ' !px-2.5'}
          onClick={launch} ref={launcherRef} title={unavailable ?? undefined} type="button">{load.phase === 'failed' ? COPY.retry : COPY.launch}</button>
      </div>
      <p className={load.phase === 'failed' ? 'text-[11px] leading-4 text-secondary' : 'sr-only'} role="status">{load.phase === 'loading' ? COPY.loading : load.phase === 'failed' ? COPY.failed : null}</p>
    </>}
  </div>;
}
