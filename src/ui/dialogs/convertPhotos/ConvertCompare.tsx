import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import { readOriginal, type PhotoToConvert } from '@/lib/export/convertPhotos/convertSession';
import { formatExportBytes } from '@/lib/export/exportByteText';
import { dimensionText } from '@/lib/shell/copyFormat';
import { PreviewBusy } from '@/ui/dialogs/exportPreviewStatus';
import { ExportPreviewToolbar } from '@/ui/dialogs/ExportPreviewToolbar';
import { createExportPreviewView, type ExportPreviewView } from '@/ui/dialogs/exportPreviewView';
import { ExportPreviewViewport } from '@/ui/dialogs/ExportPreviewViewport';
import { TooltipIconButton } from '@/ui/primitives';
import { BUTTON_GHOST } from '@/ui/primitives/buttonStyles';

import { changeText, CONVERT_PHOTOS_COPY as COPY } from './convertPhotosCopy';
import { useBlobUrl } from './useBlobUrl';

/** The photo as it was: null while it is read, false when it cannot be shown. */
function useOriginal(file: File): Blob | false | null {
  const [original, setOriginal] = useState<Blob | false | null>(null);
  useEffect(() => {
    const left = new AbortController();
    void readOriginal(file, left.signal).then(setOriginal, () => { if (!left.signal.aborted) setOriginal(false); });
    return () => left.abort();
  }, [file]);
  return original;
}

function Pictures({ photo, name, sourceName, view }: { readonly photo: PhotoToConvert; readonly name: string; readonly sourceName: string; readonly view: ExportPreviewView }) {
  const { file, made, settled } = photo;
  const original = useOriginal(file);
  const before = useBlobUrl(original || null);
  const after = useBlobUrl(made?.file ?? null);
  // Both are drawn at the size of the new file, so the same place is under the same point.
  const size = made && { width: made.width, height: made.height };
  return <div className="grid min-h-0 flex-1 grid-cols-2 gap-2">
    <ExportPreviewViewport alt={`${COPY.before}, ${sourceName}`} backdrop="transparent" label={COPY.before} size={size} src={before} view={view}>
      <PreviewBusy active={original === null} label={COPY.reading} />
      {original === false ? <p className="absolute inset-x-4 top-1/3 text-center text-[12px] text-secondary">{COPY.noOriginal}</p> : null}
    </ExportPreviewViewport>
    <ExportPreviewViewport alt={`${COPY.after}, ${name}`} backdrop="transparent" label={COPY.after} size={size} src={after} updating={!settled} view={view}>
      <PreviewBusy active={!settled} label={COPY.converting} />
    </ExportPreviewViewport>
  </div>;
}

/** One photo before and after, at the same place and zoom. The settings beside it stay, so their effect can be seen. */
export function ConvertCompare({ photo, name, bytes, position, fromOpenTab = false, onStep, onBack }: {
  readonly photo: PhotoToConvert;
  readonly name: string;
  readonly bytes: number | null;
  readonly position: string;
  readonly fromOpenTab?: boolean;
  /** Null where there is no photo in that direction. */
  readonly onStep: Record<'previous' | 'next', (() => void) | null>;
  readonly onBack: () => void;
}) {
  const [view] = useState(createExportPreviewView);
  const { file, made, settled } = photo;
  const sourceName = fromOpenTab ? file.name.replace(/\.png$/i, '') : file.name;
  return <section aria-label={sourceName} className="flex min-h-0 min-w-0 flex-1 flex-col gap-2" data-convert-compare="true">
    <div className="flex items-center gap-2">
      <button autoFocus className={`${BUTTON_GHOST} -ml-2`} onClick={onBack} type="button"><ChevronLeft aria-hidden="true" className="h-3.5 w-3.5" />{COPY.back}</button>
      <h3 className="min-w-0 flex-1 truncate text-center text-[13px] font-medium text-primary" title={name}>{name}</h3>
      <span className="numeric text-[12px] tabular-nums text-secondary">{position}</span>
      <span className="flex items-center">
        <TooltipIconButton disabled={!onStep.previous} label={COPY.previous} onClick={() => onStep.previous?.()} side="top" size="sm" tooltip={COPY.previous}><ChevronLeft aria-hidden="true" className="h-4 w-4" /></TooltipIconButton>
        <TooltipIconButton disabled={!onStep.next} label={COPY.next} onClick={() => onStep.next?.()} side="top" size="sm" tooltip={COPY.next}><ChevronRight aria-hidden="true" className="h-4 w-4" /></TooltipIconButton>
      </span>
    </div>
    <Pictures key={photo.id} name={name} photo={photo} sourceName={sourceName} view={view} />
    <div className="numeric grid grid-cols-2 gap-2 text-[12px] tabular-nums text-secondary">
      <p>{COPY.before} <span className="ml-1 font-medium text-primary">{fromOpenTab ? COPY.openPhotoSource : formatExportBytes(file.size)}</span></p>
      <p className={settled ? '' : 'opacity-50'}>{COPY.after}{bytes === null || !made ? null : <>
        <span className="ml-2 font-medium text-primary">{formatExportBytes(bytes)}</span>
        {fromOpenTab ? null : <span className="ml-2">{changeText(file.size, bytes)}</span>}
        <span className="ml-2">{dimensionText(made.width, made.height, '')}</span>
      </>}</p>
    </div>
    <ExportPreviewToolbar actualPixelsUnavailable={null} original={null} view={view} />
  </section>;
}
