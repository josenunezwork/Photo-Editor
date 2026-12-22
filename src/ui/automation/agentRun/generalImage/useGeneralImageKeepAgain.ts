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
  const { before, admit } = keptUndo;
  const run = useCallback(async (again: GeneralImageKeepAgain, onKept: (landed: Readonly<{ before: GeneralImageKeptUndoBefore; layerId: string }>) => void) => {
    setBusy(true);
    setProblem(null);
    const history = before();
    const result = await again.publish();
    if (!mounted.current) return;
    setBusy(false);
    if (result.status === 'published') {
      admit(history, result.layerId);
      onKept({ before: history, layerId: result.layerId });
    } else setProblem(result.status === 'stale' ? COPY.keepAgainChanged : result.status === 'uncertain' ? COPY.keepAgainUnconfirmed : COPY.keepAgainFailed);
  }, [before, admit]);
  const clear = useCallback(() => setProblem(null), []);
  return { busy, problem, run, clear };
}
