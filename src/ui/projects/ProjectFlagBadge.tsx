import { Check, X } from 'lucide-react';

/**
 * The flag as a 16 px circle at every size: a tick for Pick, a cross for Reject. The word stays as sr-only text, so a
 * 132 px tile has room for the corner pill beside it.
 */
export function ProjectFlagBadge({ flag, label }: { flag: 'pick' | 'reject' | null | undefined; label: string }) {
  const Mark = flag === 'pick' ? Check : X;
  return <span className={'pointer-events-none absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full border text-primary shadow-sm '
    + (flag === 'pick' ? 'border-accent bg-accent-surface' : 'border-danger bg-danger-surface')}
  data-project-doc-flag-badge={flag ?? 'none'}>
    <Mark aria-hidden="true" className="h-2.5 w-2.5" strokeWidth={3} />
    <span className="sr-only">{label}</span>
  </span>;
}
