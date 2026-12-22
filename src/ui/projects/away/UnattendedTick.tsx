import { useCallback, useEffect, useState } from 'react';
import type { Sha256Hex } from '@/lib/automation/core/digest';
import type { ProjectKeyV1 } from '@/lib/automation/project/record/recordPrimitives';
import { Checkbox } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { ProjectLineGlyph } from '@/ui/projects/projectHoldGlyphs';
import { readUnattended, setUnattended } from './unattended';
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

// The saving ring hangs off a zero-size anchor after the label's last word: it takes no room, so the label, the box
// and the lines under them stay where they are when it comes and goes.
const SAVING_MARK = <span className="relative inline-block h-0 w-0 align-middle" data-unattended-saving="">
  <span className="absolute left-1.5 top-0 -translate-y-1/2"><BusyMark size={12} /></span>
</span>;

export function UnattendedTick({ folderName, on, busy, failed = false, onChange, variant }: UnattendedTickProps) {
  const label = variant === 'schedule' ? COPY.scheduleTick : COPY.folderTick(folderName);
  return (
    <div className="flex min-w-0 flex-col" data-unattended-tick={variant}>
      <Checkbox
        aria-busy={busy || on === null ? 'true' : undefined}
        checked={on === true}
        description={COPY.promise}
        label={busy ? <>{label}{SAVING_MARK}</> : label}
        onChange={(event) => { if (!busy && on !== null) onChange(event.currentTarget.checked); }}
        // The label often wraps: the box stays on its first line, and the promise below never touches its last.
        rowClassName="min-h-8 !items-start py-2 [@media(pointer:coarse)]:min-h-11"
      />
      {failed ? <p role="alert" className="flex items-center gap-1.5 pl-6 text-[11px] leading-4 text-primary">
        <ProjectLineGlyph kind="alert" className="text-danger" />{COPY.saveFailed}
      </p> : null}
    </div>
  );
}

/**
 * The person's tick for one identity (a watched folder's grant id, or the project's schedule), read from the record
 * while `key` is set. `change` belongs on the box's own click only; a refused write leaves the box as it was.
 * `onTicked` runs after a tick is saved on, for example to start photos already waiting.
 */
export function useUnattendedTick(project: ProjectKeyV1, key: string | null, identityOf: (key: string) => Promise<Sha256Hex>,
  onTicked?: () => void): Pick<UnattendedTickProps, 'on' | 'busy' | 'failed' | 'onChange'> {
  const { projectId, projectCreatedAt } = project;
  const [state, setState] = useState<{ readonly key: string | null; readonly on: boolean | null; readonly busy: boolean; readonly failed: boolean }>(
    { key: null, on: null, busy: false, failed: false });
  useEffect(() => {
    setState({ key, on: null, busy: false, failed: false });
    if (!key) return;
    let cancelled = false;
    void identityOf(key)
      .then(identity => readUnattended({ projectId, projectCreatedAt }, identity))
      .then((on) => { if (!cancelled) setState(current => (current.key === key ? { ...current, on } : current)); });
    return () => { cancelled = true; };
  }, [projectId, projectCreatedAt, key, identityOf]);
  const onChange = useCallback((on: boolean) => {
    if (!key) return;
    setState(current => ({ ...current, busy: true, failed: false }));
    void identityOf(key)
      .then(identity => setUnattended({ projectId, projectCreatedAt }, identity, on))
      .then((saved) => {
        setState(current => (current.key === key ? { ...current, busy: false, failed: !saved, on: saved ? on : current.on } : current));
        if (saved && on) onTicked?.();
      });
  }, [projectId, projectCreatedAt, key, identityOf, onTicked]);
  return { on: state.key === key ? state.on : null, busy: state.busy, failed: state.failed, onChange };
}
