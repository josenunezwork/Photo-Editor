import { useRef, useState, type DragEvent, type RefObject } from 'react';
import { Check, ImagePlus, X } from 'lucide-react';

import { DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import { PHOTO_ACCEPT, shortName, type ChosenPhoto } from './multiPhotoDocument';

export interface MultiPhotoPickCopy {
  readonly pickIntro: string;
  readonly dropPrompt: string;
  readonly choosePhotos: string;
  readonly addMore: string;
  readonly openPhotos: string;
  readonly removePhoto: (name: string) => string;
  readonly needMore: string;
}

/** Progress panel shared by multi-photo analysis and full-size document build stages. */
export function PhotoWorkProgress({
  progress,
}: {
  readonly progress: { readonly fraction: number; readonly step: string };
}) {
  const pct = Math.max(4, Math.min(100, Math.round(progress.fraction * 100)));
  return (
    <div className="flex min-h-[260px] flex-col items-center justify-center gap-4 px-6 py-8">
      <div className="w-full max-w-sm space-y-2.5">
        <div className="flex items-baseline justify-between gap-3 text-[13px]">
          <span className="text-primary">{progress.step}</span>
          <span className="numeric text-secondary">{pct}%</span>
        </div>
        <div
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={pct}
          className="h-1.5 w-full overflow-hidden rounded-full bg-control-fill"
          role="progressbar"
        >
          <div
            className="h-full rounded-full bg-accent transition-[width] duration-[var(--mo-swap)] ease-pro motion-reduce:transition-none"
            style={{ width: `${pct.toString()}%` }}
          />
        </div>
      </div>
    </div>
  );
}

/** Shared photo picker stage (drop zone, thumbnail grid, and open-tab strip) for multi-photo dialogs. */
export function MultiPhotoPickStage<T extends ChosenPhoto>({
  chooseRef,
  copy,
  dropOutlineClass,
  gridColsClass,
  inputDataAttribute,
  maxPhotos,
  minPhotos,
  notice,
  onAddFiles,
  onRemove,
  onThumbError,
  onToggleOpen,
  openPhotos,
  photos,
  selectedRingClass,
  thumbAspectClass,
}: {
  readonly chooseRef: RefObject<HTMLButtonElement>;
  readonly copy: MultiPhotoPickCopy;
  readonly dropOutlineClass: string;
  readonly gridColsClass: string;
  readonly inputDataAttribute: 'data-combine-group-input' | 'data-panorama-input';
  readonly maxPhotos: number;
  readonly minPhotos: number;
  readonly notice: string | null;
  readonly onAddFiles: (files: readonly File[]) => void;
  readonly onRemove: (id: string) => void;
  readonly onThumbError: (id: string) => void;
  readonly onToggleOpen: (photo: T) => void;
  readonly openPhotos: readonly T[];
  readonly photos: readonly T[];
  readonly selectedRingClass: string;
  readonly thumbAspectClass: string;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const openPicker = () => fileInput.current?.click();
  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    onAddFiles(Array.from(event.dataTransfer.files));
  };

  const inputMarker = inputDataAttribute === 'data-combine-group-input'
    ? { 'data-combine-group-input': '' }
    : { 'data-panorama-input': '' };

  return (
    <div className="space-y-4">
      <p className="text-[13px] leading-5 text-secondary">{copy.pickIntro}</p>

      {notice ? (
        <div className="rounded-floating bg-danger-surface px-3.5 py-2.5 text-[12px] leading-4 text-primary" role="alert">
          {notice}
        </div>
      ) : null}

      <div
        className={
          'rounded-floating bg-control-fill p-4 transition-colors duration-[var(--mo-hover)] ease-pro motion-reduce:transition-none '
          + (dragging ? `outline outline-2 outline-offset-1 ${dropOutlineClass}` : 'shadow-[inset_0_0_0_1px_var(--control-hairline)]')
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
            <div className="text-[13px] text-secondary">{copy.dropPrompt}</div>
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={openPicker} ref={chooseRef} type="button">
              {copy.choosePhotos}
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className={`grid ${gridColsClass} gap-2.5`}>
              {photos.map((photo) => (
                <div className="group relative flex flex-col gap-1.5" key={photo.id}>
                  <div className={`relative ${thumbAspectClass} w-full overflow-hidden rounded bg-elevated shadow-[0_0_0_1px_var(--control-hairline)]`}>
                    {photo.url ? (
                      <img
                        alt=""
                        className="block h-full w-full object-cover"
                        draggable={false}
                        onError={() => onThumbError(photo.id)}
                        src={photo.url}
                      />
                    ) : (
                      <span className="grid h-full w-full place-items-center px-2 text-center text-[11px] text-secondary">
                        {shortName(photo.name)}
                      </span>
                    )}
                    <button
                      aria-label={copy.removePhoto(photo.name)}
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
              {photos.length < maxPhotos ? (
                <button
                  aria-label={copy.addMore}
                  className={`focus-ring flex ${thumbAspectClass} w-full flex-col items-center justify-center gap-1 rounded bg-control-fill text-secondary transition-colors duration-[var(--mo-hover)] ease-pro hover:bg-control-fill-hover hover:text-primary`}
                  onClick={openPicker}
                  ref={chooseRef}
                  type="button"
                >
                  <ImagePlus aria-hidden size={18} />
                  <span className="text-[11px]">{copy.addMore}</span>
                </button>
              ) : null}
            </div>
            {photos.length < minPhotos ? (
              <div className="text-[12px] text-secondary">{copy.needMore}</div>
            ) : null}
          </div>
        )}
        <input
          accept={PHOTO_ACCEPT}
          aria-label={copy.choosePhotos}
          className="hidden"
          multiple
          onChange={(event) => { onAddFiles(Array.from(event.target.files ?? [])); event.target.value = ''; }}
          ref={fileInput}
          tabIndex={-1}
          type="file"
          {...inputMarker}
        />
      </div>

      {openPhotos.length > 0 ? (
        <div className="space-y-1.5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{copy.openPhotos}</div>
          <div aria-label={copy.openPhotos} className="flex flex-wrap gap-2" role="group">
            {openPhotos.map((photo) => {
              const selected = photos.some((p) => p.id === photo.id);
              return (
                <button
                  aria-label={photo.name}
                  aria-pressed={selected}
                  className={
                    'focus-ring relative h-11 w-11 overflow-hidden rounded bg-control-fill transition-opacity duration-[var(--mo-hover)] ease-pro '
                    + (selected ? selectedRingClass : 'opacity-70 hover:opacity-100')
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
