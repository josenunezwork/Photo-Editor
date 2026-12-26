import { create } from 'zustand';

/** What draws the ready shapes and knows their numbers. The editor starts without it: the menu or a saved shape asks for it. */
type ReadyShapeDrawings = typeof import('./readyShapes');

const useDrawings = create<{ readonly drawings: ReadyShapeDrawings | null }>(() => ({ drawings: null }));
/** Without a connection, moving the pointer over a ready shape must not ask again at every move. */
const ASK_AGAIN_MS = 5000;
let asked = false;

/** Null until they are here; the first asking loads them. */
export function readyShapeDrawings(): ReadyShapeDrawings | null {
  const { drawings } = useDrawings.getState();
  if (!drawings && !asked) {
    asked = true;
    void import('./readyShapes').then((loaded) => useDrawings.setState({ drawings: loaded }), () => { setTimeout(() => { asked = false; }, ASK_AGAIN_MS); });
  }
  return drawings;
}

/** For a component that has to be drawn again when they arrive. It asks for nothing. */
export const useReadyShapeDrawings = (): ReadyShapeDrawings | null => useDrawings((state) => state.drawings);
