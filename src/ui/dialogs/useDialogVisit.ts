import { useState } from 'react';

/** Counts the times a dialog has opened. As the body's key it starts every visit from the photo, not the last draft. */
export function useDialogVisit(open: boolean): number {
  const [state, setState] = useState({ open, visit: 0 });
  if (state.open === open) return state.visit;
  const next = { open, visit: state.visit + (open ? 1 : 0) };
  setState(next);
  return next.visit;
}
