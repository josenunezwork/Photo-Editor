import { useEffect, useMemo, useState } from 'react';

import type { Look } from '@/lib/automation/program/programLook';
import type { SeenPicture } from '@/lib/automation/program/programTask';
import type { ProgramWriter } from '@/lib/automation/program/writeProgram';
import { BUTTON_ASK } from '@/ui/primitives/buttonStyles';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { Select } from '@/ui/primitives/Select';

import { PROGRAM_BOX_COPY as COPY, sentWords, writerName } from './programBoxCopy';

const NONE: readonly SeenPicture[] = [];
/** A photo with a longer edge is made smaller to this (programGlance.ts, kit/looks.ts). */
const SMALL_EDGE = 640;

/**
 * What is sent, to whom, and the one button that sends it. The words, the picture and the whole text are the very ones that
 * leave; until the photos have been looked at, and while anything runs, the button is off.
 */
export function WishCard({ busy, files, glance, label, onSend, onTick, onWriter, prompt, ready, ticked, writer, writers }: Readonly<{
  busy: boolean; /** The files it is about; null for the open photo. */ files: readonly File[] | null; glance: Look | null; label: string;
  /** Whether the pictures go along. The window keeps it: a picture the person keeps back stays kept back when this card comes again. */ ticked: boolean; onTick: (ticked: boolean) => void;
  onSend: (pictures: readonly SeenPicture[]) => void; onWriter: (id: string) => void; prompt: (pictures: number) => string; ready: boolean; writer: ProgramWriter; writers: readonly ProgramWriter[];
}>) {
  const [urls, setUrls] = useState<readonly string[]>([]), pictures = glance?.pictures ?? NONE, sends = ticked && pictures.length > 0, [alone] = pictures;
  const isWhole = sends && pictures.length === 1 && (files === null || files.length === 1) && Math.max(alone!.width, alone!.height) < SMALL_EDGE;
  useEffect(() => {
    const made = pictures.map(({ jpeg }) => URL.createObjectURL(new Blob([jpeg], { type: 'image/jpeg' })));
    setUrls(made);
    return () => { for (const url of made) URL.revokeObjectURL(url); };
  }, [pictures]);
  const options = useMemo(() => writers.map(one => ({ value: one.id, label: writerName(one) })), [writers]);
  return (
    <div className="flex flex-col gap-2 rounded-floating bg-panel-raised p-3">
      {writers.length > 1 ? <div className="flex items-center gap-2 text-[12px] text-secondary"><span className="shrink-0">{COPY.writer}</span><Select className="min-w-0 flex-1" disabled={busy} label={COPY.writer} onChange={onWriter} options={options} value={writer.id} /></div> : null}
      <p className="whitespace-pre-line text-[12px] leading-4 text-secondary">{sentWords(writer, files, sends ? pictures.length : 0, isWhole)}</p>
      {urls.length > 0 ? <div className="flex gap-2 overflow-x-auto">{urls.map(url => <img alt="" className={`max-h-32 shrink-0 self-start rounded border border-border ${sends ? '' : 'opacity-40'}`} key={url} src={url} />)}</div> : null}
      {pictures.length > 0 ? <Checkbox checked={ticked} disabled={busy} label={<span className="text-[12px] text-primary">{COPY.picture(pictures.length)}</span>} onChange={event => onTick(event.currentTarget.checked)} /> : null}
      <details className="text-[12px] text-secondary">
        <summary className="focus-ring cursor-pointer rounded hover:text-primary">{COPY.showSent}</summary>
        <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-inset p-2 text-[11px]">{glance ? prompt(sends ? pictures.length : 0) : ''}</pre>
        {writer.id === 'claude' ? <p className="mt-1">{COPY.adds}</p> : null}
      </details>
      <button className={`${BUTTON_ASK} self-start`} disabled={busy || !ready || glance === null} onClick={() => onSend(sends ? pictures : NONE)} type="button">{label}</button>
    </div>
  );
}
