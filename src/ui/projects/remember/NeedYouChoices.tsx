import { BusyMark } from '@/ui/primitives/BusyMark';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { BUSY_FULL, RESERVE_LABEL, SECONDARY_LIFTED } from '@/ui/projects/projectButtonStyles';
import { refusedProjectControlName } from '@/ui/projects/refusedProjectControlCopy';
import type { PageChoice } from './catalogueResolveGroup';
import { NEED_YOU_CHOICES_COPY as COPY } from './needYouChoicesCopy';

export interface NeedYouChoicesProps {
  /** Photos Keep Own Size can act on; 0 hides the button. */
  readonly keepOwnSize: number;
  /** Photos Smaller Result can act on; 0 hides the button. */
  readonly smallerResult: number;
  readonly busy: PageChoice | null;
  /** Another action of the row is working. */
  readonly disabled: boolean;
  readonly onChoose: (choice: PageChoice) => void;
}

/**
 * The "Too small" group's two draft choices, placed before Fix with Ask in the group's actions. Props only. A busy
 * or refused button stays focusable with `aria-disabled` (`busyRefusal`), so a press never drops focus.
 */
export function NeedYouChoices({ keepOwnSize, smallerResult, busy, disabled, onChoose }: NeedYouChoicesProps) {
  const refused = disabled || busy !== null;
  const button = (choice: PageChoice, action: string, count: number, label: string) => {
    if (count <= 0) return null;
    const working = busy === choice;
    const reason = refused && !working ? COPY.busyRefusal : null;
    return <button key={action} type="button" className={`${SECONDARY_LIFTED} ${BUSY_FULL}`} data-need-you-action={action}
      aria-busy={working ? 'true' : undefined}
      aria-label={reason === null ? undefined : refusedProjectControlName(label, reason)}
      {...busyRefusal(refused, () => onChoose(choice), reason ?? undefined)}>
      {/* The span is always as wide as the idle label, and the ring sits inside it, so working never moves the button's neighbour. */}
      <span className={`${RESERVE_LABEL} tabular-nums`} data-reserve={label}>
        {working ? <span className="inline-flex items-center justify-center gap-1.5"><BusyMark size={12} />{COPY.working}</span> : label}
      </span>
    </button>;
  };
  return <>
    {button('keep-size', 'keep-own-size', keepOwnSize, COPY.keepOwnSize(keepOwnSize))}
    {button('smaller-result', 'smaller-result', smallerResult, COPY.smallerResult(smallerResult))}
  </>;
}
