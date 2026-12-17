import { useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { projectPhotoSelection, projectPhotoSelectionRevision, subscribeProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { projectAskFixNoteFor, projectAskFixNoteRevision, subscribeProjectAskFixNote } from '@/lib/library/projectAskFixNote';
import type { ProjectMethodNeedCheckGroupKind } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import { hasLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { PROJECT_METHODS_LAUNCH } from '@/ui/projects/projectMethodsRequest';
import { ASK_CLEAN_UP_TEXT_STARTER, ASK_COPY, ASK_SET_STARTERS, ASK_SET_TILE_STARTER_COUNT, ASK_SHOP_SET_STARTERS, type AskStarter } from './askCopy';
import { ASK_SET_START_COPY as COPY } from './askSetCopy';
import { useEffectiveAskProjectScopeId } from './host/askProjectContext';
import { ASK_HELD_PHOTO_SUGGESTED, askHeldPhotoAnswer, askHeldPhotoReason, type AskHeldPhotoAnswer } from './askStartingPointsCopy';
import { AskProjectArrival, useAskProjectArrival } from './AskProjectArrival';

const STRIP_LIMIT = 8;
const PREVIEW_LIMIT = 4;
const BORDER_SAMPLE_EDGE = 48;
const BORDER_COLOR_TOLERANCE = 28;
type Preview = 'consistent' | 'white' | 'warmer' | 'brighter' | 'plain';

function thumbAssessmentKey(photo: Pick<LibraryDocumentRef, 'id' | 'thumbnail'>): string {
  return `${photo.id}\n${photo.thumbnail ?? ''}`;
}

/** Matches `samplePlainBackdrop`'s 85%-uniform-perimeter rule so studio product cutouts are recognized without running full segmentation. */
export function isPlainBackgroundBorderRgba(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): boolean {
  if (width < 4 || height < 4 || rgba.length !== width * height * 4) return false;
  const border: number[] = [];
  for (let x = 0; x < width; x += 1) border.push(x, (height - 1) * width + x);
  for (let y = 1; y < height - 1; y += 1) border.push(y * width, y * width + width - 1);
  let transparent = 0;
  const opaque: number[] = [];
  for (const idx of border) {
    if (rgba[idx * 4 + 3]! < 250) transparent += 1;
    else opaque.push(idx);
  }
  if (transparent >= border.length * 0.5) return true;
  if (opaque.length === 0) return false;
  const median = [0, 1, 2].map(channel => {
    const values = opaque.map(idx => rgba[idx * 4 + channel]!).sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)]!;
  });
  let plain = 0;
  for (const idx of opaque) {
    const o = idx * 4;
    if (
      Math.abs(rgba[o]! - median[0]!) <= BORDER_COLOR_TOLERANCE
      && Math.abs(rgba[o + 1]! - median[1]!) <= BORDER_COLOR_TOLERANCE
      && Math.abs(rgba[o + 2]! - median[2]!) <= BORDER_COLOR_TOLERANCE
    ) {
      plain += 1;
    }
  }
  return plain >= opaque.length * 0.85;
}

export function isMostlyPlainBackgroundSet(
  targets: readonly LibraryDocumentRef[],
  assessedThumbs: ReadonlyMap<string, boolean>,
): boolean {
  let plain = 0;
  let total = 0;
  for (const photo of targets) {
    const method = photo.photoMeasurements?.evidence.subject?.method;
    if (method === 'plain-background') {
      plain += 1;
      total += 1;
    } else if (method === 'local-segmentation') {
      total += 1;
    } else {
      const key = thumbAssessmentKey(photo);
      if (assessedThumbs.has(key)) {
        total += 1;
        if (assessedThumbs.get(key)) plain += 1;
      }
    }
  }
  return total > 0 && plain * 2 > total;
}

function sampleImagePlainBackground(img: HTMLImageElement): boolean | null {
  if (!img.complete || img.naturalWidth < 2 || img.naturalHeight < 2) return null;
  const scale = Math.min(1, BORDER_SAMPLE_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(4, Math.round(img.naturalWidth * scale));
  const height = Math.max(4, Math.round(img.naturalHeight * scale));
  try {
    const ctx = typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
      : Object.assign(document.createElement('canvas'), { width, height }).getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, width, height);
    const data = ctx.getImageData(0, 0, width, height).data;
    return isPlainBackgroundBorderRgba(data, width, height);
  } catch {
    return null;
  }
}

/** The photos a set covers, in project order: the remembered selection, or every photo with pixels when none is. */
export function askSetStartPhotos(project: LibraryProject | null, selectedIds: readonly string[]): readonly LibraryDocumentRef[] {
  if (!project) return [];
  const usable = project.documents.filter(doc => doc.source.kind !== 'placeholder');
  const selected = new Set(selectedIds);
  const chosen = usable.filter(doc => selected.has(doc.id));
  return chosen.length > 0 ? chosen : usable;
}

function useAskSetPhotos(): { projectId: string | null; targets: readonly LibraryDocumentRef[] } {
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
    return { projectId: project?.id ?? null, targets: askSetStartPhotos(project, project ? projectPhotoSelection(project.id) : []) };
  }, [projectId, projects, revision]);
}

