/** Which photos of the set in Ask the grid shows: all of them, or those with one reason to look at them. */

import { useEffect, useMemo, useState } from 'react';
import type { AskSetGridResults } from './askSetGridBridge';
import { aimAskSet } from './askSetAim';
import { askSetDoubtGroups, type AskSetShow } from './askSetDoubts';

export function useAskSetDoubts(projectId: string, results: AskSetGridResults | null, setHere: boolean) {
  const groups = useMemo(() => results ? askSetDoubtGroups(results.byRef.values()) : [], [results]);
  const [chosen, choose] = useState<AskSetShow>('all');
  useEffect(() => { if (!setHere) { choose('all'); aimAskSet(null); } }, [setHere]);
  useEffect(() => () => aimAskSet(null), [projectId]);
  // A reason without photos left shows all of them again.
  const show: AskSetShow = groups.some(group => group.kind === chosen) ? chosen : 'all';
  return { groups, show, choose };
}
