import { useEffect, useState, useSyncExternalStore } from 'react';

import { askProgramBoxSwitch, useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { ASK_QUIET_ACTION_CLASS } from '@/ui/automation/agentRun/creative/partner/askConversationStyle';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';

type Parts = typeof import('./setRunHears');
type Hears = Parts['hearsSetRun'];
const never = (): (() => void) => () => undefined, nothing = (): null => null;

/** Hears a sentence that asks for one look over a set. The one part of it that Ask always loads: with the switch off it takes no sentence, shows nothing and loads nothing. */
export function useSetRun(targets: () => Parameters<Hears>[1]) {
  const isOn = useProgramBoxWindow(({ on }) => on), isNew = useProgramBoxWindow(state => state.isNew), /** Turned off while a set was not kept: that one stays. */ stays = useProgramBoxWindow(state => !state.on && state.set !== null), [parts, setParts] = useState<Parts | null>(null), store = parts?.useSetRunDesk;
  // A set not kept goes after seven days, also when the switch is off by now. Where none was ever made, nothing is loaded.
  useEffect(() => { void (globalThis as { readonly indexedDB?: Partial<IDBFactory> }).indexedDB?.databases?.().then(async (all) => { if (all.some(({ name }) => name === 'gimpshop-ask-set')) await (await import('./setRunStore')).forgetOldSets(); }).catch(() => undefined); }, []);
  useEffect(() => {
    // On a project no canvas has asked for it yet.
    if (!isOn) askProgramBoxSwitch();
    if (!isOn && !stays) return undefined;
    let here = true, end: (() => void) | null = null;
    void import('./setRunHears').then((loaded) => { if (here) { setParts(loaded); if (isOn) end = loaded.watchWhatIsHere({ looks: { primary: ASK_PRIMARY_CLASS, control: ASK_CONTROL_CLASS, quiet: ASK_QUIET_ACTION_CLASS } }); } }).catch(() => undefined);
    return () => { here = false; end?.(); };
  }, [isOn, stays]);
  const job = useSyncExternalStore(store?.subscribe ?? never, store?.getState ?? nothing)?.job;
  return {
    hears: (words: string, hasOtherDrafts: boolean, record: Parameters<Hears>[3], isDoneHere: boolean, project = targets().project?.id): boolean => (isOn || (job != null && job.projectId === targets().project?.id)) && (parts?.hearsSetRun(words, targets(), hasOtherDrafts, record, () => targets().project?.id === project, isDoneHere || useProgramBoxWindow.getState().wantsEarlier) ?? false),
    turn: parts && job && targets().project?.id === job.projectId ? { reply: isNew && job.useView.getState().show === 'card' ? <parts.NewAskCard /> : <parts.SetRunCard job={job} />, strokes: true, undoes: true } : null,
  };
}
