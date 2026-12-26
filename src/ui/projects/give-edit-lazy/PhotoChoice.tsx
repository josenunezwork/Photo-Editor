import type { MouseEvent, ReactNode } from 'react';
import { clsx } from 'clsx';

import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { Checkbox } from '@/ui/primitives';
import { useLibraryThumbnail, useSteadyPicture } from '@/ui/projects/useLibraryThumbnailSource';

/** One photo of a project with its tick, for a run over several. The picture is the project's own, so a photo that is done shows it while the others still wait. */
export function PhotoChoice({ children, description, isTicked, isDim = !isTicked, isRefusalTold = false, onPicture, onToggle, photo, projectId, refusal }: {
  /** Lies over the picture. */
  children?: ReactNode;
  description?: string;
  isTicked: boolean;
  /** Stands back from the others; without word, while it is not ticked. */
  isDim?: boolean;
  /** The heading over the photos says the refusal already, so only the tick box's tooltip repeats it. */
  isRefusalTold?: boolean;
  /** A press on the picture; without it, it ticks, as a larger target for the tick box under it. */
  onPicture?: (event: MouseEvent<HTMLElement>) => void;
  onToggle: () => void;
  photo: LibraryDocumentRef;
  projectId: string;
  /** Why it cannot be ticked, or null. */
  refusal: string | null;
}) {
  const picture = useLibraryStore(({ projects }) => projects.find(({ id }) => id === projectId)?.documents.find(({ id }) => id === photo.id)?.thumbnail ?? photo.thumbnail);
  const stored = useLibraryThumbnail(picture);
  const source = useSteadyPicture(photo.id, stored.source, stored.pending);
  const press = onPicture ?? (refusal ? undefined : onToggle);
  return (
    <li className="min-w-0" data-give-edit-photo={photo.id}>
      {/* A keyboard or a screen reader uses the tick box. */}
      <div aria-hidden="true" className={clsx('relative aspect-[3/2] overflow-hidden rounded bg-inset', isDim && 'opacity-dim', press && 'cursor-pointer')} onClick={press}>
        {source ? <img alt="" className="absolute inset-0 h-full w-full object-contain" draggable={false} src={source} /> : null}
        {children}
      </div>
      <Checkbox checked={isTicked} className="min-w-0" description={isRefusalTold ? undefined : refusal ?? description} disabled={refusal !== null}
        disabledReason={refusal ?? undefined} label={<span className="block truncate" title={photo.title}>{photo.title}</span>} onChange={onToggle} />
    </li>
  );
}
