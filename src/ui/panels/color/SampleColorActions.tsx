import { useLayoutEffect, useRef, useState } from 'react';
import { clipboardErrorMessage, copyHexColorToClipboard } from '@/lib/clipboard/clipboardText';
import { PALETTE_REVIEW_COPY as COPY } from './paletteReviewCopy';

export function SampleColorActions({ hex, name, context, onReview }: {
  hex: string;
  name: string;
  context: string;
  onReview: (hex: string, context: string) => void;
}) {
  const lifetime = useRef(0);
  const [status, setStatus] = useState<string | null>(null);
  useLayoutEffect(() => {
    const operationLifetime = lifetime;
    operationLifetime.current++;
    setStatus(null);
    return () => { operationLifetime.current++; };
  }, [hex, name, context]);
  const copy = async () => {
    const operation = ++lifetime.current;
    let copied: string;
    try { copied = await copyHexColorToClipboard(hex); }
    catch (error) { if (lifetime.current === operation) setStatus(clipboardErrorMessage(error, COPY.sampleCopyFailed)); return; }
    if (lifetime.current === operation) setStatus(COPY.copied(copied));
  };
  const buttonClass = 'btn btn-quiet focus-ring mo-press min-h-7 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';
  return <div className="mt-2 space-y-1">
    <div className="flex flex-wrap gap-2">
      <button aria-label={COPY.sampleCopyLabel(name, hex)} className={buttonClass} onClick={() => void copy()} type="button">{COPY.copyHex}</button>
      <button aria-label={COPY.sampleReviewLabel(name, hex)} className={buttonClass}
        onClick={() => onReview(hex, `“${name}” · ${context}`)} type="button">{COPY.reviewSample}</button>
    </div>
    <p aria-live="polite" aria-atomic="true" className="text-[11px] leading-4 text-secondary">{status}</p>
  </div>;
}
