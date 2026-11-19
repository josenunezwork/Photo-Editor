import {
  GENERAL_IMAGE_PAID_CONTROLLER_METHODS,
  GENERAL_IMAGE_PAID_ENTRY_POINTS,
  describePendingPaidAction,
  type GeneralImagePaidEntryPointId,
  type PendingPaidActionDescription,
  type PendingPaidActionState,
} from '@/lib/automation/generalImage/paidActionDisclosure';
import { formatPendingPaidActionDisclosure, generalImagePaidHoldSummary } from './generalImageCopy';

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
