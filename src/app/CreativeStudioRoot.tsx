import type { MutableRefObject } from 'react';

import { CreativeStudioWorkspace, type CreativeStudioController } from '@/ui/automation/studio/CreativeStudioWorkspace';

export interface CreativeStudioRootProps {
  readonly active: boolean;
  readonly focusRequest: number;
  readonly onClose: () => void;
  readonly returnFocusRef: MutableRefObject<HTMLElement | null>;
  readonly controller?: CreativeStudioController | null;
}

/**
 * Composition seam only. There is intentionally no demo controller here:
 * a presentation fallback must never mint activation or claim publication.
 */
export function CreativeStudioRoot({ active, focusRequest, onClose, returnFocusRef, controller = null }: CreativeStudioRootProps) {
  return <CreativeStudioWorkspace active={active} controller={controller} focusRequest={focusRequest} onClose={onClose} returnFocusRef={returnFocusRef} />;
}
