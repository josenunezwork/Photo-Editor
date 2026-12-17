import { useEffect, useId, useState } from 'react';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import type { AskExperienceProps } from './askPresentationTypes';
import { ASK_CONTROL_CLASS, ASK_COPY } from './askCopy';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { useActiveAskArea } from './area/askAreaState';
import { ASK_SELECTED_AREA_FALLBACK_COPY, askSelectedAreaRefusalCopy } from './askSelectedAreaCopy';

/** Copying the editor selection is one explicit decision, separate from Keep. */
export function AskSelectedAreaAction({ session, isCurrent, onInput }: {
  session: CreativePartnerCanvasSessionV1;
  isCurrent: () => boolean;
  onInput: AskExperienceProps['onInput'];
}) {
  const [pending, setPending] = useState(false);
  // A selection Ask already treats as its area shows only the "This area" chip; a second chip would name it twice.
  const doc = useDocumentExceptEffectPreview();
  const asArea = useActiveAskArea(doc).hasArea;
  const [message, setMessage] = useState(null as string | null);
  const messageId = useId();
  const docSelection = doc?.selection;
  // A new selection makes the old refusal stale.
  useEffect(() => { setMessage(null); }, [docSelection]);
  const selection = session.selectedArea?.getView();
  if (asArea || selection?.status !== 'available' || selection.regionId) return null;
  const accept = async () => {
    if (pending || !isCurrent()) return;
    setPending(true);
    setMessage(null);
    try {
      const result = await session.selectedArea!.accept();
      if (!isCurrent()) return;
      if (result.code !== 'accepted') { setMessage(askSelectedAreaRefusalCopy(result.code)); return; }
      const context = session.client.getView().inputContext;
      if (context) onInput({ type: 'accept-region', region: result.region, context });
    } catch { if (isCurrent()) setMessage(ASK_SELECTED_AREA_FALLBACK_COPY); } finally { setPending(false); }
  };
  return <>
    {/* aria-disabled, not disabled: a natively disabled button drops focus to the page, so a refusal would be read by nobody. */}
    <button type="button" className={`${ASK_CONTROL_CLASS} mt-2 w-fit aria-disabled:cursor-not-allowed aria-disabled:opacity-50`} aria-disabled={pending || undefined}
      aria-describedby={message ? messageId : undefined}
      onClick={() => { void accept(); }}>{ASK_COPY.keepToSelectedArea}</button>
    {message ? <p id={messageId} role="status" className="mt-1 text-xs">{message}</p> : null}
  </>;
}
