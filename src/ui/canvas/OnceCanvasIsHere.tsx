import { useState, type ReactNode } from 'react';

import { useOptionalCanvasActions } from './CanvasActionsContext';
import { earlyCanvasActions } from './earlyCanvasActions';

/** Mounts its children once the canvas can answer, and keeps them: a browser client starts as soon as the bridge's global appears. */
export function OnceCanvasIsHere({ children }: { children: ReactNode }) {
  const hasCanvas = useOptionalCanvasActions() !== earlyCanvasActions;
  const [mounts, setMounts] = useState(hasCanvas);
  if (hasCanvas && !mounts) setMounts(true);
  return mounts ? <>{children}</> : null;
}
