import { useState } from 'react';

import { BACKGROUND_REPLACEMENT_COPY as COPY } from '@/lib/selection/backgroundReplacementCopy';
import { ColorSwatch, Dialog, Select } from '@/ui/primitives';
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
        <div className="flex flex-col gap-1.5">
          <span>{COPY.mode}</span>
          <Select label={COPY.mode} value={backdrop} onChange={setBackdrop} options={[
            { value: 'white', label: COPY.white },
            { value: 'custom', label: COPY.color },
            ...(!existingMask ? [{ value: 'none', label: COPY.noFill }] : []),
          ]} />
        </div>
        {backdrop === 'custom' && (
          <div className="flex items-center justify-between gap-2">
            <ColorSwatch label={COPY.customColor} onChange={setColor} value={color} />
          </div>
        )}
        {error && <p role="alert" className="text-secondary">{COPY.unavailable}</p>}
      </div>
    </Dialog>
  );
}
