import { useMemo, useState, type MutableRefObject } from 'react';

import { CreativeStudioWorkspace, type CreativeStudioController } from '@/ui/automation/studio/CreativeStudioWorkspace';

export interface CreativeStudioRootProps {
  readonly active: boolean;
  readonly focusRequest: number;
  readonly onClose: () => void;
  readonly returnFocusRef: MutableRefObject<HTMLElement | null>;
  readonly controller?: CreativeStudioController;
}

/**
 * Composition seam only. The temporary local controller is deliberately
 * presentation-safe; later integration injects the reviewed candidate and
 * activation controller without changing Studio UI authority.
 */
export function CreativeStudioRoot({ active, focusRequest, onClose, returnFocusRef, controller }: CreativeStudioRootProps) {
  const [activation, setActivation] = useState<CreativeStudioController['activation']>('not-requested');
  const [published, setPublished] = useState(false);
  const fallback = useMemo<CreativeStudioController>(() => ({
    sourceAvailable: true,
    sourceStale: false,
    activation,
    requestPublicationActivation: () => setActivation('ready'),
    publishAsNewEditableDesign: async () => {
      if (activation !== 'ready') return false;
      setActivation('used');
      setPublished(true);
      return true;
    },
  }), [activation]);
  // Keep the fake visibly non-authoritative: it only demonstrates the UI
  // gate until the checked publication bridge is injected by its owner.
  const selected = controller ?? fallback;
  return <CreativeStudioWorkspace active={active} controller={published && !controller ? { ...selected, activation: 'used' } : selected} focusRequest={focusRequest} onClose={onClose} returnFocusRef={returnFocusRef} />;
}
