import { BUTTON_CHIP, BUTTON_PRIMARY, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';

import { PROGRAM_BOX_COPY as COPY } from './programBoxCopy';

/** Asked before the window goes away with files that lie nowhere else. */
export function LeaveQuestion({ count, isSaving, onBack, onSave, onThrowAway }: Readonly<{ count: number; isSaving: boolean; onBack: () => void; onSave: () => void; onThrowAway: () => void }>) {
  return (
    <div aria-label={COPY.notSavedYet(count)} className="flex flex-col gap-2 rounded-floating bg-panel-raised p-3" role="alertdialog">
      <p className="text-[12px] leading-4 text-primary">{COPY.notSavedYet(count)}</p>
      <div className="flex flex-wrap gap-2">
        <button aria-disabled={isSaving || undefined} autoFocus className={BUTTON_PRIMARY} onClick={onSave} type="button">{COPY.saveAndClose}</button>
        <button className={BUTTON_SECONDARY} onClick={onThrowAway} type="button">{COPY.throwAway}</button>
        <button className={BUTTON_SECONDARY} onClick={onBack} type="button">{COPY.goBack}</button>
      </div>
    </div>
  );
}

/** Files of an earlier program: a new one, other files or another photo took their place in the window. */
export function EarlierFiles({ count, onSave }: Readonly<{ count: number; onSave: () => void }>) {
  return <p className="flex flex-wrap items-center gap-2 text-[12px] leading-4 text-secondary">{COPY.earlier(count)}<button className={BUTTON_CHIP} onClick={onSave} type="button">{COPY.saveThem(count)}</button></p>;
}
