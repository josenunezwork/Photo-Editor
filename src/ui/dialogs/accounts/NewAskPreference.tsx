import { useEffect, useId, useState } from 'react';

import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { countNoun } from '@/lib/shell/copyFormat';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { chooseNewAsk, whatIsNotKept, type NotKept } from '@/ui/canvas/ask-face-lazy/newAskSetting';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { SwitchFace } from '@/ui/primitives/Switch';

const COPY = {
  label: 'New Ask',
  description: 'Writes programs to do the work, on this Mac. Works with your Claude plan or a Claude API key; with no AI account connected, Ask stays as it was. You see what is sent, and any price, before it goes. Changes at once, without a restart.',
  forced: 'On for as long as the app runs: it was started that way.',
  failed: 'This could not be saved. Nothing has changed.',
  goesOff: { bar: 'Ask still has work that is not kept. It stays open until you keep it or close it.', set: 'A set is not kept yet. It stays on its project until you keep or discard it.', files: (count: number) => `Ask made ${countNoun(count, 'file')} that ${count === 1 ? 'is' : 'are'} not saved yet. To save them, turn this on again before you close the app.` },
  back: 'Leave It On', off: 'Turn Off',
} as const;
const wordsFor = (one: NotKept): string => (one.is === 'files' ? COPY.goesOff.files(one.count) : COPY.goesOff[one.is]);

/** The row in Preferences ▸ Ask, only in the Mac app. */
export default function NewAskPreference() {
  const on = useProgramBoxWindow(state => state.on), id = useId();
  const [isForced, setIsForced] = useState<boolean | null>(null), [asks, setAsks] = useState<NotKept | null>(null), [waits, setWaits] = useState<NotKept | null>(null), [hasFailed, setHasFailed] = useState(false), [isBusy, setIsBusy] = useState(false);
  useEffect(() => {
    let isHere = true;
    void getPlatformHost().programBox?.status({}).then((reply) => {
      if (!isHere || !reply.ok) return;
      useProgramBoxWindow.setState({ on: reply.value.on, isNew: !reply.value.isKnown });
      setIsForced(reply.value.isForced);
      if (!reply.value.on) void whatIsNotKept().then((found) => { if (isHere) setWaits(found); });
    });
    return () => { isHere = false; };
  }, []);
  if (isForced === null) return null;
  const choose = async (next: boolean, isSure = false) => {
    if (isBusy) return;
    setIsBusy(true); setHasFailed(false);
    try {
      const found = next ? null : await whatIsNotKept();
      if (found && !isSure) { setAsks(found); return; }
      const isStored = await chooseNewAsk(next);
      setHasFailed(!isStored); setAsks(null); setWaits(isStored ? found : null);
    } catch { setHasFailed(true); } finally { setIsBusy(false); }
  };
  return (
    <div>
      <button aria-checked={on} aria-describedby={`${id}-help`} aria-disabled={isForced || undefined} aria-labelledby={`${id}-name`} className="focus-ring flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 px-3 py-1.5 text-left transition-colors duration-[var(--motion-fast)] hover:bg-control-fill-hover aria-disabled:cursor-default" onClick={() => { if (!isForced) void choose(!on); }} role="switch" type="button">
        <span className="block min-w-0">
          <span className="block text-[12px] text-primary" id={`${id}-name`}>{COPY.label}</span>
          <span className="block text-[11px] leading-snug text-muted" id={`${id}-help`}>{isForced ? COPY.forced : COPY.description}</span>
        </span>
        <SwitchFace on={on} />
      </button>
      {hasFailed || asks || (waits && !on) ? (
        <div className="flex items-center gap-2 px-3 py-2">
          <p className="min-w-0 flex-1 text-[12px] leading-4 text-primary" role="alert">{hasFailed ? COPY.failed : wordsFor((asks ?? waits)!)}</p>
          {asks && !hasFailed ? <>
            <button className={BUTTON_SECONDARY} onClick={() => void choose(false, true)} type="button">{COPY.off}</button>
            <button className={BUTTON_SECONDARY} onClick={() => setAsks(null)} type="button">{COPY.back}</button>
          </> : null}
        </div>
      ) : null}
    </div>
  );
}
