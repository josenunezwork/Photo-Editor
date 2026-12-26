import type { RefObject } from 'react';

import { COMBINE_GROUP_COPY as COPY } from './combineGroupPhotosCopy';
import { MultiPhotoPickStage } from './MultiPhotoPickStage';
import { PHOTO_ACCEPT, shortName, type ChosenPhoto } from './multiPhotoDocument';

export { PHOTO_ACCEPT, shortName, type ChosenPhoto };
export const MAX_SHOTS = 5;
export const MIN_SHOTS = 2;

/** The line under a shot's small picture. Shots of one scene share the start of their names, so a long name is cut there. */
export function ShotLine({ covered = true, name }: { readonly covered?: boolean; readonly name: string }) {
  return (
    <span className="w-full truncate text-center text-[11px] text-primary" dir={covered ? 'rtl' : undefined}>
      {covered ? <bdi>{shortName(name)}</bdi> : COPY.outsideShot}
    </span>
  );
}

/** Pick 2 to 5 shots from disk or open tabs for Edit ▸ Combine Group Photos…. */
export function CombineGroupPickStage({
  chooseRef,
  notice,
  onAddFiles,
  onRemove,
  onThumbError,
  onToggleOpen,
  openPhotos,
  photos,
}: {
  readonly chooseRef: RefObject<HTMLButtonElement>;
  readonly notice: string | null;
  readonly onAddFiles: (files: readonly File[]) => void;
  readonly onRemove: (id: string) => void;
  readonly onThumbError: (id: string) => void;
  readonly onToggleOpen: (photo: ChosenPhoto) => void;
  readonly openPhotos: readonly ChosenPhoto[];
  readonly photos: readonly ChosenPhoto[];
}) {
  return (
    <MultiPhotoPickStage
      chooseRef={chooseRef}
      copy={COPY}
      dropOutlineClass="outline-[var(--ask)]"
      gridColsClass="grid-cols-5"
      inputDataAttribute="data-combine-group-input"
      maxPhotos={MAX_SHOTS}
      minPhotos={MIN_SHOTS}
      notice={notice}
      onAddFiles={onAddFiles}
      onRemove={onRemove}
      onThumbError={onThumbError}
      onToggleOpen={onToggleOpen}
      openPhotos={openPhotos}
      photos={photos}
      selectedRingClass="shadow-[0_0_0_1.5px_var(--accent)]"
      thumbAspectClass="aspect-square"
    />
  );
}
