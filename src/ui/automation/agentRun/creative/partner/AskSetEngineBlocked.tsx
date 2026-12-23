import type { Ref } from 'react';
import { formatGeneralImageMoney } from '@/lib/automation/generalImage/money';
import { ASK_CONTROL_CLASS } from './askCopy';
import type { AskSetEngineBlock } from './askSetEngineAllowance';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';

/**
 * The set's spending limit is stopped by a call whose charge is not known. Says that, never that the money ran out.
 * Continue only opens the send confirmation, with what is left as its limit; nothing is sent or opened from here.
 */
export function AskSetEngineBlocked({ block, photos, open, disabled, buttonRef, onContinue }: Readonly<{
  block: AskSetEngineBlock;
  /** Photos Continue would send; null where the set does not offer it (a group's own run, or no engine to send to). */
  photos: number | null;
  open: boolean; disabled: boolean; buttonRef: Ref<HTMLButtonElement>; onContinue: () => void;
}>) {
  const offered = photos !== null && block.canContinue;
  const next = offered ? photos > 0 ? COPY.engineBlockedLeft(formatGeneralImageMoney(block.leftMicros, 'left')) : COPY.engineBlockedRetryHint
    : photos !== null && block.short ? COPY.engineBlockedShort(formatGeneralImageMoney(block.leftMicros, 'left')) : null;
  return <div data-ask-set-engine-blocked={block.kind} className="flex w-full flex-wrap items-center justify-between gap-2">
    <div className="grid min-w-60 flex-1 gap-0.5" role="status">
      <p className="text-primary">{block.kind === 'unconfirmed' ? COPY.engineBlockedUnconfirmed(block.photos, formatGeneralImageMoney(block.unknownMicros))
        : block.kind === 'over' ? COPY.engineBlockedOver : COPY.engineBlockedLate}</p>
      {next ? <p className="text-[11px] text-secondary">{next}</p> : null}
    </div>
    {offered && photos > 0 ? <button ref={buttonRef} type="button" data-ask-set-engine-continue="true" className={ASK_CONTROL_CLASS}
      aria-expanded={open} disabled={disabled} onClick={onContinue}>{COPY.engineContinue(photos)}</button> : null}
  </div>;
}
