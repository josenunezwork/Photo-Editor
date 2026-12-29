import { memo, useState, type CSSProperties, type DragEvent, type KeyboardEvent } from 'react';
import { ChevronRight, X } from 'lucide-react';
import type { LibraryDocumentRef, LibraryProductShot } from '@/lib/library/types';
import { PRODUCT_LIMITS, photoShotId, type ProductRow } from '@/lib/library/productSheet';
import type { ProductFields } from '@/lib/library/products-lazy/productEdits';
import type { ProductCoverage } from '@/lib/library/products-lazy/productShots';
import { Select, Tooltip } from '@/ui/primitives';
import { BUTTON_ICON_MINI, BUTTON_ICON_SMALL } from '@/ui/primitives/buttonStyles';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { SECONDARY } from '@/ui/projects/projectButtonStyles';
import { PRODUCTS_COPY as COPY } from './productsCopy';

export const LOOSE_ROW = 'loose';
const DRAG_TYPE = 'application/x-project-photo';
const PHOTOS_AT_A_TIME = 60;
/** A Select shows no label for an empty value. */
const NO_SHOT = 'none';
/** A field that looks like text until the pointer or the keyboard is on it. */
const CELL_FIELD = 'focus-ring h-7 w-full min-w-0 truncate rounded border-0 bg-transparent px-2 text-[12px] text-primary placeholder:text-transparent enabled:hover:bg-control-fill focus:bg-control-fill focus:placeholder:text-muted group-hover:placeholder:text-muted read-only:cursor-default read-only:hover:bg-transparent';

export function rowColumns(shots: number): CSSProperties {
  return { gridTemplateColumns: `20px 44px minmax(180px,2fr) minmax(100px,1fr) minmax(90px,0.8fr) repeat(${shots.toString()}, 52px) 52px 128px` };
}

export interface ProductRowActions {
  readonly toggle: (key: string) => void;
  readonly edit: (row: ProductRow, patch: Partial<ProductFields>) => void;
  readonly setShot: (photo: LibraryDocumentRef, shot: string | null) => void;
  readonly drop: (photoId: string, row: ProductRow, shot: string | null) => void;
  readonly open: (photo: LibraryDocumentRef, opener: HTMLButtonElement) => void;
  readonly remove: (row: ProductRow) => void;
}

const isPhotoDrag = (event: DragEvent) => event.dataTransfer.types.includes(DRAG_TYPE);

function useDropTarget(onDrop: (photoId: string) => void, enabled: boolean) {
  const [over, setOver] = useState(false);
  return {
    over,
    props: enabled ? {
      onDragOver: (event: DragEvent) => { if (!isPhotoDrag(event)) return; event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move' as const; if (!over) setOver(true); },
      onDragLeave: (event: DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); },
      onDrop: (event: DragEvent) => {
        if (!isPhotoDrag(event)) return;
        event.preventDefault(); event.stopPropagation(); setOver(false);
        onDrop(event.dataTransfer.getData(DRAG_TYPE));
      },
    } : {},
  };
}

/** Saves on Enter or when the field is left; Escape puts the saved text back. */
function CellField({ value, label, placeholder, limit, readOnly, className = CELL_FIELD, required = false, onSave }: {
  value: string; label: string; placeholder?: string; limit: number; readOnly: boolean; className?: string; required?: boolean; onSave: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const finish = () => {
    const next = draft?.trim();
    setDraft(null);
    if (next !== undefined && next !== value && (next !== '' || !required)) onSave(next);
  };
  return <input aria-label={label} className={className} maxLength={limit} placeholder={placeholder} readOnly={readOnly} title={draft === null && value ? value : undefined}
    value={draft ?? value} onBlur={finish} onChange={event => setDraft(event.currentTarget.value)}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
      if (event.key === 'Escape' && draft !== null) { event.preventDefault(); setDraft(null); }
    }} />;
}

export const Thumb = ({ photo, className }: { photo: LibraryDocumentRef; className: string }) =>
  <span className={`block overflow-hidden rounded bg-control-fill ${className}`}>
    <LibraryThumbnailImage className="h-full w-full object-cover" draggable={false} fallback={<span className="block h-full w-full" />} value={photo.thumbnail} />
  </span>;

