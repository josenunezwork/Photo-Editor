import { useRef, useState, type DragEvent, type RefObject } from 'react';
import { Check, ImagePlus, X } from 'lucide-react';

import { DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import { COMBINE_GROUP_COPY as COPY } from './combineGroupPhotosCopy';

export const PHOTO_ACCEPT = 'image/*,.avif,.heic,.heif,.hif,.dng,.nef,.arw,.tif,.tiff';
export const MAX_SHOTS = 5;
export const MIN_SHOTS = 2;

export interface ChosenPhoto {
  readonly id: string;
  readonly name: string;
  readonly url: string | null;
  readonly file?: File;
  readonly tabId?: string;
}

export function shortName(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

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
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const openPicker = () => fileInput.current?.click();
  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    onAddFiles(Array.from(event.dataTransfer.files));
  };

  return (
    <div className="space-y-4">
      <p className="text-[13px] leading-5 text-secondary">{COPY.pickIntro}</p>

      {notice ? (
        <div className="rounded-floating bg-danger-surface px-3.5 py-2.5 text-[12px] leading-4 text-primary" role="alert">
          {notice}
        </div>
      ) : null}

      <div
        className={
          'rounded-floating bg-control-fill p-4 transition-colors duration-[var(--mo-hover)] ease-pro '
          + (dragging ? 'outline outline-2 outline-offset-1 outline-[var(--ask)]' : 'shadow-[inset_0_0_0_1px_var(--control-hairline)]')
        }
        onDragLeave={() => setDragging(false)}
        onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
        onDrop={handleDrop}
      >
        {photos.length === 0 ? (
          <div className="flex min-h-[180px] flex-col items-center justify-center gap-3 text-center">
            <div className="grid h-10 w-10 place-items-center rounded-full bg-control-fill text-secondary">
              <ImagePlus aria-hidden size={20} />
            </div>
            <div className="text-[13px] text-secondary">{COPY.dropPrompt}</div>
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={openPicker} ref={chooseRef} type="button">
              {COPY.choosePhotos}
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-5 gap-2.5">
              {photos.map((photo) => (
                <div className="group relative flex flex-col gap-1.5" key={photo.id}>
                  <div className="relative aspect-square w-full overflow-hidden rounded bg-elevated shadow-[0_0_0_1px_var(--control-hairline)]">
                    {photo.url ? (
                      <img alt="" className="block h-full w-full object-cover" draggable={false} onError={() => onThumbError(photo.id)} src={photo.url} />
                    ) : (
                      <span className="grid h-full w-full place-items-center px-2 text-center text-[11px] text-secondary">
                        {shortName(photo.name)}
                      </span>
                    )}
                    <button
                      aria-label={COPY.removePhoto(photo.name)}
                      className="focus-ring absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-elevated text-primary opacity-90 shadow-floating transition-opacity duration-[var(--mo-hover)] ease-pro hover:opacity-100"
                      onClick={() => onRemove(photo.id)}
                      type="button"
                    >
                      <X aria-hidden size={12} />
                    </button>
                  </div>
                  <span className="truncate text-[11px] text-secondary" title={photo.name}>{shortName(photo.name)}</span>
                </div>
              ))}
              {photos.length < MAX_SHOTS ? (
                <button
                  aria-label={COPY.addMore}
                  className="focus-ring flex aspect-square w-full flex-col items-center justify-center gap-1 rounded bg-control-fill text-secondary transition-colors duration-[var(--mo-hover)] ease-pro hover:bg-control-fill-hover hover:text-primary"
                  onClick={openPicker}
                  ref={chooseRef}
                  type="button"
                >
                  <ImagePlus aria-hidden size={18} />
                  <span className="text-[11px]">{COPY.addMore}</span>
                </button>
              ) : null}
            </div>
            {photos.length < MIN_SHOTS ? (
              <div className="text-[12px] text-secondary">{COPY.needMore}</div>
            ) : null}
          </div>
        )}
        <input
          accept={PHOTO_ACCEPT}
          aria-label={COPY.choosePhotos}
          className="hidden"
          data-combine-group-input=""
          multiple
          onChange={(event) => { onAddFiles(Array.from(event.target.files ?? [])); event.target.value = ''; }}
          ref={fileInput}
          tabIndex={-1}
          type="file"
        />
      </div>

      {openPhotos.length > 0 ? (
        <div className="space-y-1.5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.openPhotos}</div>
          <div className="flex flex-wrap gap-2" role="group" aria-label={COPY.openPhotos}>
            {openPhotos.map((photo) => {
              const selected = photos.some((p) => p.id === photo.id);
              return (
                <button
                  aria-label={photo.name}
                  aria-pressed={selected}
                  className={
                    'focus-ring relative h-11 w-11 overflow-hidden rounded bg-control-fill transition-opacity duration-[var(--mo-hover)] ease-pro '
                    + (selected ? 'shadow-[0_0_0_1.5px_var(--accent)]' : 'opacity-70 hover:opacity-100')
                  }
                  key={photo.id}
                  onClick={() => onToggleOpen(photo)}
                  title={photo.name}
                  type="button"
                >
                  {photo.url ? (
                    <img alt="" className="block h-full w-full object-cover" draggable={false} src={photo.url} />
                  ) : (
                    <span className="grid h-full w-full place-items-center overflow-hidden px-0.5 text-center text-[11px] leading-tight text-secondary">
                      <span className="line-clamp-2 break-words">{shortName(photo.name)}</span>
                    </span>
                  )}
                  {selected ? (
                    <span aria-hidden="true" className="absolute bottom-0.5 right-0.5 grid h-3.5 w-3.5 place-items-center rounded-full bg-elevated text-primary">
                      <Check size={10} strokeWidth={3} />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
