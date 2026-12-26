import { ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { energyView } from '@/ui/primitives/energy';
import { EnergyMark } from '@/ui/primitives/energyMark';

const SPIN_WORKING = energyView('working');
/** The Send button while the card waits: flat and plainly disabled, not a dimmed orange. */
const FLAT_WAITING_CLASS = 'inline-flex min-h-7 w-full cursor-progress items-center justify-center gap-2 rounded border border-transparent bg-[var(--button-disabled-fill)] px-3 py-1 text-[12px] font-medium leading-4 text-secondary [@media(pointer:coarse)]:min-h-11';

/** A send card's one main button. `waitFor` says in its place what the card is waiting for, and then nothing can be pressed. */
export function SendCardButton({ label, waitFor, disabled, onPress }: Readonly<{
  label: string; waitFor: string | null; disabled: boolean; onPress: () => void;
}>) {
  return <>
    <button type="button" data-general-image-send-primary={waitFor === null ? 'ready' : 'waiting'} className={waitFor === null ? `${ASK_PRIMARY_CLASS} w-full` : FLAT_WAITING_CLASS} disabled={disabled || waitFor !== null} onClick={onPress}>
      {waitFor === null ? label : <>
        <span aria-hidden="true" className="inline-flex shrink-0"><EnergyMark view={SPIN_WORKING} ask={true} /></span>
        <span>{waitFor}</span>
      </>}
    </button>
    {/* The live region sits outside the disabled button so screen readers announce the wait once, reliably. */}
    <span role="status" data-general-image-send-wait-status="true" className="sr-only">{waitFor ?? ''}</span>
  </>;
}