function ShotCell({ shot, found, onDrop, enabled }: {
  shot: LibraryProductShot; found: { readonly photos: readonly LibraryDocumentRef[]; readonly confirmed: boolean } | undefined; onDrop: (photoId: string) => void; enabled: boolean;
}) {
  const { over, props } = useDropTarget(onDrop, enabled);
  const label = !found ? COPY.noShot(shot.label) : found.confirmed ? `${shot.label}: ${found.photos.length.toString()}` : COPY.looksLike(shot.label);
  return <span aria-label={label} className="relative grid place-items-center" role="img" title={label} {...props}>
    {found ? <Thumb className={`h-9 w-9 ${over ? 'outline outline-2 outline-accent' : ''} ${found.confirmed ? '' : 'opacity-50 outline-dashed outline-1 outline-offset-1 outline-[var(--text-muted)]'}`} photo={found.photos[0]!} />
      : <span className={`h-9 w-9 rounded border border-dashed ${over ? 'border-accent bg-accent-surface-strong' : 'border-control'}`} />}
    {found && found.photos.length > 1 ? <span aria-hidden="true" className="numeric absolute bottom-1 right-3 rounded bg-panel px-1 text-[11px] leading-4 text-secondary">{found.photos.length}</span> : null}
  </span>;
}

function PhotoStrip({ photos, shots, suggestions, readOnly, actions, assignable }: {
  photos: readonly LibraryDocumentRef[]; shots: readonly LibraryProductShot[]; suggestions: ReadonlyMap<string, string>;
  readOnly: boolean; actions: ProductRowActions; assignable: boolean;
}) {
  const [shown, setShown] = useState(PHOTOS_AT_A_TIME);
  const options = [{ value: NO_SHOT, label: COPY.noShotYet }, ...shots.map(shot => ({ value: shot.id, label: shot.label }))];
  const onKeys = (event: KeyboardEvent<HTMLButtonElement>, photo: LibraryDocumentRef) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const tiles = [...event.currentTarget.closest('ul')!.querySelectorAll<HTMLButtonElement>('[data-product-photo]')];
      tiles[tiles.indexOf(event.currentTarget) + (event.key === 'ArrowRight' ? 1 : -1)]?.focus();
      event.preventDefault(); event.stopPropagation();
    }
    if (!assignable || readOnly || !/^\d$/u.test(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    const index = Number(event.key);
    if (index === 0) actions.setShot(photo, null); else if (shots[index - 1]) actions.setShot(photo, shots[index - 1]!.id);
  };
  return <>
    <ul className="flex flex-wrap gap-3">
      {photos.slice(0, shown).map(photo => {
        const own = photoShotId(photo, shots), guess = own === null ? suggestions.get(photo.id) : undefined;
        const guessLabel = shots.find(shot => shot.id === guess)?.label;
        return <li className="w-28 space-y-1" key={photo.id}>
          <button className="focus-ring block w-full cursor-grab rounded text-left" data-product-photo={photo.id} draggable={!readOnly} type="button" title={photo.title}
            onDoubleClick={event => actions.open(photo, event.currentTarget)}
            onDragStart={event => { event.dataTransfer.setData(DRAG_TYPE, photo.id); event.dataTransfer.effectAllowed = 'move'; }}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); actions.open(photo, event.currentTarget); } else onKeys(event, photo); }}>
            <Thumb className="h-28 w-28" photo={photo} />
            <span className="mt-1 block truncate text-[11px] leading-4 text-secondary">{photo.title}</span>
          </button>
          {assignable ? <Select className="h-6 w-full" disabled={readOnly} label={`Shot of ${photo.title}`} value={own ?? NO_SHOT}
            options={guessLabel ? [{ value: NO_SHOT, label: `${guessLabel}?` }, ...options.slice(1)] : options}
            onChange={value => actions.setShot(photo, value === NO_SHOT ? null : value)} /> : null}
        </li>;
      })}
    </ul>
    {photos.length > shown ? <button className={`${SECONDARY} mt-3`} onClick={() => setShown(count => count + PHOTOS_AT_A_TIME)} type="button">{COPY.showMore(Math.min(PHOTOS_AT_A_TIME, photos.length - shown))}</button> : null}
  </>;
}

interface ProductTableRowProps {
  readonly rowKey: string;
  readonly row: ProductRow;
  readonly coverage: ProductCoverage;
  readonly shots: readonly LibraryProductShot[];
  readonly suggestions: ReadonlyMap<string, string>;
  readonly expanded: boolean;
  readonly readOnly: boolean;
  readonly actions: ProductRowActions;
}

