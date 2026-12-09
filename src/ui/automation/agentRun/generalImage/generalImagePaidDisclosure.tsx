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

/**
 * Computes and formats the disclosure copy for a paid entry point strictly from `describePendingPaidAction`, worded by
 * the one paid-cost formatter ("About $0.13 · never more than $1.50"); the typical cost is display only.
 */
export function pendingPaidActionSummary(state: PendingPaidActionState, typicalImageMicros: number | null = null): string | null {
  return formatPendingPaidActionDisclosure(describePendingPaidAction(state), typicalImageMicros);
}

/**
 * Formats the single money line next to the Send card's Send button: the shared paid-cost line, followed by the
 * remaining allowance ("· $2.00 left") when known. The typical cost already sits in the shared line.
 */
export function formatSendCardPaidHoldDisclosure(
  baseSummary: string | null | undefined,
  remainingAllowanceMicros: number | null | undefined,
): string | null {
  if (!baseSummary) return null;
  const remaining = remainingAllowanceMicros !== null && remainingAllowanceMicros !== undefined
    && Number.isSafeInteger(remainingAllowanceMicros) && remainingAllowanceMicros >= 0
    ? ` · ${generalImageMoney(remainingAllowanceMicros, 'left')} left`
    : '';
  return `${baseSummary}${remaining}`;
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
