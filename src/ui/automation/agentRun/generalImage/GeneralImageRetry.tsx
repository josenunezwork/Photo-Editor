import { useEffect, useRef, useState } from 'react';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY, GENERAL_IMAGE_TRY_AGAIN_REASONS } from './generalImageCanvasResultCopy';

export function GeneralImageRetry({ busy, onCorrection }: Readonly<{ busy: boolean; onCorrection: (text: string) => void }>) {
  const first = useRef<HTMLButtonElement>(null);
  const [text, setText] = useState('');
  const [composing, setComposing] = useState(false);
  useEffect(() => { first.current?.focus(); }, []);
  return <form role="group" aria-label={COPY.reasons} className="grid gap-2" onSubmit={event => {
    event.preventDefault();
    if (!busy && !composing && text.trim()) onCorrection(text.trim());
  }}>
    <p className="text-[11px] leading-4 text-secondary">{COPY.reasonsMeaning}</p>
    <div className="flex flex-wrap gap-1">
      {GENERAL_IMAGE_TRY_AGAIN_REASONS.map((reason, index) => <button ref={index === 0 ? first : undefined} type="button" key={reason.id}
        className={`${ASK_CONTROL_CLASS} rounded-full`} disabled={busy} onClick={() => onCorrection(reason.text)}>{reason.label}</button>)}
    </div>
    <input aria-label={COPY.correction} value={text} maxLength={4000} className="focus-ring min-h-11 min-w-0 rounded border border-control bg-input px-2 text-[12px] text-primary"
      onChange={event => setText(event.target.value)} onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} />
    <button type="submit" className={ASK_CONTROL_CLASS} disabled={busy || composing || !text.trim()}>{COPY.sendCorrection}</button>
  </form>;
}
