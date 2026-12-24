import { useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';

import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { DialogDetails, DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { EXPORT_PREVIEW_SEAT_CLASS, type ExportEncodingComparisonProps } from '@/ui/dialogs/exportEncodingComparisonOwner';
import { ExportPreviewViewport } from '@/ui/dialogs/ExportPreviewViewport';
import { EXPORT_ENCODING_COMPARISON_COPY as COPY, exportEncodingByteDifference, exportEncodingDescription } from './exportEncodingComparisonCopy';
import { exportEncodingFitsComparison, releaseHeldExportEncoding, type HeldExportEncoding } from './exportEncodingComparisonModel';

const QUIET_ACTION_CLASS = 'btn btn-ghost focus-ring mo-press min-h-8 rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11';

/** One owned URL keeps one settled encoding; current-preview URL replacement cannot dispose the reference. */
export function ExportEncodingComparison({ binding, publication, publicationNotice, isCurrent, restoreSettings, exporting, backdrop, view: place, ownerRef, children }: ExportEncodingComparisonProps) {
  const referenceRef = useRef<HeldExportEncoding | null>(null);
  const holdButtonRef = useRef<HTMLButtonElement>(null);
  const referenceActionsRef = useRef<HTMLSpanElement>(null);
  const viewControlsRef = useRef<HTMLSpanElement>(null);
  const [reference, setReference] = useState<HeldExportEncoding | null>(null);
  const [view, setView] = useState('current');
  const [notice, setNotice] = useState('');
  const [displayFailed, setDisplayFailed] = useState(false);
  const current = publication && isCurrent(publication) ? publication : null;
  const held = reference?.asset.binding === binding ? reference : null;
  const holdReason = !current ? publicationNotice ?? COPY.waiting : !exportEncodingFitsComparison(current) ? COPY.limit : null;

  useImperativeHandle(ownerRef, () => ({ retire: () => {
    const previous = referenceRef.current;
    referenceRef.current = null;
    releaseHeldExportEncoding(previous);
    const focused = document.activeElement;
    if (previous && (referenceActionsRef.current?.contains(focused)
      || (viewControlsRef.current?.contains(focused) && focused?.getAttribute('aria-label') === COPY.reference))) {
      holdButtonRef.current?.focus();
    }
    setReference(null);
    setView('current');
    setDisplayFailed(false);
    if (previous) setNotice(COPY.retired);
  } }), []);

  useLayoutEffect(() => {
    if (referenceRef.current && referenceRef.current.asset.binding !== binding) ownerRef.current?.retire();
  }, [binding, ownerRef]);

  useLayoutEffect(() => () => {
    const previous = referenceRef.current;
    referenceRef.current = null;
    releaseHeldExportEncoding(previous);
  }, []);

  const hold = () => {
    if (!publication || !isCurrent(publication) || !exportEncodingFitsComparison(publication)) {
      setNotice(holdReason ?? COPY.waiting);
      return;
    }
    let next: HeldExportEncoding;
    try {
      next = { asset: publication, url: URL.createObjectURL(publication.blob) };
    } catch {
      setNotice(COPY.failed);
      return;
    }
    if (!isCurrent(publication)) { releaseHeldExportEncoding(next); setNotice(COPY.waiting); return; }
    const previous = referenceRef.current;
    referenceRef.current = next;
    releaseHeldExportEncoding(previous);
    setReference(next);
    setDisplayFailed(false);
    setNotice(COPY.held);
  };

  const clear = () => {
    const previous = referenceRef.current;
    referenceRef.current = null;
    releaseHeldExportEncoding(previous);
    if (referenceActionsRef.current?.contains(document.activeElement)) holdButtonRef.current?.focus();
    setReference(null);
    setView('current');
    setDisplayFailed(false);
    setNotice(COPY.cleared);
  };

  return <>
    <div className={EXPORT_PREVIEW_SEAT_CLASS}>
      <div className="h-full" style={held && view === 'reference' ? { visibility: 'hidden' } : undefined}>{children}</div>
      {held && view === 'reference' ? <div className="absolute inset-0" data-comparison-reference="">
        <ExportPreviewViewport alt={COPY.reference + ' · ' + exportEncodingDescription(held.asset)} backdrop={backdrop} label={COPY.reference}
          onError={() => setDisplayFailed(true)} size={{ width: held.asset.width, height: held.asset.height }}
          src={displayFailed ? null : held.url} view={place}>
          {displayFailed ? <p className="absolute inset-x-5 top-5 rounded-floating bg-danger-surface p-3 text-[12px] text-primary" role="alert">{COPY.displayFailed}</p> : null}
        </ExportPreviewViewport>
      </div> : null}
    </div>
    <section aria-label={COPY.title} className="shrink-0 space-y-2.5 rounded-floating bg-control-fill p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.title}</h3>
        <span className="contents" ref={viewControlsRef}>
          <ToggleGroup coarse="floor" items={[{ value: 'current', label: COPY.current }, { value: 'reference', label: COPY.reference, disabled: !held, disabledReason: held ? undefined : COPY.waiting }]}
            label={COPY.title} onValueChange={setView} value={held ? view : 'current'} />
        </span>
      </div>
      <div className="-mx-1 flex flex-wrap items-center gap-x-1 gap-y-0.5">
        <button aria-disabled={holdReason !== null} className={QUIET_ACTION_CLASS}
          data-comparison-hold="" onClick={hold} ref={holdButtonRef} title={holdReason ?? undefined} type="button">{held ? COPY.replace : COPY.hold}</button>
        {held ? <span className="contents" ref={referenceActionsRef}>
          <button aria-disabled={exporting} className={QUIET_ACTION_CLASS}
            onClick={() => {
              if (exporting || referenceRef.current !== held || held.asset.binding !== binding) return;
              setNotice(restoreSettings(held.asset) ? COPY.restored : COPY.restoreRefused);
              setView('current');
            }} type="button">{COPY.restore}</button>
          <button className={QUIET_ACTION_CLASS}
            onClick={clear} type="button">{COPY.clear}</button>
        </span> : null}
      </div>
      <dl className="space-y-1.5 break-words text-[12px] leading-4">
        <div className="flex gap-2"><dt className="w-[72px] shrink-0 text-muted">{COPY.current}</dt><dd className="min-w-0 text-primary">{current ? exportEncodingDescription(current) : COPY.currentPending}</dd></div>
        {held ? <div className="flex gap-2"><dt className="w-[72px] shrink-0 text-muted">{COPY.reference}</dt><dd className="min-w-0 text-primary">{exportEncodingDescription(held.asset)}</dd></div> : null}
        {held && current ? <div className="flex gap-2"><dt className="w-[72px] shrink-0 text-muted">Difference</dt><dd className="min-w-0 text-primary">{exportEncodingByteDifference(current, held.asset)}</dd></div> : null}
      </dl>
      {holdReason ? <p aria-atomic="true" className="text-[12px] leading-4 text-secondary" role="status">{holdReason}</p> : null}
      <p aria-atomic="true" className="empty:hidden text-[12px] leading-4 text-secondary" role="status">{notice}</p>
      <DialogDetails summary="About this comparison"><p className="text-[12px] leading-4 text-secondary">{COPY.disclaimer}</p></DialogDetails>
    </section>
  </>;
}
