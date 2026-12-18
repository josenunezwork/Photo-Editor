import { Checkbox } from '@/ui/primitives';
import { UNATTENDED_COPY as COPY } from './unattendedCopy';

// The tick that lets a run start by itself: a real checkbox, its label, and the promise as its description. It shows
// only what it is given; the caller writes the record from `onChange`, which only a person's click fires.

export interface UnattendedTickProps {
  /** The watched folder's display name; unused by the schedule variant. */
  readonly folderName: string;
  /** Null while the record is read: shown unticked. */
  readonly on: boolean | null;
  /** While a change is being written; a click then does nothing. */
  readonly busy: boolean;
  /** True after a write was refused: the box stays as it was and says so. */
  readonly failed?: boolean;
  readonly onChange: (on: boolean) => void;
  readonly variant: 'band' | 'popover' | 'schedule';
}

export function UnattendedTick({ folderName, on, busy, failed = false, onChange, variant }: UnattendedTickProps) {
  return (
    <div className="flex min-w-0 flex-col" data-unattended-tick={variant}>
      <Checkbox
        aria-busy={busy || on === null ? 'true' : undefined}
        checked={on === true}
        description={COPY.promise}
        label={variant === 'schedule' ? COPY.scheduleTick : COPY.folderTick(folderName)}
        onChange={(event) => { if (!busy && on !== null) onChange(event.currentTarget.checked); }}
      />
      {failed ? <p className="pl-6 text-[11px] leading-4 text-danger" role="alert">{COPY.saveFailed}</p> : null}
    </div>
  );
}
