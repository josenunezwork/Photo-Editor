import { Check, X } from 'lucide-react';

/**
 * The flag as a solid 16 px circle, legible on any photo: a tick for Pick, a cross for Reject. The word stays as sr-only text, so a
 * 132 px tile has room for the corner pill beside it.
 */
export function ProjectFlagBadge({ flag, label }: { flag: 'pick' | 'reject' | null | undefined; label: string }) {
  const Mark = flag === 'pick' ? Check : X;
  return <span className={'pointer-events-none absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full border shadow-sm '
    + (flag === 'pick' ? 'border-action-border bg-action text-on-action' : 'border-danger-action bg-danger-action text-white')}
  data-project-doc-flag-badge={flag ?? 'none'}>
    <Mark aria-hidden="true" className="h-2.5 w-2.5" strokeWidth={3} />
    <span className="sr-only">{label}</span>
  </span>;
}

/** Rejects recede, so the picks and what is left to decide stand out. A selected one shows in full. */
export function rejectDimClass(flag: 'pick' | 'reject' | null | undefined, inUse: boolean): string {
  return 'h-full w-full transition-opacity duration-150 ease-pro motion-reduce:transition-none' + (flag === 'reject' && !inUse ? ' opacity-40' : '');
}
