import { useState } from 'react';
import { ImageOff } from 'lucide-react';
import type { LibraryUnreadablePhoto } from '@/lib/library/types';
import { SECONDARY } from '@/ui/projects/projectButtonStyles';
import { UNREADABLE_PHOTOS_COPY as COPY } from './unreadablePhotosCopy';

const FIRST_TILES = 12;

/** Above the photos of a project some of whose photos this build cannot read: how many, what to do, and a tile for each. */
export function UnreadablePhotosNotice({ photos, readable }: {
  readonly photos: readonly LibraryUnreadablePhoto[];
  /** Photos of the project that can be read. */
  readonly readable: number;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? photos : photos.slice(0, FIRST_TILES);
  return <section aria-label={COPY.tiles} className="mt-3 rounded-panel bg-panel-raised p-3" data-unreadable-photos={photos.length}>
    <div role="status">
      <p className="text-[13px] font-medium text-primary">{COPY.notice(photos.length)}</p>
      <p className="mt-0.5 max-w-[80ch] text-[12px] text-secondary">{COPY.meaning(photos.length)} {readable > 0 ? COPY.advice : COPY.adviceNone}</p>
    </div>
    <ul className="mt-3 flex flex-wrap gap-3">
      {shown.map(photo => <li className="w-[120px]" data-unreadable-photo={photo.index} key={photo.index}>
        <div className="grid aspect-[4/3] place-items-center rounded bg-inset px-2 text-center text-muted">
          <ImageOff aria-hidden="true" className="h-5 w-5" />
          <p className="text-[11px] leading-4 text-secondary">{COPY.tile}</p>
        </div>
        <p className="mt-1 truncate text-[12px] text-primary" title={photo.title}>{photo.title ?? COPY.untitled}</p>
      </li>)}
    </ul>
    {shown.length < photos.length ? <button className={`${SECONDARY} mt-3`} onClick={() => setAll(true)} type="button">{COPY.showAll(photos.length)}</button> : null}
  </section>;
}
