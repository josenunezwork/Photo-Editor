import { useLayoutEffect, useRef, useState } from 'react';
import { clipboardErrorMessage, copyHexColorToClipboard } from '@/lib/clipboard/clipboardText';
import { SaveColor } from '@/ui/icons/glyphs/correct';
import { Copy } from '@/ui/icons/glyphs/file';
import { TooltipIconButton } from '@/ui/primitives/TooltipIconButton';
import { PALETTE_REVIEW_COPY as COPY } from './paletteReviewCopy';

export function SampleColorActions({ hex, name, context, onReview, source }: {
  hex: string;
  name: string;
  context: string;
  onReview: (hex: string, context: string) => void;
  /** Where the color was read, on the same line as the actions. */
  source: string;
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
  return <div className="mt-1">
    <div className="flex items-center gap-1">
      <p className="min-w-0 flex-1 break-words text-[11px] leading-4 text-muted">{source}</p>
      <TooltipIconButton label={COPY.sampleCopyLabel(name, hex)} onClick={() => void copy()} side="bottom" size="sm" tooltip={COPY.copyHex}>
        <Copy aria-hidden="true" className="h-4 w-4" />
      </TooltipIconButton>
      <TooltipIconButton label={COPY.sampleReviewLabel(name, hex)} onClick={() => onReview(hex, `“${name}” · ${context}`)} side="bottom" size="sm" tooltip={COPY.reviewSample}>
        <SaveColor aria-hidden="true" className="h-4 w-4" />
      </TooltipIconButton>
    </div>
    <p aria-live="polite" aria-atomic="true" className="text-[11px] leading-4 text-secondary">{status}</p>
  </div>;
}
