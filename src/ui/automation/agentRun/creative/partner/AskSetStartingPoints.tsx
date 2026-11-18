import { useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { projectPhotoSelection, projectPhotoSelectionRevision, subscribeProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { hasLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { PROJECT_METHODS_LAUNCH } from '@/ui/projects/projectMethodsRequest';
import { ASK_COPY, ASK_SET_STARTERS, ASK_SET_TILE_STARTER_COUNT, type AskStarter } from './askCopy';
import { ASK_SET_START_COPY as COPY } from './askSetCopy';
import { useEffectiveAskProjectScopeId } from './host/askProjectContext';

const STRIP_LIMIT = 8;
const PREVIEW_LIMIT = 4;
type Preview = 'consistent' | 'white' | 'warmer' | 'brighter' | 'plain';

/** The photos a set covers, in project order: the remembered selection, or every photo with pixels when none is. */
export function askSetStartPhotos(project: LibraryProject | null, selectedIds: readonly string[]): readonly LibraryDocumentRef[] {
  if (!project) return [];
  const usable = project.documents.filter(doc => doc.source.kind !== 'placeholder');
  const selected = new Set(selectedIds);
  const chosen = usable.filter(doc => selected.has(doc.id));
  return chosen.length > 0 ? chosen : usable;
}

function useAskSetPhotos(): readonly LibraryDocumentRef[] {
  const scopeId = useEffectiveAskProjectScopeId();
  const openDocId = useEditorStore(state => state.document?.id ?? null);
  const hubProjectId = useLibraryStore(state => state.hubProjectId);
  const projects = useLibraryStore(state => state.projects);
  const revision = useSyncExternalStore(subscribeProjectPhotoSelection, projectPhotoSelectionRevision, projectPhotoSelectionRevision);
  const linkedProjectId = openDocId ? getProjectDocumentLink(openDocId)?.projectId ?? null : null;
  const projectId = scopeId ?? linkedProjectId ?? hubProjectId;
  return useMemo(() => {
    void revision;
    const project = projectId ? projects.find(item => item.id === projectId) ?? null : null;
    return askSetStartPhotos(project, project ? projectPhotoSelection(project.id) : []);
  }, [projectId, projects, revision]);
}

// Indicative previews drawn from the stored thumbnails; the draft itself is computed per photo after the click.
const PREVIEW_IMAGE_CLASS: Record<Preview, string> = {
  consistent: 'object-cover',
  white: 'object-contain p-[3px]',
  warmer: 'object-cover [filter:sepia(0.3)_saturate(1.25)_hue-rotate(-10deg)]',
  brighter: 'object-cover [filter:brightness(1.22)]',
  plain: 'object-cover',
};

function previewKind(starter: AskStarter): Preview {
  if (starter.id === 'set-white-background') return 'white';
  if (starter.id === 'warmer') return 'warmer';
  if (starter.id === 'brighter') return 'brighter';
  return 'plain';
}

function SetPreviewImage({ value, preview }: { value: LibraryDocumentRef['thumbnail']; preview: Preview }) {
  const [loaded, setLoaded] = useState<LibraryDocumentRef['thumbnail']>(null);
  return <LibraryThumbnailImage value={value} fallback={null} decoding="async"
    wrapperClassName="block h-full min-w-0 flex-1"
    className={`h-full w-full ${PREVIEW_IMAGE_CLASS[preview]}${preview === 'white' && loaded === value ? ' bg-white' : ''}`}
    onLoad={preview === 'white' ? () => setLoaded(value) : undefined} />;
}

function SetTile({ label, preview, photos, onClick, project = false }: Readonly<{
  label: string; preview: Preview; photos: readonly LibraryDocumentRef[]; onClick: () => void; project?: boolean;
}>) {
  const shown = photos.slice(0, PREVIEW_LIMIT);
  return <button type="button" onClick={onClick}
    data-ask-set-tile={preview} data-ask-project-methods={project ? 'true' : undefined}
    data-ask-starter={project ? undefined : 'on-device'}
    className="focus-ring ask-focus-ring flex min-w-0 flex-col items-stretch overflow-hidden rounded border border-border bg-panel p-0 text-left transition-colors duration-150 hover:border-ask hover:bg-ask-muted focus:border-ask focus:bg-ask-muted">
    {shown.length > 0 ? <span aria-hidden="true" data-ask-set-tile-preview="true"
      className="flex h-10 w-full shrink-0 gap-px overflow-hidden bg-inset">
      {shown.map(photo => <SetPreviewImage key={photo.id} value={photo.thumbnail} preview={preview} />)}
    </span> : null}
    <span className="flex min-h-7 items-center justify-center px-1 py-1 text-center text-[11px] leading-3.5 text-primary">{label}</span>
  </button>;
}

/**
 * Ask opened on a set of project photos before any request: the photos it covers, then starting points that each
 * act on the whole set in one click. The project tile opens the project's methods flow, which sends nothing until
 * its own sharing choice; every other tile drafts on this device through the box's own submit.
 */
export function AskSetStartingPoints({ label, sendable, onChoose, onMakeConsistent, renderChip }: Readonly<{
  label: string | null;
  sendable: boolean;
  onChoose: (starter: AskStarter) => void;
  onMakeConsistent?: () => void;
  renderChip: (starter: AskStarter) => ReactNode;
}>) {
  const targets = useAskSetPhotos();
  const photos = targets.filter(photo => hasLibraryThumbnail(photo.thumbnail));
  const makeConsistent = targets.length >= 3 ? onMakeConsistent : undefined;
  const strip = photos.slice(0, STRIP_LIMIT);
  const hidden = photos.length - strip.length;
  const tiles = ASK_SET_STARTERS.slice(0, ASK_SET_TILE_STARTER_COUNT);
  const chips = ASK_SET_STARTERS.slice(ASK_SET_TILE_STARTER_COUNT);
  return <div data-ask-set-start="true" className="grid gap-2 pt-2">
    {strip.length > 0 ? <ul aria-label={COPY.photos} data-ask-set-strip="true" className="flex min-w-0 gap-1 overflow-hidden">
      {strip.map(photo => <li key={photo.id} className="h-11 w-11 shrink-0 overflow-hidden rounded border border-border bg-inset">
        <LibraryThumbnailImage value={photo.thumbnail} fallback={null} alt={photo.title} decoding="async" className="h-full w-full object-cover" />
      </li>)}
      {hidden > 0 ? <li aria-label={COPY.morePhotosLabel(hidden)} className="flex h-11 min-w-11 shrink-0 items-center justify-center rounded border border-border px-1 text-[11px] text-secondary">
        <span aria-hidden="true">{COPY.morePhotos(hidden)}</span>
      </li> : null}
    </ul> : null}
    {label ? <p data-ask-project-set-hint="true" className="text-[12px] leading-4 text-secondary">{label}</p> : null}
    {sendable || makeConsistent ? <div role="group" aria-label={ASK_COPY.starters} data-ask-set-starters="true" className="grid gap-1.5">
      <div className="grid grid-cols-2 gap-1">
        {makeConsistent ? <SetTile label={PROJECT_METHODS_LAUNCH} preview="consistent" photos={photos} onClick={makeConsistent} project /> : null}
        {sendable ? tiles.map(starter => <SetTile key={starter.id} label={starter.label} preview={previewKind(starter)}
          photos={photos} onClick={() => onChoose(starter)} />) : null}
      </div>
      {sendable ? <div className="flex flex-wrap gap-1">{chips.map(renderChip)}</div> : null}
    </div> : null}
    {onMakeConsistent && !makeConsistent ? <p className="text-[11px] leading-4 text-secondary">{COPY.consistentMinimum}</p> : null}
  </div>;
}
