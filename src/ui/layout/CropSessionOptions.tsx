import { useState } from 'react';

import { useCropSession } from '@/tools/cropSession';
import { cropActionStripCopy as COPY } from '@/ui/canvas/overlay/cropActionStripCopy';

const MIN_ASPECT = 0.01;
const MAX_ASPECT = 10000;

function CustomAspectInput({ label, value, onCommit }: {
  label: string;
  value: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);

  return <input
    aria-label={label}
    className="h-7 w-12 rounded border border-border bg-input px-1 text-[11px]"
    max={MAX_ASPECT}
    min={MIN_ASPECT}
    onBlur={(event) => {
      const next = event.currentTarget.valueAsNumber;
      setDraft(null);
      if (next >= MIN_ASPECT && next <= MAX_ASPECT && next !== value) onCommit(next);
    }}
    onChange={(event) => setDraft(event.currentTarget.value)}
    step="0.1"
    type="number"
    value={draft ?? value}
  />;
}

export function CropSessionOptions({ restart }: { restart: () => void }) {
  const session = useCropSession();
  const update = (patch: Partial<typeof session>) => { useCropSession.setState(patch); restart(); };
  const button = 'focus-ring h-7 shrink-0 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover';
  return <div className="flex shrink-0 items-center gap-1">
    <button aria-pressed={session.custom} className={button} onClick={() => update({ custom: !session.custom })} type="button">{COPY.custom}</button>
    {session.custom ? <>
      <CustomAspectInput label={COPY.customWidth} value={session.width} onCommit={width => update({ width })} />
      <span aria-hidden="true">:</span>
      <CustomAspectInput label={COPY.customHeight} value={session.height} onCommit={height => update({ height })} />
    </> : null}
    <button aria-pressed={session.flipped} className={button} onClick={() => update({ flipped: !session.flipped })} type="button">{COPY.flip}</button>
  </div>;
}
