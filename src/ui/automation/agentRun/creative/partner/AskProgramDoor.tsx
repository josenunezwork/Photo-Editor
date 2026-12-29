import { useEffect, useState } from 'react';

import { programWriters, type ProgramWriter } from '@/lib/automation/program/writeProgram';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { openProgramForWish } from '@/lib/shell/programBoxWindowState';
import { writerName } from '@/ui/canvas/program-box-lazy/programBoxCopy';

import { ASK_PRIMARY_CLASS } from './askCopy';

/**
 * Under a reply that did nothing: a model the person has connected may write a small program for the same words. The button
 * opens the window that shows what is sent; it sends nothing itself. Without a connected model there is no door.
 */
export function AskProgramDoor({ words }: { readonly words: string }) {
  const [writer, setWriter] = useState<ProgramWriter | null>(null);
  useEffect(() => {
    let live = true;
    void programWriters(getPlatformHost().ai).then((found) => { if (live) setWriter(found[0] ?? null); });
    return () => { live = false; };
  }, []);
  return writer ? (
    <div className="grid gap-2 px-1" data-ask-program-door="true">
      <p className="text-[13px] leading-5 text-primary">{`There is no command for this yet. ${writerName(writer)} can write a small program that does it here. You see what is sent first.`}</p>
      <button className={`${ASK_PRIMARY_CLASS} w-fit`} onClick={() => openProgramForWish(words)} type="button">Try a Program…</button>
    </div>
  ) : null;
}
