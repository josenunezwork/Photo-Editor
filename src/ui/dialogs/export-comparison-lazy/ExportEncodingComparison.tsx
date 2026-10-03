import { useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';

import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import type { ExportEncodingComparisonProps } from '@/ui/dialogs/exportEncodingComparisonOwner';
import { EXPORT_ENCODING_COMPARISON_COPY as COPY, exportEncodingByteDifference, exportEncodingDescription } from './exportEncodingComparisonCopy';
import { exportEncodingFitsComparison, releaseHeldExportEncoding, type HeldExportEncoding } from './exportEncodingComparisonModel';

/** One owned URL keeps one settled encoding; current-preview URL replacement cannot dispose the reference. */
export function ExportEncodingComparison({ binding, publication, publicationNotice, isCurrent, restoreSettings, exporting, backdropStyle, ownerRef, children }: ExportEncodingComparisonProps) {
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
    <div className="relative h-[400px] shrink-0" style={backdropStyle}>
      <div className="absolute inset-0 flex min-h-0 flex-col" style={held && view === 'reference' ? { visibility: 'hidden' } : undefined}>{children}</div>
      {held && view === 'reference' ? <div className="absolute inset-0 grid place-items-center overflow-hidden p-5">
        {displayFailed ? <p className="rounded border border-danger bg-panel p-3 text-[11px] text-secondary" role="alert">{COPY.displayFailed}</p>
          : <img alt={COPY.reference + ' · ' + exportEncodingDescription(held.asset)} className="max-h-[360px] max-w-full rounded-sm object-contain shadow-xl shadow-black/25"
            draggable={false} onError={() => setDisplayFailed(true)} src={held.url} />}
      </div> : null}
    </div>
    <section aria-label={COPY.title} className="space-y-2 border-t border-border bg-panel px-3 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="contents" ref={viewControlsRef}>
          <ToggleGroup coarse="floor" items={[{ value: 'current', label: COPY.current }, { value: 'reference', label: COPY.reference, disabled: !held, disabledReason: COPY.waiting }]}
            label={COPY.title} onValueChange={setView} value={held ? view : 'current'} />
        </span>
        <button aria-disabled={holdReason !== null} className="focus-ring min-h-8 rounded border border-border bg-input px-3 text-[11px] text-primary hover:bg-hover aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11"
          onClick={hold} ref={holdButtonRef} title={holdReason ?? undefined} type="button">{held ? COPY.replace : COPY.hold}</button>
        {held ? <span className="contents" ref={referenceActionsRef}>
          <button aria-disabled={exporting} className="focus-ring min-h-8 rounded border border-border bg-input px-3 text-[11px] text-primary hover:bg-hover aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-11"
            onClick={() => {
              if (exporting || referenceRef.current !== held || held.asset.binding !== binding) return;
              setNotice(restoreSettings(held.asset) ? COPY.restored : COPY.restoreRefused);
              setView('current');
            }} type="button">{COPY.restore}</button>
          <button className="focus-ring min-h-8 rounded border border-border bg-input px-3 text-[11px] text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-11"
            onClick={clear} type="button">{COPY.clear}</button>
        </span> : null}
      </div>
      <div className="space-y-1 break-words text-[11px] leading-4 text-secondary">
        <p>{COPY.current}: {current ? exportEncodingDescription(current) : COPY.currentPending}</p>
        {held ? <p>{COPY.reference}: {exportEncodingDescription(held.asset)}</p> : null}
        {held && current ? <p>{exportEncodingByteDifference(current, held.asset)}</p> : null}
        {holdReason ? <p aria-atomic="true" role="status">{holdReason}</p> : null}
        <p>{COPY.disclaimer}</p>
        <p aria-atomic="true" role="status">{notice}</p>
      </div>
    </section>
  </>;
}