export const ProductTableRow = memo(function ProductTableRow({ rowKey, row, coverage, shots, suggestions, expanded, readOnly, actions }: ProductTableRowProps) {
  const { over, props } = useDropTarget(id => actions.drop(id, row, null), !readOnly);
  const cover = coverage.byShot.get(shots[0]?.id ?? '')?.photos[0] ?? row.photos[0];
  const missing = coverage.missing.map(shot => shot.label);
  const baseStatus = row.photos.length === 0 ? COPY.noPhotos : missing.length === 0 ? COPY.complete : COPY.missingShots(missing);
  const status = row.notInList ? COPY.notInList : baseStatus;
  const statusTitle = row.notInList
    ? (missing.length > 0 ? `${COPY.notInList} · ${missing.map(COPY.noShot).join(', ')}` : COPY.notInList)
    : (missing.length > 0 ? missing.map(COPY.noShot).join(', ') : undefined);
  return <li className={`border-b border-hairline ${over ? 'bg-accent-surface-strong' : ''}`} data-product-not-in-list={row.notInList ? 'true' : undefined} data-product-row={row.id} {...props}>
    <div className="group grid min-h-[52px] items-center gap-x-2 px-2" style={rowColumns(shots.length)}>
      {row.photos.length > 0 ? <button aria-expanded={expanded} aria-label={COPY.showPhotos(row.name)} className={BUTTON_ICON_MINI} onClick={() => actions.toggle(rowKey)} type="button">
        <ChevronRight aria-hidden="true" className={`h-3.5 w-3.5 ${expanded ? 'rotate-90' : ''}`} /></button> : <span />}
      {cover ? <button aria-hidden="true" className="block" onClick={() => actions.toggle(rowKey)} tabIndex={-1} type="button"><Thumb className="h-10 w-10" photo={cover} /></button>
        : <span className="h-10 w-10 rounded border border-dashed border-control" />}
      <CellField label={COPY.name} limit={PRODUCT_LIMITS.name} onSave={name => actions.edit(row, { name })} readOnly={readOnly} required value={row.name} className={`${CELL_FIELD} font-medium`} />
      <CellField label={`${COPY.code}, ${row.name}`} limit={PRODUCT_LIMITS.code} onSave={code => actions.edit(row, { code })} placeholder={readOnly ? '' : COPY.code} readOnly={readOnly} value={row.code ?? ''} />
      <CellField label={`${COPY.color}, ${row.name}`} limit={PRODUCT_LIMITS.variant} onSave={variant => actions.edit(row, { variant })} placeholder={readOnly ? '' : COPY.color} readOnly={readOnly} value={row.variant ?? ''} />
      {shots.map(shot => <ShotCell enabled={!readOnly} found={coverage.byShot.get(shot.id)} key={shot.id} onDrop={id => actions.drop(id, row, shot.id)} shot={shot} />)}
      <span className="numeric text-center text-[12px] text-secondary">{row.photos.length}</span>
      <span className="flex min-w-0 items-center gap-1 text-[12px]">
        <span className={`min-w-0 truncate ${missing.length === 0 && !row.notInList ? 'text-secondary' : 'text-primary'}`} title={statusTitle}>{status}</span>
        {row.photos.length === 0 && !readOnly ? <Tooltip content={COPY.remove}><button aria-label={`${COPY.remove}: ${row.name}`} className={BUTTON_ICON_SMALL} onClick={() => actions.remove(row)} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button></Tooltip> : null}
      </span>
    </div>
    {expanded && row.photos.length > 0 ? <div className="space-y-3 pb-4 pl-[84px] pr-4 pt-1">
      <CellField className={`${TEXT_FIELD_CLASS.panel} max-w-xl`} label={`${COPY.note}, ${row.name}`} limit={PRODUCT_LIMITS.note} onSave={note => actions.edit(row, { note })} placeholder={COPY.note} readOnly={readOnly} value={row.note ?? ''} />
      <PhotoStrip actions={actions} assignable photos={row.photos} readOnly={readOnly} shots={shots} suggestions={suggestions} />
      <p className="text-[11px] text-muted">{COPY.shotHint}</p>
    </div> : null}
  </li>;
});

const NO_SUGGESTIONS: ReadonlyMap<string, string> = new Map();

/** Photos no product holds, at the end of the table, ready to be dragged onto a row. */
export function LooseRow({ photos, expanded, readOnly, actions }: { photos: readonly LibraryDocumentRef[]; expanded: boolean; readOnly: boolean; actions: ProductRowActions }) {
  return <li data-product-loose="true">
    <button aria-expanded={expanded} className="focus-ring flex min-h-11 w-full items-center gap-2 rounded px-2 text-left text-[12px] text-secondary hover:text-primary" onClick={() => actions.toggle(LOOSE_ROW)} type="button">
      <ChevronRight aria-hidden="true" className={`mx-[3px] h-3.5 w-3.5 ${expanded ? 'rotate-90' : ''}`} />{COPY.loose}<span className="numeric text-muted">{photos.length}</span>
    </button>
    {expanded ? <div className="space-y-3 pb-4 pl-[84px] pr-4 pt-1"><p className="text-[11px] text-muted">{COPY.looseHint}</p>
      <PhotoStrip actions={actions} assignable={false} photos={photos} readOnly={readOnly} shots={[]} suggestions={NO_SUGGESTIONS} /></div> : null}
  </li>;
}
