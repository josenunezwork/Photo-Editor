import {
  GENERAL_IMAGE_PAID_CONTROLLER_METHODS,
  GENERAL_IMAGE_PAID_ENTRY_POINTS,
  describePendingPaidAction,
  type GeneralImagePaidEntryPointId,
  type PendingPaidActionDescription,
  type PendingPaidActionState,
} from '@/lib/automation/generalImage/paidActionDisclosure';
import { formatPendingPaidActionDisclosure, generalImagePaidHoldSummary } from './generalImageCopy';
import { generalImageMoney } from './generalImageMoney';

export {
  GENERAL_IMAGE_PAID_CONTROLLER_METHODS,
  GENERAL_IMAGE_PAID_ENTRY_POINTS,
  describePendingPaidAction,
  formatPendingPaidActionDisclosure,
  generalImagePaidHoldSummary,
};
export type { GeneralImagePaidEntryPointId, PendingPaidActionDescription, PendingPaidActionState };

/** Computes and formats the disclosure copy for a paid entry point strictly from `describePendingPaidAction`. */
export function pendingPaidActionSummary(state: PendingPaidActionState): string | null {
  return formatPendingPaidActionDisclosure(describePendingPaidAction(state));
}

/**
 * Formats the single money line next to the Send card's Send button from the shared `describePendingPaidAction`
 * images-and-hold summary, appending the remaining allowance ("of $2.00") and settled typical cost when known.
 */
export function formatSendCardPaidHoldDisclosure(
  baseSummary: string | null | undefined,
  remainingAllowanceMicros: number | null | undefined,
  typicalImageMicros: number | null | undefined = null,
): string | null {
  if (!baseSummary) return null;
  const remaining = remainingAllowanceMicros !== null && remainingAllowanceMicros !== undefined
    && Number.isSafeInteger(remainingAllowanceMicros) && remainingAllowanceMicros >= 0
    ? ` of ${generalImageMoney(remainingAllowanceMicros, 'left')}`
    : '';
  const typical = typicalImageMicros !== null && typicalImageMicros !== undefined
    && Number.isSafeInteger(typicalImageMicros) && typicalImageMicros > 0
    ? ` · usually about ${generalImageMoney(typicalImageMicros)}`
    : '';
  // "Held" read as already charged: say it is a reservation and that only the reported use is paid.
  const reserved = baseSummary.replace(/ held( in total)?$/u, ' reserved$1, you pay only what is used');
  return `${reserved}${remaining.replace(/ of (.+)$/u, ' · $1 left')}${typical}`;
}

/** Shared adjacent hold disclosure rendered beside every control that can start paid image work. */
export function GeneralImagePaidHoldDisclosure({
  entry,
  summary,
  inline = false,
  className,
}: Readonly<{
  entry: GeneralImagePaidEntryPointId;
  summary: string | null | undefined;
  inline?: boolean;
  className?: string;
}>) {
  if (!summary) return null;
  const resolvedClass = className ?? (inline
    ? 'whitespace-nowrap text-[11px] leading-4 text-secondary'
    : 'text-[11px] leading-4 text-secondary');
  return inline
    ? <span data-general-image-paid-hold={entry} className={resolvedClass}>{summary}</span>
    : <p data-general-image-paid-hold={entry} className={resolvedClass}>{summary}</p>;
}
