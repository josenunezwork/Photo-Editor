import { useEffect, useState } from 'react';

import { programWriters, type ProgramWriter } from '@/lib/automation/program/writeProgram';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { openProgramForWish, useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { useEditorStore } from '@/state/editorStore';
import { writerName } from '@/ui/canvas/program-box-lazy/programBoxCopy';

import { ASK_CONTROL_CLASS } from './askCopy';

/**
 * Under a reply that did nothing: a model the person has connected may write a small program for the same words. The button
 * opens the window that shows what is sent; it sends nothing itself. Without a connected model there is no door, only what it needs.
 */
export function AskProgramDoor({ words }: { readonly words: string }) {
  const documentId = useEditorStore(state => state.document?.id), isDone = useProgramBoxWindow(({ kept }) => kept !== null && kept.wish === words && kept.documentId === documentId);
  const [writer, setWriter] = useState<ProgramWriter | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void programWriters(getPlatformHost().ai).then((found) => { if (live) setWriter(found.find(({ kind }) => kind === 'cli') ?? null); });
    return () => { live = false; };
  }, []);
  if (writer === null) return <p className="text-[13px] leading-5 text-secondary" data-ask-program-needs="true">With your Claude plan or a Claude API key, Ask can try more. Set it up in Preferences, under Power.</p>;
  return writer ? (
    <div className="grid gap-2" data-ask-program-door="true">
      <p className="text-[13px] leading-5 text-primary">{isDone ? 'A program did this. Undo takes it back.' : `${writerName(writer)} can write a program for this. You see what is sent before it goes.`}</p>
      <button className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => openProgramForWish(words)} type="button">{isDone ? 'Try Again…' : 'Try a Program…'}</button>
    </div>
  ) : null;
}