/** Why the one targeted photo was handed to Ask from a held result, if it was; null for a set or a plain open. */
function useHeldPhotoAnswer(projectId: string | null, targets: readonly LibraryDocumentRef[]): AskHeldPhotoAnswer | null {
  const revision = useSyncExternalStore(subscribeProjectAskFixNote, projectAskFixNoteRevision, projectAskFixNoteRevision);
  return useMemo(() => {
    void revision;
    if (!projectId || targets.length !== 1) return null;
    const note = projectAskFixNoteFor(projectId, targets[0]!);
    return note ? askHeldPhotoAnswer(note.kind as ProjectMethodNeedCheckGroupKind) : null;
  }, [projectId, targets, revision]);
}

/** The answering starter first, when the starters on offer have it; otherwise the list as it is. */
export function suggestedStarterFirst(starters: readonly AskStarter[], starterId: string | undefined): { starters: readonly AskStarter[]; suggested: string | null } {
  const index = starterId ? starters.findIndex(starter => starter.id === starterId) : -1;
  if (index < 0) return { starters, suggested: null };
  return { starters: [starters[index]!, ...starters.slice(0, index), ...starters.slice(index + 1)], suggested: starterId! };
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

function SetTile({ label, preview, photos, onClick, project = false, suggested = false }: Readonly<{
  label: string; preview: Preview; photos: readonly LibraryDocumentRef[]; onClick: () => void; project?: boolean; suggested?: boolean;
}>) {
  const shown = photos.slice(0, PREVIEW_LIMIT);
  return <button type="button" onClick={onClick}
    data-ask-set-tile={preview} data-ask-project-methods={project ? 'true' : undefined}
    data-ask-starter={project ? undefined : 'on-device'} data-ask-set-suggested={suggested ? 'true' : undefined}
    className={`focus-ring ask-focus-ring flex min-w-0 flex-col items-stretch overflow-hidden rounded border ${suggested ? 'border-ask' : 'border-border'} bg-panel p-0 text-left transition-colors duration-150 hover:border-ask hover:bg-ask-muted focus:border-ask focus:bg-ask-muted`}>
    {shown.length > 0 ? <span aria-hidden="true" data-ask-set-tile-preview="true"
      className="flex h-10 w-full shrink-0 gap-px overflow-hidden bg-inset">
      {shown.map(photo => <SetPreviewImage key={photo.id} value={photo.thumbnail} preview={preview} />)}
    </span> : null}
    <span className="flex min-h-7 items-center justify-center px-1 py-1 text-center text-[11px] leading-3.5 text-primary">
      {suggested ? <span className="sr-only">{`${ASK_HELD_PHOTO_SUGGESTED}: `}</span> : null}{label}
    </span>
  </button>;
}

/**
 * Ask opened on a set of project photos before any request: the photos it covers, then starting points that each
 * act on the whole set in one click. The project tile opens the project's methods flow, which sends nothing until
 * its own sharing choice; every other tile drafts on this device through the box's own submit.
 */
export function AskSetStartingPoints({ label, sendable, onChoose, onMakeConsistent, renderChip, imageRouteAvailable = false, onLeave }: Readonly<{
  label: string | null;
  sendable: boolean;
  onChoose: (starter: AskStarter) => void;
  onMakeConsistent?: () => void;
  renderChip: (starter: AskStarter) => ReactNode;
  /** The image route is open; only then is the paid Clean up text starter offered for a held text or marks photo. */
  imageRouteAvailable?: boolean;
  /** Closes Ask after Back to Review has moved the hub to the photo's run. */
  onLeave?: () => void;
}>) {
  const { projectId, targets } = useAskSetPhotos();
  const held = useHeldPhotoAnswer(projectId, targets);
  const arrival = useAskProjectArrival(projectId, targets);
  const photos = targets.filter(photo => hasLibraryThumbnail(photo.thumbnail));
  const [assessedThumbs, setAssessedThumbs] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const assessStripThumb = (photo: LibraryDocumentRef, img: HTMLImageElement) => {
    const method = photo.photoMeasurements?.evidence.subject?.method;
    if (method === 'plain-background' || method === 'local-segmentation') return;
    const key = thumbAssessmentKey(photo);
    if (assessedThumbs.has(key)) return;
    const plain = sampleImagePlainBackground(img);
    if (plain === null) return;
    setAssessedThumbs(current => {
      if (current.get(key) === plain) return current;
      const next = new Map(current);
      next.set(key, plain);
      return next;
    });
  };
  const plainProductSet = useMemo(() => isMostlyPlainBackgroundSet(targets, assessedThumbs), [targets, assessedThumbs]);
  const cleanUp = imageRouteAvailable && held?.starterId === ASK_CLEAN_UP_TEXT_STARTER.id ? ASK_CLEAN_UP_TEXT_STARTER : null;
  // Clean up text is a removal request, not an on-device set starter, so it is a chip of its own and never a tile.
  const { starters, suggested } = suggestedStarterFirst(plainProductSet ? ASK_SHOP_SET_STARTERS : ASK_SET_STARTERS, cleanUp ? undefined : held?.starterId);
  const makeConsistent = targets.length >= 3 ? onMakeConsistent : undefined;
  const strip = photos.slice(0, STRIP_LIMIT);
  const hidden = photos.length - strip.length;
  const tiles = starters.slice(0, ASK_SET_TILE_STARTER_COUNT);
  const chips = starters.slice(ASK_SET_TILE_STARTER_COUNT);
  return <div data-ask-set-start="true" className="grid gap-2 pt-2">
    {strip.length > 0 ? <ul aria-label={COPY.photos} data-ask-set-strip="true" className="flex min-w-0 gap-1 overflow-hidden">
      {strip.map(photo => <li key={photo.id} className="h-11 w-11 shrink-0 overflow-hidden rounded border border-border bg-inset">
        <LibraryThumbnailImage value={photo.thumbnail} fallback={null} alt={photo.title} decoding="async" className="h-full w-full object-cover"
          onLoad={event => assessStripThumb(photo, event.currentTarget)} />
      </li>)}
      {hidden > 0 ? <li aria-label={COPY.morePhotosLabel(hidden)} className="flex h-11 min-w-11 shrink-0 items-center justify-center rounded border border-border px-1 text-[11px] text-secondary">
        <span aria-hidden="true">{COPY.morePhotos(hidden)}</span>
      </li> : null}
    </ul> : null}
    {label ? <p data-ask-project-set-hint="true" className="text-[12px] leading-4 text-secondary">{label}</p> : null}
    {arrival && projectId ? <AskProjectArrival projectId={projectId} arrival={arrival} onLeave={onLeave} /> : null}
    {held ? <div data-ask-held-reason="true" className="grid gap-0.5 text-[12px] leading-4">
      {arrival ? null : <p className="text-primary">{askHeldPhotoReason(held.reason)}</p>}
      {held.line ? <p className="text-secondary">{held.line}</p> : null}
    </div> : null}
    {sendable && cleanUp ? <div data-ask-clean-up-text="true" className="flex flex-wrap gap-1">{renderChip(cleanUp)}</div> : null}
    {sendable || makeConsistent ? <div role="group" aria-label={ASK_COPY.starters} data-ask-set-starters="true"
      data-ask-set-kind={plainProductSet ? 'shop-plain' : 'default'} className="grid gap-1.5">
      <div className="grid grid-cols-2 gap-1">
        {makeConsistent ? <SetTile label={PROJECT_METHODS_LAUNCH} preview="consistent" photos={photos} onClick={makeConsistent} project /> : null}
        {sendable ? tiles.map(starter => <SetTile key={starter.id} label={starter.label} preview={previewKind(starter)}
          photos={photos} onClick={() => onChoose(starter)} suggested={starter.id === suggested} />) : null}
      </div>
      {sendable && chips.length > 0 ? <div className="flex flex-wrap gap-1">{chips.map(renderChip)}</div> : null}
    </div> : null}
    {onMakeConsistent && !makeConsistent ? <p className="text-[11px] leading-4 text-secondary">{COPY.consistentMinimum}</p> : null}
  </div>;
}
