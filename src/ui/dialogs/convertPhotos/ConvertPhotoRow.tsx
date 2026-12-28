import { memo } from 'react';
import { Check, TriangleAlert, X } from 'lucide-react';

import { formatExportBytes } from '@/lib/export/exportByteText';
import type { PhotoToConvert } from '@/lib/export/convertPhotos/convertSession';
import { isModulePreloadError } from '@/lib/platform/errorLog';
import { dimensionText } from '@/lib/shell/copyFormat';
import { openFailureReason } from '@/ui/canvas/hooks/documentOpenFailure';
import { openFailureWords } from '@/ui/canvas/hooks/openImportCopy';
import { TooltipIconButton } from '@/ui/primitives';

import { changeText, CONVERT_PHOTOS_COPY as COPY } from './convertPhotosCopy';
import { useBlobUrl } from './useBlobUrl';

function failureText({ name, size }: File, failure: Error): string {
  const reason = size === 0 ? 'empty' : openFailureReason(failure, name);
  // The converter itself was not on this device yet: nothing is wrong with the photo.
  return reason === 'damaged' && isModulePreloadError(failure) ? COPY.offline : openFailureWords({ name, reason });
}

function detail({ file, made, failure, settled }: PhotoToConvert, flat: boolean, maxBytes: number | undefined, longEdge: number | undefined, cameraDataMissing: boolean): string {
  if (failure) return `${failureText(file, failure)} · skipped`;
  if (!made) return '';
  return [
    dimensionText(made.width, made.height, ''),
    settled && longEdge !== undefined && !made.shrunk && Math.max(made.width, made.height) < longEdge ? COPY.notEnlarged : '',
    made.over && maxBytes !== undefined ? COPY.over(maxBytes) : made.shrunk ? COPY.shrunk : '',
    flat && made.transparent ? COPY.whiteBackground : '',
    made.cameraDataLeftOut || cameraDataMissing ? COPY.cameraDataLeftOut : '',
  ].filter(Boolean).join(' · ');
}

/** One photo: what it was, what it becomes, and what a person has to know about it. */
export const ConvertPhotoRow = memo(function ConvertPhotoRow({ photo, name, bytes, flat, maxBytes, longEdge, locked, fromOpenTab = false, alignChangeColumn = false, cameraDataMissing = false, onLook, onRemove }: {
  readonly photo: PhotoToConvert;
  readonly name: string;
  /** The size of the file it becomes; null until there is one. */
  readonly bytes: number | null;
  /** The format has no see-through parts. */
  readonly flat: boolean;
  readonly maxBytes: number | undefined;
  readonly longEdge?: number;
  readonly locked: boolean;
  readonly fromOpenTab?: boolean;
  /** Keep output sizes lined up with disk-photo rows that also show a percentage change column. */
  readonly alignChangeColumn?: boolean;
  readonly cameraDataMissing?: boolean;
  readonly onLook: (id: number) => void;
  readonly onRemove: (id: number) => void;
}) {
  const { id, file, made, failure, settled } = photo;
  const sourceName = fromOpenTab ? file.name.replace(/\.png$/i, '') : file.name;
  const thumb = useBlobUrl(made?.thumb ?? null);
  const Mark = failure ? TriangleAlert : settled ? Check : null;
  return <li className="group relative border-b border-hairline [contain-intrinsic-size:auto_57px] [content-visibility:auto]" data-convert-photo={failure ? 'failed' : settled ? 'done' : 'waiting'}>
    <button className="flex h-14 w-full items-center gap-3 rounded pl-2 pr-11 text-left transition-colors duration-150 ease-pro enabled:hover:bg-hover" data-convert-look={id}
      disabled={failure !== null} onClick={() => onLook(id)} type="button">
      <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-inner bg-control-fill">
        {thumb ? <img alt="" className={`max-h-10 max-w-10 animate-fade-in ${flat ? 'bg-white' : 'checkerboard'}`} src={thumb} /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] text-primary" title={name}>{name}</span>
        <span className={`block h-4 truncate text-[11px] leading-4 ${failure ? 'text-danger' : made?.over ? 'text-warn' : 'text-secondary'}`}>{detail(photo, flat, maxBytes, longEdge, cameraDataMissing)}</span>
      </span>
      <span className={`numeric flex shrink-0 items-baseline gap-2 whitespace-nowrap text-[12px] tabular-nums text-secondary ${settled ? '' : 'opacity-50'}`}>
        {fromOpenTab ? null : formatExportBytes(file.size)}
        {bytes === null ? null : <>
          {fromOpenTab ? null : <span aria-hidden="true">→</span>}
          <span className="min-w-16 text-right text-[13px] font-medium text-primary">{formatExportBytes(bytes)}</span>
          {fromOpenTab ? (alignChangeColumn ? <span aria-hidden="true" className="w-12" /> : null) : <span className="w-12 text-right">{changeText(file.size, bytes)}</span>}
        </>}
      </span>
    </button>
    {/* The mark gives its place to the button under the pointer. */}
    <span className="absolute inset-y-0 right-1.5 grid w-7 place-items-center">
      {Mark ? <Mark aria-hidden="true" className={`col-start-1 row-start-1 h-3.5 w-3.5 animate-fade-in ${failure ? 'text-danger' : 'text-muted'} ${locked ? '' : 'group-focus-within:invisible group-hover:invisible'}`} /> : null}
      {locked ? null : <TooltipIconButton className="col-start-1 row-start-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100" label={COPY.remove(sourceName)}
        onClick={() => onRemove(id)} side="left" size="sm" tooltip={COPY.remove(sourceName)}><X aria-hidden="true" className="h-3.5 w-3.5" /></TooltipIconButton>}
    </span>
  </li>;
});
