import { useCallback, useEffect, useRef, useState } from 'react';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import type { GeneralImageKeepAgain } from './generalImageKeepAgainCanvas';
import type { GeneralImageKeptUndoBefore, useGeneralImageKeptUndo } from './useGeneralImageKeptUndo';

/** Keep Again beside "Undone.": publishes the received result once more and offers Undo for the command it adds. */
export function useGeneralImageKeepAgain(keptUndo: Pick<ReturnType<typeof useGeneralImageKeptUndo<undefined>>, 'before' | 'admit'>) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const running = useRef(false);
  const { before, admit } = keptUndo;
  const run = useCallback(async (again: GeneralImageKeepAgain, onKept: (landed: Readonly<{ before: GeneralImageKeptUndoBefore; layerId: string }>) => void) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setProblem(null);
    const history = before();
    let result: Awaited<ReturnType<GeneralImageKeepAgain['publish']>>;
    try {
      result = await again.publish();
    } catch {
      result = { status: 'uncertain' };
    } finally {
      running.current = false;
    }
    if (!mounted.current) return;
    setBusy(false);
    if (result.status === 'published') {
      admit(history, result.layerId);
      onKept({ before: history, layerId: result.layerId });
    } else setProblem(result.status === 'stale' ? COPY.keepAgainChanged : result.status === 'uncertain' ? COPY.keepAgainUnconfirmed : COPY.keepAgainFailed);
  }, [before, admit]);
  const clear = useCallback(() => setProblem(null), []);
  /** The result may be on the photo, so nothing beside this problem may say the photo is as it was. */
  const unconfirmed = problem === COPY.keepAgainUnconfirmed;
  return { busy, problem, unconfirmed, run, clear };
}
