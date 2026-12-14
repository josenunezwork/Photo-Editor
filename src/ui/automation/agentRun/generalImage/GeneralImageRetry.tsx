import { useEffect, useRef, useState } from 'react';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY, GENERAL_IMAGE_TRY_AGAIN_REASONS } from './generalImageCanvasResultCopy';
import { GeneralImagePaidHoldDisclosure } from './generalImagePaidDisclosure';

// aria-disabled, not disabled, while busy: a natively disabled button drops focus to the page. The handlers ignore the click.
const ARIA_OFF = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50';

export function GeneralImageRetry({ busy, imageHoldNotice = null, blockedReason = null, onCorrection }: Readonly<{ busy: boolean; imageHoldNotice?: string | null; blockedReason?: string | null; onCorrection: (text: string) => void }>) {
  const first = useRef<HTMLButtonElement>(null);
  const [text, setText] = useState('');
  const [composing, setComposing] = useState(false);
  const disabled = busy || blockedReason !== null;
  useEffect(() => { first.current?.focus(); }, []);
  return <form role="group" aria-label={COPY.reasons} className="grid gap-2" onSubmit={event => {
    event.preventDefault();
    if (!disabled && !composing && text.trim()) onCorrection(text.trim());
  }}>
    <p className="text-[11px] leading-4 text-secondary">{COPY.reasonsMeaning}</p>
    <GeneralImagePaidHoldDisclosure entry="canvas-correction" summary={imageHoldNotice} />
    {blockedReason ? <p className="text-[11px] leading-4 text-secondary">{blockedReason}</p> : null}
    <div className="flex flex-wrap gap-1">
      {GENERAL_IMAGE_TRY_AGAIN_REASONS.map((reason, index) => <button ref={index === 0 ? first : undefined} type="button" key={reason.id}
        className={`${ASK_CONTROL_CLASS} rounded-full ${ARIA_OFF}`} aria-disabled={disabled || undefined} onClick={() => { if (!disabled) onCorrection(reason.text); }}>{reason.label}</button>)}
    </div>
    <input aria-label={COPY.correction} value={text} readOnly={busy} maxLength={4000} className="focus-ring min-h-11 min-w-0 rounded border border-control bg-input px-2 text-[12px] text-primary"
      onChange={event => setText(event.target.value)} onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} />
    <button type="submit" className={`${ASK_CONTROL_CLASS} ${ARIA_OFF}`} disabled={!text.trim()} aria-disabled={disabled || composing || undefined}>{COPY.sendCorrection}</button>
  </form>;
}
