import { useState } from 'react';

import { BACKGROUND_REPLACEMENT_COPY as COPY } from '@/lib/selection/backgroundReplacementCopy';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

interface Props {
  existingMask: boolean;
  keep: (color: string | null) => boolean;
  close: () => void;
}

export function BackgroundReplacementDialog({ existingMask, keep, close }: Props) {
  const [backdrop, setBackdrop] = useState('white');
  const [color, setColor] = useState('#ffffff');
  const [error, setError] = useState(false);

  function keepBackdrop() {
    if (keep(backdrop === 'none' ? null : backdrop === 'white' ? '#ffffff' : color)) close();
    else setError(true);
  }

  return (
    <Dialog
      open
      title={COPY.title}
      description={existingMask ? COPY.existingMaskInfo : COPY.maskInfo}
      overlayClassName="!bg-transparent"
      surfaceWidthClass="w-[min(376px,calc(100vw-24px))]"
      surfaceStyle={{ left: 'max(50%, calc(100% - 200px))' }}
      onOpenChange={open => { if (!open) close(); }}
      footer={
        <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} type="button" onClick={close}>{COPY.cancel}</button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} type="button" onClick={keepBackdrop}>{COPY.keep}</button>
        </>
      }
    >
      <div className="space-y-3 text-[12px] text-primary">
        <label className="flex flex-col gap-1.5">
          {COPY.mode}
          <select className="focus-ring min-h-9 rounded border border-control bg-input px-2" value={backdrop} onChange={event => setBackdrop(event.currentTarget.value)}>
            <option value="white">{COPY.white}</option>
            <option value="custom">{COPY.color}</option>
            {!existingMask && <option value="none">{COPY.noFill}</option>}
          </select>
        </label>
        {backdrop === 'custom' && (
          <label className="flex items-center justify-between gap-2">
            {COPY.customColor}
            <input className="focus-ring h-9 w-14 rounded border border-control bg-input px-1" type="color" value={color} onChange={event => setColor(event.currentTarget.value)} />
          </label>
        )}
        {error && <p role="alert" className="text-secondary">{COPY.unavailable}</p>}
      </div>
    </Dialog>
  );
}
