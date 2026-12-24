import { useEffect, useState } from 'react';

import { readPhotoColorSource } from '@/lib/color/photoColorSource';

const SETTLE_MS = 250;

/**
 * The open document's own colors, then its photo's main ones; none without a photo. Read again when `revision` changes,
 * once it has held still: a color being dragged would otherwise repaint its own swatch on every tick.
 */
export function useDocumentColors(limit: number, revision: unknown = null): readonly string[] {
  const [colors, setColors] = useState<readonly string[]>([]);
  const empty = colors.length === 0;
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      const read = readPhotoColorSource()?.readColors() ?? Promise.resolve([]);
      void read.then((next) => {
        if (live) setColors((before) => (before.length === Math.min(next.length, limit) && before.every((color, index) => color === next[index]) ? before : next.slice(0, limit)));
      });
    }, empty ? 0 : SETTLE_MS);
    return () => { live = false; window.clearTimeout(timer); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `empty` only picks the first read's delay; a read that fills the row must not start another.
  }, [limit, revision]);
  return colors;
}
