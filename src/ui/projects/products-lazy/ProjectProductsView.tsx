import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ArrowLeft, ChevronDown, Plus } from 'lucide-react';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { foldSearchText } from '@/lib/library/searchFold';
import { ProductEditRefusal, editProduct, movePhotosToProduct, placeProducts, productDetails, removeProduct, renamePhotos, setPhotoShots, setShotList } from '@/lib/library/products-lazy/productEdits';
import { planPlacements } from '@/lib/library/products-lazy/productListMatch';
import { csvText } from '@/lib/library/products-lazy/productListTable';
import { photoShotId, newProductId, productRows, readProductSheet, type ProductRow } from '@/lib/library/productSheet';
import { productCoverage, suggestShot } from '@/lib/library/products-lazy/productShots';
import { saveTextFile } from '@/lib/export/exportFormats';
import { useLibraryStore } from '@/state/libraryStore';
import { useProjectChanges } from '@/state/projectUndoStack';
import { SearchInput } from '@/ui/primitives';
import { BUTTON_CHIP_TOGGLE } from '@/ui/primitives/buttonStyles';
import { MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DIM_ALL_CLASS, MENU_SURFACE_CLASS } from '@/ui/primitives/menuStyles';
import { documentFileName } from '@/ui/projects/browserModel';
import { BAND_LINE_PACKED, GHOST, SECONDARY } from '@/ui/projects/projectButtonStyles';
import { registerProjectDetailEscapeLayer } from '@/ui/projects/projectDetailEscape';
import { ProjectUndoButton } from '@/ui/projects/ProjectUndoButton';
import { unreadablePhotosRefusal } from '@/ui/projects/unreadable-photos/unreadablePhotosCopy';
import { MissingShotsDialog, ProductRenameDialog, ShotListDialog } from './ProductDialogs';
import { ProductImportDialog } from './ProductImportDialog';
import { LOOSE_ROW, LooseRow, ProductTableRow, rowColumns, type ProductRowActions } from './ProductTableRow';
import { PRODUCTS_COPY as COPY } from './productsCopy';
import { saveProductEdit, type ProductStep } from './productSave';
import { useProductGroups } from './useProductGroups';

const ROWS_AT_A_TIME = 60;
/** Below this toolbar width (in root em), secondary product actions fold into More so the bar stays one row. */
const COMPACT_TOOLBAR_REM = 63;
const PRODUCTS_MENU_ITEM = `${MENU_ROW_CLASS} ${MENU_ROW_DIM_ALL_CLASS}`;
type Filter = 'all' | 'incomplete' | 'no-photos' | `shot:${string}`;
type DialogName = 'import' | 'shots' | 'rename' | 'missing';

export interface ProjectProductsViewProps {
  readonly project: LibraryProject;
  /** Other work on the page is writing, so nothing here can be changed. */
  readonly busy: boolean;
  readonly reserve: () => { readonly finish: () => void; readonly current: () => boolean } | null;
  readonly onUndo: (change: ProjectChange) => Promise<unknown>;
  readonly onOpenPhoto: (photo: LibraryDocumentRef, opener: HTMLButtonElement) => void;
  readonly onClose: () => void;
}

const storedProject = ({ id }: LibraryProject) => useLibraryStore.getState().projects.find(entry => entry.id === id);

/** Centers the row in the pane that scrolls the page. `scrollIntoView` would also scroll every clipped box around it, the app itself included. */
function centerInPane(field: HTMLElement): void {
  let pane = field.parentElement;
  // The table's own sideways scroller also computes to `auto`, so the pane must have somewhere to go.
  while (pane && !(pane.scrollHeight > pane.clientHeight && /auto|scroll/u.test(getComputedStyle(pane).overflowY))) pane = pane.parentElement;
  if (!pane) return;
  const row = field.getBoundingClientRect(), box = pane.getBoundingClientRect();
  pane.scrollTop += row.top + row.height / 2 - box.top - pane.clientHeight / 2;
}

/** A row keeps its key while its product takes an id, so typing on is never interrupted. */
const keyOf = (row: ProductRow) => row.photos[0]?.id ?? row.id;
const fileBase = (name: string) => foldSearchText(name).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 80) || 'project';

