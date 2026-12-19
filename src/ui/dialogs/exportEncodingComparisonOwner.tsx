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
  children: ReactNode;
}

type ComparisonLoad = { phase: 'idle' | 'loading' | 'failed' }
  | { phase: 'ready'; Surface: ComponentType<ExportEncodingComparisonProps> };

/** Only the explicit launcher imports the optional comparison body; source retirement cancels late loading. */
export function ExportEncodingComparisonOwner(props: ExportEncodingComparisonProps & { visit: ExportDialogVisit }) {
  const { binding, children, ownerRef, visit } = props;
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

  const launch = () => {
    if (!visit.active || requestRef.current || load.phase === 'ready') return;
    const request = { active: true };
    requestRef.current = request;
    setLoad({ phase: 'loading' });
    void import('@/ui/dialogs/export-comparison-lazy/ExportEncodingComparison').then(
      ({ ExportEncodingComparison }) => {
        if (!request.active || requestRef.current !== request || !visit.active) return;
        requestRef.current = null;
        setLoad({ phase: 'ready', Surface: ExportEncodingComparison });
      },
      () => {
        if (!request.active || requestRef.current !== request || !visit.active) return;
        requestRef.current = null;
        setLoad({ phase: 'failed' });
      },
    );
  };

  return <>
    <div className="space-y-2 border-t border-border bg-panel px-3 py-2">
      <button aria-disabled={load.phase === 'loading' || load.phase === 'ready'} className="focus-ring min-h-8 rounded bg-control-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11"
        onClick={launch} type="button">{load.phase === 'failed' ? COPY.retry : COPY.launch}</button>
      <p className="text-[11px] leading-4 text-secondary" role="status">{load.phase === 'loading' ? COPY.loading : load.phase === 'failed' ? COPY.failed : null}</p>
    </div>
    {load.phase === 'ready' ? <load.Surface {...props} ownerRef={bodyRef} /> : children}
  </>;
}
