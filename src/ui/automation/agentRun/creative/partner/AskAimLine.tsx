import { X } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { aimAskSet, askSetAim, subscribeAskSetAim } from '@/ui/projects/askSetAim';
import { ASK_SET_DOUBT_COPY as COPY } from '@/ui/projects/askSetDoubts';
import { BUTTON_CHIP_GHOST } from '@/ui/primitives/buttonStyles';

/** What Ask's empty box says while its next sentence is about the photos chosen on the grid only, else null. */
export function useAskAimWords(): string | null {
  const aim = useSyncExternalStore(subscribeAskSetAim, askSetAim, askSetAim);
  return aim ? COPY.placeholder(aim.refIds.length) : null;
}

/** Above Ask's box while its next sentence is about the photos chosen on the grid only; pressing it makes it about all again. */
export function AskAimLine() {
  const aim = useSyncExternalStore(subscribeAskSetAim, askSetAim, askSetAim);
  if (!aim) return null;
  return <div data-ask-aim={aim.refIds.length} className="flex px-3 pt-2">
    <button type="button" className={`${BUTTON_CHIP_GHOST} gap-1 bg-accent-surface-strong tabular-nums text-primary`} title={COPY.aimedOff} aria-label={`${COPY.aimed(aim.refIds.length)}. ${COPY.aimedOff}`}
      onClick={() => aimAskSet(null)}>{COPY.aimed(aim.refIds.length)}<X aria-hidden="true" className="h-3 w-3" /></button>
  </div>;
}