export function ProjectProductsView({ project, busy, reserve, onUndo, onOpenPhoto, onClose }: ProjectProductsViewProps) {
  const { documents } = project;
  const sheet = useMemo(() => readProductSheet(project), [project]);
  const { shots } = sheet;
  // Every write to this project is refused, so nothing here offers one.
  const unreadable = unreadablePhotosRefusal(project) !== null;
  const { groups, shapes, progress } = useProductGroups(documents, sheet.products);
  const rows = useMemo(() => productRows(documents, sheet.products, groups), [documents, groups, sheet.products]);
  const suggestions = useMemo(() => {
    const found = new Map<string, string>();
    for (const row of rows) for (const photo of row.photos) {
      if (photoShotId(photo, shots) !== null) continue;
      const shape = shapes.get(photo.id);
      const scene = typeof shape === 'object' && shape !== null && !shape.plainStudio;
      const file = documentFileName(photo);
      const shot = (file ? suggestShot(file, row, shots) : null) ?? suggestShot(photo.title, row, shots, scene);
      if (shot) found.set(photo.id, shot);
    }
    return found;
  }, [rows, shapes, shots]);
  const table = useMemo(() => rows.map(row => ({ row, coverage: productCoverage(row, shots, suggestions) })), [rows, shots, suggestions]);
  const loose = useMemo(() => {
    const placed = new Set(rows.flatMap(row => row.photos.map(photo => photo.id)));
    return documents.filter(photo => !placed.has(photo.id));
  }, [documents, rows]);

  const [find, setFind] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [limit, setLimit] = useState(ROWS_AT_A_TIME);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [dialog, setDialog] = useState<DialogName | null>(null);
  const [status, setStatus] = useState<{ message: string; error?: boolean; file?: boolean } | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [compactToolbar, setCompactToolbar] = useState(false);
  useLayoutEffect(() => {
    const bar = toolbarRef.current;
    if (!bar) return;
    const measure = () => {
      const width = bar.getBoundingClientRect().width;
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      if (width > 0) setCompactToolbar(width < COMPACT_TOOLBAR_REM * rootPx);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);
  // Escape goes back to the photos, then out of the project as before.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => registerProjectDetailEscapeLayer(1, () => { close.current(); return true; }), []);
  const changes = useProjectChanges(project.id);
  const newest = changes[0]?.createdAt === project.createdAt ? changes[0] : undefined;
  const readOnly = busy || progress !== null || !sheet.writable || unreadable;
  const wanted = useDeferredValue(foldSearchText(find.trim()));
  const matching = useMemo(() => table.filter(({ row, coverage }) => {
    if (filter === 'incomplete' && coverage.missing.length === 0) return false;
    if (filter === 'no-photos' && row.photos.length > 0) return false;
    if (filter.startsWith('shot:') && !coverage.missing.some(shot => shot.id === filter.slice(5))) return false;
    return wanted === '' || [row.name, row.code, row.variant, row.note].some(text => text && foldSearchText(text).includes(wanted));
  }), [filter, table, wanted]);
  const counts = useMemo(() => ({
    incomplete: table.filter(({ coverage }) => coverage.missing.length > 0).length,
    noPhotos: table.filter(({ row }) => row.photos.length === 0).length,
    shots: shots.map(shot => ({ shot, count: table.filter(({ coverage }) => coverage.missing.includes(shot)).length })),
  }), [shots, table]);

  // More rows join as the end of the list nears the screen.
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const end = endRef.current;
    if (!end || matching.length <= limit || typeof IntersectionObserver === 'undefined') return;
    const watcher = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) setLimit(count => count + ROWS_AT_A_TIME); }, { rootMargin: '800px' });
    watcher.observe(end);
    return () => watcher.disconnect();
  }, [limit, matching.length]);

  const save = async (step: ProductStep, edit: (stored: LibraryProject) => LibraryProject, done: string = COPY.saved): Promise<boolean> => {
    const held = reserve();
    try {
      const changed = await saveProductEdit(project, step, edit);
      setStatus(changed ? { message: done } : null);
      return true;
    } catch (error) {
      setStatus({ error: true, message: error instanceof ProductEditRefusal ? COPY.refused[error.reason] : unreadablePhotosRefusal(storedProject(project)) ?? COPY.refused.failed });
      return false;
    } finally { held?.finish(); }
  };
  const step = (name: keyof typeof COPY.steps, field: ProductStep['field'] = 'products'): ProductStep => ({ field, name: COPY.steps[name] });
  const rowOf = (photoId: string) => rows.find(row => row.photos.some(photo => photo.id === photoId));
  const live: ProductRowActions = {
    toggle: key => setOpen(current => { const next = new Set(current); if (!next.delete(key)) next.add(key); return next; }),
    edit: (row, patch) => void save(step('details'), stored => editProduct(stored, row, patch)),
    setShot: (photo, shot) => void save(step('shot'), stored => setPhotoShots(stored, new Map([[photo.id, shot]]))),
    drop: (photoId, row, shot) => {
      const from = rowOf(photoId);
      if (from === row) { if (shot !== null) void save(step('shot'), stored => setPhotoShots(stored, new Map([[photoId, shot]]))); return; }
      void save(step('move'), stored => {
        const moved = movePhotosToProduct(stored, row, new Map([[photoId, from?.code ?? null]]));
        return shot === null ? moved : setPhotoShots(moved, new Map([[photoId, shot]]));
      });
    },
    open: onOpenPhoto,
    remove: row => void save(step('remove'), stored => removeProduct(stored, row.id)),
  };
  const latest = useRef(live);
  latest.current = live;
  const actions = useMemo((): ProductRowActions => ({
    toggle: key => latest.current.toggle(key), edit: (row, patch) => latest.current.edit(row, patch), setShot: (photo, shot) => latest.current.setShot(photo, shot),
    drop: (id, row, shot) => latest.current.drop(id, row, shot), open: (photo, opener) => latest.current.open(photo, opener), remove: row => latest.current.remove(row),
  }), []);

  const takeSuggestions = () => void save(step('shot'), stored => setPhotoShots(stored, suggestions));
  const show = (next: Filter) => { setFilter(next); setLimit(ROWS_AT_A_TIME); };
  const addProduct = () => {
    const details = productDetails(newProductId(), { name: COPY.newName, code: '', variant: '', note: '' })!;
    setFind(''); show('all'); setLimit(Number.MAX_SAFE_INTEGER);
    void save(step('add'), stored => placeProducts(stored, [{ product: details, photoIds: [], earlierCode: null }])).then(saved => {
      if (!saved) return;
      requestAnimationFrame(() => {
        const field = document.querySelector<HTMLInputElement>(`[data-product-row="${CSS.escape(details.id)}"] input`);
        if (!field) return;
        centerInPane(field); field.focus({ preventScroll: true }); field.select();
      });
    });
  };
  const saveList = () => {
    const name = `${fileBase(project.name)}-products.csv`;
    const label = (row: ProductRow, wantedShot: string) => row.photos.filter(photo => photoShotId(photo, shots) === wantedShot).length.toString();
    saveTextFile(name, csvText([
      ['Name', 'Code', 'Color', 'Note', 'Photos', 'Photo file names', ...shots.map(shot => shot.label)],
      ...rows.map(row => [row.name, row.code ?? '', row.variant ?? '', row.note ?? '', row.photos.length.toString(),
        row.photos.map(photo => documentFileName(photo) ?? photo.title).join(' | '), ...shots.map(shot => label(row, shot.id))]),
    ]), 'text/csv;charset=utf-8');
    setStatus({ message: COPY.savedFile(name), file: true });
  };
  const missing = useMemo(() => matching.filter(({ coverage }) => coverage.missing.length > 0)
    .map(({ row, coverage }) => ({ id: row.id, name: row.name, code: row.code, variant: row.variant, shots: coverage.missing.map(shot => shot.label) })), [matching]);
  const chip = (value: Filter, label: string, count: number) => <button aria-pressed={filter === value} className={BUTTON_CHIP_TOGGLE} key={value} onClick={() => show(value)} type="button">
    {label}<span className="numeric text-muted">{count}</span></button>;
  const shown = matching.slice(0, limit);
  const rowKeys = shown.map(({ row }) => keyOf(row));

  const missingDisabled = missing.length === 0 || progress !== null;
  const renameDisabled = readOnly || !matching.some(({ row }) => row.photos.length > 0);
  const exportCsvDisabled = rows.length === 0 || progress !== null;

  return <section aria-label={COPY.title} className="mt-4 pb-24" data-project-products="true">
    <div className="flex flex-wrap items-center gap-1" ref={toolbarRef}>
      <button className={GHOST} data-products-back="true" onClick={onClose} type="button"><ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />{COPY.back}</button>
      <SearchInput className="w-48 xl:w-52" label={COPY.find} onChange={value => { setFind(value); setLimit(ROWS_AT_A_TIME); }} placeholder={COPY.find} value={find} />
      <div className="ml-auto flex flex-wrap items-center gap-1">
        {compactToolbar ? (
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger asChild>
              <button className={GHOST} data-products-more="true" type="button">
                {COPY.more}<ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" {...MENU_PLACEMENT} className={'min-w-[180px] ' + MENU_SURFACE_CLASS} sideOffset={4}>
                <DropdownMenu.Item className={PRODUCTS_MENU_ITEM} disabled={readOnly} onSelect={() => setDialog('shots')}>{COPY.shotList}</DropdownMenu.Item>
                <DropdownMenu.Item className={PRODUCTS_MENU_ITEM} disabled={missingDisabled} onSelect={() => setDialog('missing')}>{COPY.missing}</DropdownMenu.Item>
                <DropdownMenu.Item className={PRODUCTS_MENU_ITEM} disabled={renameDisabled} onSelect={() => setDialog('rename')}>{COPY.rename}</DropdownMenu.Item>
                <DropdownMenu.Item className={PRODUCTS_MENU_ITEM} disabled={exportCsvDisabled} onSelect={saveList}>{COPY.exportCsv}</DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        ) : <>
          <button className={GHOST} disabled={readOnly} onClick={() => setDialog('shots')} type="button">{COPY.shotList}</button>
          <button className={GHOST} disabled={missingDisabled} onClick={() => setDialog('missing')} type="button">{COPY.missing}</button>
          <button className={GHOST} disabled={renameDisabled} onClick={() => setDialog('rename')} type="button">{COPY.rename}</button>
          <button className={GHOST} disabled={exportCsvDisabled} onClick={saveList} type="button">{COPY.exportCsv}</button>
        </>}
        <button className={GHOST} disabled={readOnly} onClick={addProduct} type="button"><Plus aria-hidden="true" className="h-3.5 w-3.5" />{COPY.add}</button>
        <button className={SECONDARY} disabled={readOnly} onClick={() => setDialog('import')} type="button">{COPY.importList}</button>
      </div>
    </div>
    {rows.length > 0 ? <>
      <h2 className="mt-5 text-[15px] font-semibold text-primary">{COPY.summary(rows.length, counts.incomplete)}</h2>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        {chip('all', COPY.all, rows.length)}{counts.incomplete > 0 ? chip('incomplete', COPY.incomplete, counts.incomplete) : null}
        {counts.shots.filter(({ count }) => count > 0).map(({ shot, count }) => chip(`shot:${shot.id}`, COPY.noShot(shot.label), count))}
        {counts.noPhotos > 0 ? chip('no-photos', COPY.noPhotos, counts.noPhotos) : null}
      </div>
    </> : null}
    {!sheet.writable ? <p className="mt-3 text-[12px] text-secondary" role="status">{COPY.refused.newer}</p> : unreadable ? <p className="mt-3 text-[12px] text-secondary" role="status">{COPY.refused.unreadable}</p> : null}
    {progress ? <p className="mt-3 text-[12px] text-secondary" role="status">{COPY.sorting(progress.done, progress.total)}</p> : null}
    {!readOnly && suggestions.size > 0 ? <p className={`${BAND_LINE_PACKED} mt-2`}><span>{COPY.suggested(suggestions.size)}</span>
      <button className={SECONDARY} onClick={takeSuggestions} type="button">{COPY.useSuggested}</button></p> : null}
    <div aria-live="polite" className={`${BAND_LINE_PACKED} my-2`}>
      {status ? <span role={status.error ? 'alert' : undefined}>{status.message}</span> : null}
      {newest?.field === 'products' && !status?.file ? <ProjectUndoButton busy={busy} className={SECONDARY} onFocusLost={() => document.querySelector<HTMLElement>('[data-products-back]')?.focus()}
        onUndo={() => { setStatus(null); void onUndo(newest); }}>{COPY.undo}</ProjectUndoButton> : null}
    </div>
    {rows.length === 0 && progress === null ? <div className="mt-2 rounded-panel border border-dashed border-control px-6 py-14 text-center">
      <p className="text-[15px] font-semibold text-primary">{COPY.empty}</p><p className="mx-auto mt-1 max-w-md text-[12px] text-secondary">{COPY.emptyBody}</p></div> : null}
    <div className="overflow-x-auto"><div style={{ minWidth: 664 + shots.length * 60 }}>
      {shown.length > 0 ? <div aria-hidden="true" className="grid items-end gap-x-2 border-b border-hairline px-2 pb-1.5 text-[11px] text-muted" style={rowColumns(shots.length)}>
        <span /><span /><span className="px-2">{COPY.name}</span><span className="px-2">{COPY.code}</span><span className="px-2">{COPY.color}</span>
        {shots.map(shot => <span className="truncate text-center" key={shot.id} title={shot.label}>{shot.label}</span>)}<span className="text-center">{COPY.photos}</span><span>{COPY.status}</span></div> : null}
      <ul>
        {shown.map(({ row, coverage }, index) => <ProductTableRow actions={actions} coverage={coverage} expanded={open.has(rowKeys[index]!)} key={rowKeys[index]} readOnly={readOnly}
          row={row} rowKey={rowKeys[index]!} shots={shots} suggestions={suggestions} />)}
        {matching.length === 0 && rows.length > 0 ? <li className="flex items-center gap-3 px-2 py-8 text-[12px] text-secondary">{COPY.none}<button className={SECONDARY} onClick={() => { setFind(''); show('all'); }} type="button">{COPY.clear}</button></li> : null}
        {loose.length > 0 && filter === 'all' && wanted === '' && matching.length <= limit ? <LooseRow actions={actions} expanded={open.has(LOOSE_ROW)} photos={loose} readOnly={readOnly} /> : null}
      </ul>
      <div ref={endRef} />
    </div></div>
    {dialog === 'shots' ? <ShotListDialog documents={documents} onClose={() => setDialog(null)} onSave={next => { setDialog(null); void save(step('shotList'), stored => setShotList(stored, next)); }} shots={shots} /> : null}
    {dialog === 'missing' ? <MissingShotsDialog fileBase={fileBase(project.name)} missing={missing} onClose={() => setDialog(null)} onSaved={name => { setDialog(null); setStatus({ message: COPY.savedFile(name), file: true }); }} projectName={project.name} /> : null}
    {dialog === 'rename' ? <ProductRenameDialog documents={documents} guesses={suggestions} onUseGuesses={takeSuggestions} onClose={() => setDialog(null)} rows={matching.map(({ row }) => row)} shots={shots}
      onSave={plan => { setDialog(null); void save(step('rename', 'title'), stored => renamePhotos(stored, plan.changes, rows), COPY.renamed(plan.changes.length)); }} /> : null}
    {dialog === 'import' ? <ProductImportDialog documents={documents} onClose={() => setDialog(null)}
      photos={documents.map(photo => ({ id: photo.id, title: photo.title, fileName: documentFileName(photo) ?? null, rowId: rowOf(photo.id)?.id ?? null }))}
      onSave={(products, chosen) => {
        setDialog(null); setFind(''); show('all');
        void save(step('import'), stored => placeProducts(stored, planPlacements(stored, rows, products, chosen)), COPY.imported(products.length, chosen.size));
      }} /> : null}
  </section>;
}
