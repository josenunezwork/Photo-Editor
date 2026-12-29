import { useEffect, useMemo, useState } from 'react';

import type { Look } from '@/lib/automation/program/programLook';
import type { SeenPicture } from '@/lib/automation/program/programTask';
import type { ProgramWriter } from '@/lib/automation/program/writeProgram';
import { BUTTON_ASK } from '@/ui/primitives/buttonStyles';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { Select } from '@/ui/primitives/Select';

import { PROGRAM_BOX_COPY as COPY, sentWords, writerName } from './programBoxCopy';

/**
 * What is sent, to whom, and the one button that sends it. The words, the picture and the whole text are the very ones that
 * leave; until the photos have been looked at, and while anything runs, the button is off.
 */
export function WishCard({ busy, files, glance, label, onSend, onWriter, prompt, ready, writer, writers }: Readonly<{
  busy: boolean; /** The files it is about; null for the open photo. */ files: readonly File[] | null; glance: Look | null; label: string;
  onSend: (picture: SeenPicture | null) => void; onWriter: (id: string) => void; prompt: (hasPicture: boolean) => string; ready: boolean; writer: ProgramWriter; writers: readonly ProgramWriter[];
}>) {
  const [ticked, setTicked] = useState(true), [url, setUrl] = useState<string | null>(null), picture = glance?.picture ?? null, sends = ticked && picture !== null;
  useEffect(() => {
    if (!picture) { setUrl(null); return undefined; }
    const made = URL.createObjectURL(new Blob([picture.jpeg], { type: 'image/jpeg' }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [picture]);
  const options = useMemo(() => writers.map(one => ({ value: one.id, label: writerName(one) })), [writers]);
  return (
    <div className="flex flex-col gap-2 rounded-floating bg-panel-raised p-3">
      {writers.length > 1 ? <div className="flex items-center gap-2 text-[12px] text-secondary"><span className="shrink-0">{COPY.writer}</span><Select className="min-w-0 flex-1" disabled={busy} label={COPY.writer} onChange={onWriter} options={options} value={writer.id} /></div> : null}
      <p className="whitespace-pre-line text-[12px] leading-4 text-secondary">{sentWords(writer, files, sends)}</p>
      {url ? <img alt="" className={`max-h-32 self-start rounded border border-border ${sends ? '' : 'opacity-40'}`} src={url} /> : null}
      {picture ? <Checkbox checked={ticked} disabled={busy} label={<span className="text-[12px] text-primary">{COPY.picture}</span>} onChange={event => setTicked(event.currentTarget.checked)} /> : null}
      <details className="text-[12px] text-secondary">
        <summary className="focus-ring cursor-pointer rounded hover:text-primary">{COPY.showSent}</summary>
        <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-inset p-2 text-[11px]">{glance ? prompt(sends) : ''}</pre>
        {writer.id === 'claude' ? <p className="mt-1">{COPY.adds}</p> : null}
      </details>
      <button className={`${BUTTON_ASK} self-start`} disabled={busy || !ready || glance === null} onClick={() => onSend(sends ? picture : null)} type="button">{label}</button>
    </div>
  );
}
