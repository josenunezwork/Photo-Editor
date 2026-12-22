import type { AskProjectPinnedRowModel } from './askProjectPinnedRowModel';

/** Raised fill so it reads as the way back, not as a turn; one line at full width, wrapping, never clipped. */
const PINNED_ROW_CLASS = 'focus-ring mb-2 flex min-h-7 w-full items-start justify-start gap-1.5 rounded bg-panel-raised px-2 py-1 text-left text-[12px] leading-5 text-primary transition-colors duration-150 mo-press ease-pro hover:bg-hover [@media(pointer:coarse)]:min-h-11';

/**
 * The project, pinned above a project photo's own turns: name, look words and what is left. The click goes back to the
 * project grid; the host keeps Ask open on the project thread. Renders nothing for a photo with no project.
 */
export function AskProjectPinnedRow({ row, onReturnToProject }: Readonly<{
  row: AskProjectPinnedRowModel | null;
  onReturnToProject: (projectId: string) => void;
}>) {
  if (!row) return null;
  return <button type="button" className={PINNED_ROW_CLASS}
    data-ask-project-pinned={row.projectId} title={row.action} onClick={() => onReturnToProject(row.projectId)}>
    <span aria-hidden="true" className="shrink-0 text-secondary">‹</span>
    <span className="min-w-0 whitespace-normal break-words">
      <span className="font-medium">{row.parts[0]}</span>
      {row.parts.length > 1 ? <span className="text-secondary">{` · ${row.parts.slice(1).join(' · ')}`}</span> : null}
    </span>
  </button>;
}
