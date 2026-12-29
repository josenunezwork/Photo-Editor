import type { NamedPhotos } from '@/lib/automation/agent/creativePartner/photoSet/namedPhotos';
import { useLibraryStore } from '@/state/libraryStore';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from './askCopy';
import { WHICH_PHOTOS_COPY as COPY } from './whichPhotosCopy';

const SHOWN = 8;

/** Above Ask's box while a wish names some of the photos: those it would change, and one press that says so. Nothing is drafted before it. */
export function AskWhichPhotos({ named, projectId, onAnswer }: { readonly named: NamedPhotos; readonly projectId: string; readonly onAnswer: (answer: 'named' | 'all' | 'stop') => void }) {
  const documents = useLibraryStore(state => state.projects.find(({ id }) => id === projectId)?.documents);
  const photos = named.ids.flatMap(id => documents?.find(photo => photo.id === id) ?? []);
  return <div role="group" aria-label={COPY.question(named)} data-ask-which-photos="true" className="grid gap-2 px-3 py-2 text-[12px] leading-4">
    {photos.length > 0 ? <div className="flex flex-wrap items-center gap-1.5">
      {photos.slice(0, SHOWN).map(photo => <span key={photo.id} title={photo.title} className="block h-10 w-10 overflow-hidden rounded-sm bg-inset">
        <LibraryThumbnailImage value={photo.thumbnail} fallback={null} alt={photo.title} decoding="async" className="h-full w-full object-cover" /></span>)}
      {photos.length > SHOWN ? <span className="tabular-nums text-secondary">{COPY.more(photos.length - SHOWN)}</span> : null}
    </div> : null}
    <div className="flex flex-wrap items-center gap-2">
      {photos.length > 0 ? <button type="button" data-ask-which="named" className={ASK_PRIMARY_CLASS} onClick={() => onAnswer('named')}>{COPY.only(photos.length)}</button> : null}
      <button type="button" data-ask-which="all" className={ASK_CONTROL_CLASS} onClick={() => onAnswer('all')}>{COPY.all(named.total)}</button>
      <button type="button" data-ask-which="stop" className={ASK_CONTROL_CLASS} onClick={() => onAnswer('stop')}>{COPY.stop}</button>
    </div>
  </div>;
}
