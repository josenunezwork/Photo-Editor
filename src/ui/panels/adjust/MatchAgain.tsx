import { useState } from 'react';

import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

const COPY = {
  match: 'Match Again',
  matching: 'Matching…',
  failed: 'It could not be matched here. Try again.',
} as const;

/** Fits a thing from another photo to the place it stands in now. */
export function MatchAgain({ layerId }: { readonly layerId: string }) {
  const actions = useCanvasActions();
  const [busy, setBusy] = useState(false);
  const match = async () => {
    setBusy(true);
    const matched = await import('@/ui/dialogs/add-from-photo-lazy/addThing')
      .then(({ matchAgain }) => matchAgain(layerId, new AbortController().signal)).catch(() => false);
    setBusy(false);
    if (!matched) actions?.showToast(COPY.failed, 'error');
  };
  return (
    <button className={`${BUTTON_SECONDARY} w-full`} data-match-light-again="" type="button" {...busyRefusal(busy, () => { void match(); })}>
      <SteadyLabel busy={busy} rest={COPY.match} working={COPY.matching} />
    </button>
  );
}
