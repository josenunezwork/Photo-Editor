import { useEffect, useState, useSyncExternalStore } from 'react';

import { askProgramBoxSwitch, useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { ASK_QUIET_ACTION_CLASS } from '@/ui/automation/agentRun/creative/partner/askConversationStyle';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { generalImageSessionAddress } from '@/ui/automation/agentRun/generalImage/generalImageConnection';

type Parts = typeof import('./setRunHears');
type Hears = Parts['hearsSetRun'];
const never = (): (() => void) => () => undefined, nothing = (): null => null;

/** Hears a sentence that asks for one look over a set. The one part of it that Ask always loads: with the switch off it takes no sentence, shows nothing and loads nothing. */
export function useSetRun(targets: () => Parameters<Hears>[1]) {
  const isOn = useProgramBoxWindow(({ on }) => on), [parts, setParts] = useState<Parts | null>(null), store = parts?.useSetRunDesk;
  useEffect(() => {
    // On a project no canvas has asked for it yet.
    if (!isOn) return askProgramBoxSwitch();
    let here = true, end: (() => void) | null = null;
    void import('./setRunHears').then((loaded) => { if (here) { setParts(loaded); end = loaded.watchWhatIsHere({ engineAddress: generalImageSessionAddress, looks: { primary: ASK_PRIMARY_CLASS, control: ASK_CONTROL_CLASS, quiet: ASK_QUIET_ACTION_CLASS } }); } }).catch(() => undefined);
    return () => { here = false; end?.(); };
  }, [isOn]);
  const job = useSyncExternalStore(store?.subscribe ?? never, store?.getState ?? nothing)?.job;
  return {
    hears: (words: string, hasOtherDrafts: boolean, record: Parameters<Hears>[3]): boolean => parts?.hearsSetRun(words, targets(), hasOtherDrafts, record) ?? false,
    turn: parts && job && targets().project?.id === job.projectId ? { reply: <parts.SetRunCard job={job} />, strokes: true, undoes: true } : null,
  };
}
