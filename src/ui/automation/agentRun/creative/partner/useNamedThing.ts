import { useEffect, useRef, useState } from 'react';

import { useEditorStore } from '@/state/editorStore';
import { setAskAreaLitThing, type AskAreaThing } from './area/askAreaThings';
import { isLargerThanNamed } from './partOrWhole';
import { findOnPhoto, markOfFound, mayFindByName, type FoundOnPhoto } from './namedThingOnPhoto';

/** `off`: this app finds nothing by name, or a click has settled it: ask as ever. */
export type NamedThingStage = 'off' | 'finding' | 'sure' | 'unsure' | 'several' | 'none';
export interface NamedThingSearch {
  readonly stage: NamedThingStage;
  /** What fits, the likeliest first. */
  readonly things: readonly AskAreaThing[];
  /** What is outlined while nothing is pointed at. */
  readonly all: AskAreaThing | null;
  /** The found thing at a place of the photo, 0 to 1. */
  readonly at: (x: number, y: number) => AskAreaThing | null;
  /** That thing as large as the photo; null once the photo has changed. */
  readonly markOf: (thing: AskAreaThing, signal: AbortSignal) => Promise<Float32Array | null>;
  /** The person points at it themselves. */
  readonly leave: () => void;
}

/** Looks for the thing a wish names, as soon as it is asked for (`waits`), and outlines what it found. The photo can be clicked meanwhile. */
export function useNamedThing(name: string, takesOut: boolean, waits: boolean): NamedThingSearch {
  const [stage, setStage] = useState<NamedThingStage>('off'), [seen, setSeen] = useState<FoundOnPhoto | null>(null), own = useRef<AbortController | null>(null);
  const id = useEditorStore(state => state.document?.id), revision = useEditorStore(state => state.document?.revision);
  useEffect(() => {
    const { document } = useEditorStore.getState();
    setStage('off');
    setSeen(null);
    if (!waits || !name || !document || !mayFindByName()) return undefined;
    const search = own.current = new AbortController();
    void findOnPhoto(document, name, takesOut, search.signal, () => { setStage('finding'); }).catch(() => null).then(outlined => {
      if (search.signal.aborted) return;
      // "The sticker" was named and the whole mug outlined: that is asked about after a click, never taken for found.
      const found = takesOut && outlined?.things.some(({ alpha }) => isLargerThanNamed(name, alpha.reduce((sum, one) => sum + (one > 127 ? 1 : 0), 0) / alpha.length)) ? null : outlined;
      setSeen(found);
      setStage(!found ? 'off' : found.found === 'one' ? 'sure' : found.found === 'none' ? 'none' : found.things.length > 1 ? 'several' : 'unsure');
    });
    return () => { search.abort(); };
  }, [id, name, revision, takesOut, waits]);
  const all = stage === 'off' ? null : seen?.all ?? null;
  useEffect(() => {
    if (!all) return undefined;
    setAskAreaLitThing(all);
    return () => { setAskAreaLitThing(null); };
  }, [all]);
  return {
    stage, all, things: seen?.things ?? [],
    at: (x, y) => (seen && stage !== 'off' ? seen.things.find(({ alpha }) => alpha[Math.min(seen.height - 1, Math.floor(y * seen.height)) * seen.width + Math.min(seen.width - 1, Math.floor(x * seen.width))]! > 127) ?? null : null),
    markOf: async (thing, signal) => {
      const { document } = useEditorStore.getState();
      if (!seen || !document) return null;
      const mark = await markOfFound(document, thing, seen, signal);
      return useEditorStore.getState().document === document ? mark : null;
    },
    leave: () => { own.current?.abort(); setStage('off'); },
  };
}
