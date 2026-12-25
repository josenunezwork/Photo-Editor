import { APP_SHORT_NAME } from '@/lib/brand';
import type { ClosedLibraryProject, LibraryProject } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';

export const UNREADABLE_PHOTOS_COPY = Object.freeze({
  notice: (count: number) => `${countNoun(count, 'photo')} can’t be read by this version of ${APP_SHORT_NAME}.`,
  /** Every photo of a project is stored in one record, which is why no change can be saved around the unreadable ones. */
  meaning: (count: number) => `Nothing was lost: ${count === 1 ? 'it is' : 'they are'} still stored on this device. Changes to this project are off, because saving would rewrite ${count === 1 ? 'that photo' : 'those photos'} too.`,
  advice: `Reload the page to update ${APP_SHORT_NAME}. Until then you can open and export the other photos, and Back Up Project saves them to a file.`,
  adviceNone: `Reload the page to update ${APP_SHORT_NAME}.`,
  tile: 'This version can’t read this photo',
  untitled: 'Unnamed photo',
  tiles: 'Photos this version can’t read',
  showAll: (count: number) => `Show All ${count.toLocaleString('en-US')}`,
  /** Said when a change is refused. */
  refusal: `Nothing was changed. This project has photos this version of ${APP_SHORT_NAME} can’t read, and saving would rewrite them. Reload the page to update ${APP_SHORT_NAME}, then try again.`,
});

export const CLOSED_PROJECTS_COPY = Object.freeze({
  title: 'Can’t open in this version',
  meaning: `Made by a newer version of ${APP_SHORT_NAME}, or damaged. Nothing in them was changed or deleted. Reload the page to update ${APP_SHORT_NAME}, then open them again.`,
  untitled: 'Unnamed project',
  card: 'Made by a newer version',
  meta: (project: ClosedLibraryProject) => [
    project.photoCount === undefined ? '' : countNoun(project.photoCount, 'photo'), project.inTrash ? 'In Recently deleted' : '',
  ].filter(Boolean).join(' · '),
});

/** Why a change to this project cannot be saved, or `null` when it can. */
export const unreadablePhotosRefusal = (project: Pick<LibraryProject, 'unreadablePhotos'> | undefined): string | null =>
  project?.unreadablePhotos?.length ? UNREADABLE_PHOTOS_COPY.refusal : null;
