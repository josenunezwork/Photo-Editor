import { useCallback, useEffect, useState } from 'react';

import { wholePhotoInView } from '@/lib/shell/navigatorPanelView';
import { useEditorStore } from '@/state/editorStore';

const KEPT_KEY = 'gimpshop:canvasNavigator';

function loadKept(): boolean {
  try { return localStorage.getItem(KEPT_KEY) === 'true'; } catch { return false; }
}

function persistKept(kept: boolean): void {
  try { localStorage.setItem(KEPT_KEY, kept.toString()); } catch { /* The choice then lasts for this visit. */ }
}

/**
 * Whether the navigator stands on the photo. Once asked for, it comes with every close view and steps off
 * when the whole photo is in view again, where it would only cover the corner of a picture already shown.
 * Asked for at that moment, it stays until the photo has been zoomed into once.
 */
export function useCanvasNavigator(): { shown: boolean; toggle: () => void } {
  const [kept, setKept] = useState(loadKept);
  const [asked, setAsked] = useState(false);
  const hasDocument = useEditorStore((state) => state.document !== null);
  const closeUp = useEditorStore(({ canvasSize, document, viewport }) => document !== null
    && !wholePhotoInView(document.width, document.height, canvasSize.width, canvasSize.height, viewport));
  const shown = hasDocument && (closeUp ? kept : asked);

  useEffect(() => { if (closeUp) setAsked(false); }, [closeUp]);

  const toggle = useCallback(() => {
    setKept(!shown);
    persistKept(!shown);
    setAsked(!shown && !closeUp);
  }, [closeUp, shown]);

  return { shown, toggle };
}
