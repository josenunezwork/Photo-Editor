/** What the windows beside the photo have in common: a value with its slider, the row of buttons, and what is said when something is in the way. */
import { useEffect, type ReactNode, type Ref, type RefObject } from 'react';
import { Eye } from 'lucide-react';

import { useEditorStore } from '@/state/editorStore';
import { useBeforePress } from '@/ui/hooks/useBeforePress';
import { DraftNumberInput, Slider, Tooltip } from '@/ui/primitives';
import { BEFORE_COPY } from '@/ui/primitives/beforeCompare';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { BUTTON_SECONDARY, BUTTON_TOGGLE } from '@/ui/primitives/buttonStyles';
import { heldClampNotice, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBMIT_REASON_CLASS } from '@/ui/primitives/dialogLayout';

/** A share from 0 to 100, with one line about it. */
export function PhotoSheetSlider({ children, isBusy = false, isOff, label, note, start, thumbRef, value, waiting, onChange, onNotice }: Readonly<{
  label: string; value: number; start: number; isOff: boolean; /** Why it is off. */ waiting: string; note: string; /** The note tells of work that goes on. */ isBusy?: boolean; children?: ReactNode; thumbRef?: Ref<HTMLSpanElement>;
  onChange: (value: number) => void; onNotice: (notice: HeldClampNotice | null) => void;
}>) {
  const shown = Math.round(value), change = (next: number) => { onNotice(null); onChange(Math.round(next)); };
  return <div className="flex flex-col gap-1.5">
    <div className="flex items-center justify-between gap-2">
      <span className="text-[12px] leading-4 text-primary">{label}</span>
      <DraftNumberInput aria-label={`${label} value`} disabled={isOff} flush label="" math max={100} min={0} onClamp={(typed, kept) => onNotice(heldClampNotice(label, typed, kept, '%'))}
        onCommit={change} step={1} unit="%" value={shown} variant="inline" />
    </div>
    <Slider defaultValue={start} disabled={isOff} disabledTooltip={waiting} label={label} max={100} min={0} onChange={change} thumbRef={thumbRef} value={shown} valueText={`${shown.toString()}%`} />
    {note ? <div className="flex h-4 items-center justify-between gap-2 text-[12px] leading-4 text-secondary"><p aria-live="polite" className="flex items-center gap-1.5" role="status">{isBusy ? <BusyMark size={12} /> : null}{note}</p>{children}</div> : null}
  </div>;
}

export function PhotoSheetFooter({ canKeep, copy, showsBefore, onBefore, onCancel, onKeep }: Readonly<{
  canKeep: boolean; copy: Readonly<{ cancel: string; keep: string }>; showsBefore: boolean; onBefore: (shows: boolean) => void; onCancel: () => void; onKeep: () => void;
}>) {
  const beforePress = useBeforePress({ showing: showsBefore, onChange: onBefore });
  return <>
    <Tooltip content={showsBefore ? BEFORE_COPY.backTip : BEFORE_COPY.tip} side="top">
      <button aria-disabled={!canKeep || undefined} aria-pressed={showsBefore} className={`${BUTTON_TOGGLE} mr-auto select-none`} type="button" {...(canKeep ? beforePress : {})}>
        <Eye aria-hidden="true" className="h-3.5 w-3.5" />{BEFORE_COPY.before}
      </button>
    </Tooltip>
    <button className={DIALOG_CANCEL_BUTTON_CLASS} data-photo-sheet-cancel="" onClick={onCancel} type="button">{copy.cancel}</button>
    <button className={`${DIALOG_SUBMIT_BUTTON_CLASS} ${DIALOG_SUBMIT_REASON_CLASS}`} type="button" {...busyRefusal(!canKeep, onKeep)}>{copy.keep}</button>
  </>;
}

/** Once the photo has been read, focus does not stay on a slider that is off: it goes to the first one that works, else to Cancel. */
export function useFocusOnWhatWorks(isRead: boolean, thumb: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const sheet = isRead ? thumb.current?.closest('[role="dialog"]') : null, held = globalThis.document.activeElement;
    if (!sheet || !(held === globalThis.document.body || (sheet.contains(held) && held?.matches('[role="slider"][aria-disabled="true"]')))) return;
    sheet.querySelector<HTMLElement>('[role="slider"]:not([aria-disabled="true"]), [data-photo-sheet-cancel]')?.focus({ preventScroll: true });
  }, [isRead, thumb]);
}

/** Before/After compare hides what the window shows: that one has its way out right here. */
export function PhotoSheetTrouble({ copy, trouble, onCompareOff }: Readonly<{ copy: Readonly<{ occupied: string; turnOffCompare: string }>; trouble: string | null; onCompareOff: () => void }>) {
  return trouble === null ? null : <div className="flex flex-wrap items-center justify-between gap-2 rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-4 text-primary">
    <p role="alert">{trouble}</p>
    {trouble === copy.occupied ? <button className={BUTTON_SECONDARY} type="button"
      onClick={() => { useEditorStore.getState().setCompareEffectsEnabled(false); onCompareOff(); }}>{copy.turnOffCompare}</button> : null}
  </div>;
}
