import type { ReactNode } from 'react';
import { ASK_MENU_ROW_CLASS } from './askCopy';
import type { AskProjectPinnedRowModel } from './askProjectPinnedRowModel';
import { ASK_PROJECT_COPY } from './host/askProjectCopy';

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

/**
 * A kept photo fix in the project thread. `photoName` and `thumbnail` are looked up by the caller when it draws the
 * line (the stored line holds only the photo id and the words); a photo no longer in the project passes null and the
 * line stays as words, with no button to open it.
 */
export function AskProjectKeptFixRow({ photoId, photoName, request, thumbnail, onOpenPhoto }: Readonly<{
  photoId: string;
  photoName: string | null;
  request: string;
  thumbnail?: ReactNode;
  onOpenPhoto: (photoId: string) => void;
}>) {
  if (photoName === null) {
    return <p className="px-2 text-[12px] leading-5 text-secondary" data-ask-project-kept-fix={photoId}>
      {ASK_PROJECT_COPY.keptFix(ASK_PROJECT_COPY.photoUnavailable, request)}
    </p>;
  }
  return <button type="button" className={`${ASK_MENU_ROW_CLASS} gap-2`} data-ask-project-kept-fix={photoId}
    title={ASK_PROJECT_COPY.openKeptPhoto(photoName)} onClick={() => onOpenPhoto(photoId)}>
    {thumbnail ? <span aria-hidden="true" className="grid h-6 w-6 shrink-0 place-items-center overflow-hidden rounded">{thumbnail}</span> : null}
    <span className="min-w-0 whitespace-normal break-words">{ASK_PROJECT_COPY.keptFix(photoName, request)}</span>
  </button>;
}
