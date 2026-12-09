import { useState } from 'react';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import type { AskExperienceProps } from './askPresentationTypes';
import { ASK_CONTROL_CLASS, ASK_COPY } from './askCopy';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { useActiveAskArea } from './area/askAreaState';

/** Copying the editor selection is one explicit decision, separate from Keep. */
export function AskSelectedAreaAction({ session, isCurrent, onInput }: {
  session: CreativePartnerCanvasSessionV1;
  isCurrent: () => boolean;
  onInput: AskExperienceProps['onInput'];
}) {
  const [pending, setPending] = useState(false);
  // A selection Ask already treats as its area shows only the "This area" chip; a second chip would name it twice.
  const asArea = useActiveAskArea(useDocumentExceptEffectPreview()).hasArea;
  const selection = session.selectedArea?.getView();
  if (asArea || selection?.status !== 'available' || selection.regionId) return null;
  const accept = async () => {
    if (pending || !isCurrent()) return;
    setPending(true);
    try {
      const result = await session.selectedArea!.accept();
      if (result.code !== 'accepted' || !isCurrent()) return;
      const context = session.client.getView().inputContext;
      if (context) onInput({ type: 'accept-region', region: result.region, context });
    } finally { setPending(false); }
  };
  return <button type="button" className={`${ASK_CONTROL_CLASS} mt-2 w-fit`} disabled={pending}
    onClick={() => { void accept(); }}>{ASK_COPY.keepToSelectedArea}</button>;
}
