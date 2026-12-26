import { useEffect, useState } from 'react';

import { useEditorStore } from '@/state/editorStore';

import type { HistoryBrushMark } from './HistoryBrushMark';

type Mark = typeof HistoryBrushMark;

/** The mark beside a step, while the History Brush is in hand. Until its file is here there is none, and each pick asks for it again. */
export function useHistoryBrushMark(): Mark | null {
  const inHand = useEditorStore((state) => state.activeTool === 'historyBrush');
  const [loaded, setLoaded] = useState<{ readonly Mark: Mark } | null>(null);
  useEffect(() => {
    if (inHand && !loaded) void import('./HistoryBrushMark').then((file) => { setLoaded({ Mark: file.HistoryBrushMark }); }, () => undefined);
  }, [inHand, loaded]);
  return inHand && loaded ? loaded.Mark : null;
}
