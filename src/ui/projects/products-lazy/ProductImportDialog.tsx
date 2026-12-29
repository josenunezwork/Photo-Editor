import { useEffect, useMemo, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { ProductRow } from '@/lib/library/productSheet';
import { MAX_LIST_BYTES, decodeListBytes, guessListColumns, listedProducts, parseListTable, type ListColumn, type ListMapping, type ListTable, type ListedProduct } from '@/lib/library/products-lazy/productListTable';
import { matchPhotosToList, planPlacements, savedProductsNotInList, valuesEmptiedByList, type MatchPhoto, type PhotoMatch } from '@/lib/library/products-lazy/productListMatch';
import { FileSpreadsheet } from '@/ui/icons/moreIcons';
import { Checkbox, Dialog, Select } from '@/ui/primitives';
import { BUTTON_CHIP, BUTTON_SEGMENT, SEGMENT_TRACK } from '@/ui/primitives/buttonStyles';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_XL } from '@/ui/primitives/dialogLayout';
import { TEXT_AREA_CLASS } from '@/ui/primitives/textFieldClass';
import { SECONDARY } from '@/ui/projects/projectButtonStyles';
import { Thumb } from './ProductTableRow';
import { IMPORT_COPY as COPY } from './productsCopy';

const COLUMNS: readonly ListColumn[] = ['name', 'code', 'variant', 'files', 'note'];
const LISTED_AT_A_TIME = 100;
const NONE = 'none';
/** One answer of a few in a row of text: filled at rest, so it reads as something to press. */
const ANSWER = `${BUTTON_CHIP} max-w-80 aria-pressed:border-accent aria-pressed:bg-accent-surface-strong`;
const FIELD = TEXT_AREA_CLASS.dialog;

interface Source { readonly table: ListTable; readonly mapping: ListMapping; readonly headings: boolean }
type Tab = 'unsure' | 'sure' | 'unmatched' | 'absent' | 'notInThisList';

/** Paste or open, say which column is which, then check the photos the names could not settle. Nothing is saved before the last button. */
export function ProductImportDialog({ project, rows, documents, photos, onClose, onSave }: {
  project: LibraryProject; rows: readonly ProductRow[]; documents: readonly LibraryDocumentRef[]; photos: readonly MatchPhoto[]; onClose: () => void;
  onSave: (products: readonly ListedProduct[], chosen: ReadonlyMap<string, string>) => void;
}) {
  const [step, setStep] = useState<'list' | 'columns' | 'photos'>('list');
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [matches, setMatches] = useState<readonly PhotoMatch[] | null>(null);
  const [answers, setAnswers] = useState<ReadonlyMap<string, string>>(new Map());
  const fileRef = useRef<HTMLInputElement>(null);
  const listed = useMemo(() => (source ? listedProducts(source.table, source.mapping, source.headings) : null), [source]);

  const read = (raw: string) => {
    const table = parseListTable(raw);
    if (table.rows.length === 0 || raw.includes('\0')) { setProblem(COPY.unreadable); return; }
    const { hasHeadings, mapping } = guessListColumns(table);
    setProblem(null); setSource({ table, mapping, headings: hasHeadings }); setStep('columns');
  };
  const openFile = async (file: File) => {
    if (file.size > MAX_LIST_BYTES) { setProblem(COPY.tooBig); return; }
    try { read(decodeListBytes(new Uint8Array(await file.arrayBuffer()))); } catch { setProblem(COPY.unreadable); }
  };
  useEffect(() => {
    if (step !== 'photos' || matches !== null || !listed) return;
    // A moment for the step to draw before the names of a large project are compared.
    const timer = setTimeout(() => setMatches(matchPhotosToList(photos, listed.products)), 30);
    return () => clearTimeout(timer);
  }, [listed, matches, photos, step]);

  const products = listed?.products ?? [];
  const chosen = useMemo(() => {
    const map = new Map<string, string>();
    for (const match of matches ?? []) {
      const key = match.sure ? match.options[0]!.key : answers.get(match.photoId);
      if (key && key !== NONE) map.set(match.photoId, key);
    }
    return map;
  }, [answers, matches]);
  return <Dialog open icon={FileSpreadsheet} surfaceWidthClass={DIALOG_WIDTH_XL} title={COPY.title} dismissable={text === '' && source === null} escapeDismissable
    onOpenChange={open => { if (!open) onClose(); }} footer={<>
      <button className={`${DIALOG_CANCEL_BUTTON_CLASS} mr-auto`} onClick={onClose} type="button">{COPY.cancel}</button>
      {step === 'list' ? null : <button className={SECONDARY} onClick={() => { setMatches(null); setAnswers(new Map()); setStep(step === 'photos' ? 'columns' : 'list'); }} type="button">{COPY.back}</button>}
      {step === 'list' ? <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={text.trim() === ''} onClick={() => read(text)} type="button">{COPY.next}</button>
        : step === 'columns' ? <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={products.length === 0} onClick={() => setStep('photos')} type="button">{COPY.next}</button>
          : <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={matches === null} onClick={() => onSave(products, chosen)} type="button">{COPY.save(products.length)}</button>}
    </>}>
    <div className="min-h-[46vh] space-y-3 text-[12px] text-secondary">
      {step === 'list' ? <>
        <textarea aria-label={COPY.paste} autoFocus className={`${FIELD} min-h-[36vh] resize-none`} onChange={event => { setText(event.currentTarget.value); setProblem(null); }} placeholder={COPY.paste} spellCheck={false} value={text} />
        <div className="flex items-center gap-3"><button className={SECONDARY} onClick={() => fileRef.current?.click()} type="button">{COPY.open}</button><span>{COPY.hint}</span></div>
        <input accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain" className="hidden" data-product-list-file="true" type="file" ref={fileRef}
          onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void openFile(file); }} />
        {problem ? <p role="alert">{problem}</p> : null}
      </> : null}
      {step === 'columns' && source && listed ? <ColumnsStep listed={listed} onChange={setSource} source={source} /> : null}
      {step === 'photos' ? (matches === null ? <p role="status">{COPY.matching}</p>
        : <PhotosStep answers={answers} chosen={chosen} documents={documents} matches={matches} onAnswers={setAnswers} photos={photos} products={products} project={project} rows={rows} />) : null}
    </div>
  </Dialog>;
}

function ColumnsStep({ source, listed, onChange }: { source: Source; listed: ReturnType<typeof listedProducts>; onChange: (source: Source) => void }) {
  const { table, mapping, headings } = source;
  const first = table.rows[0]!;
  const options = [{ value: NONE, label: COPY.notInList }, ...first.map((cell, index) => ({ value: index.toString(), label: (headings && cell) || COPY.column(index) }))];
  const set = (column: ListColumn, value: string) => {
    const at = value === NONE ? null : Number(value);
    const next = { ...mapping };
    // One column is one thing: choosing it here takes it from wherever it was.
    for (const other of COLUMNS) if (at !== null && next[other] === at) next[other] = null;
    onChange({ ...source, mapping: { ...next, [column]: at } });
  };
  const mapped = new Set(COLUMNS.map(column => mapping[column]).filter((at): at is number => at !== null));
  const leftOut = first.map((cell, index) => (mapped.has(index) ? null : (headings && cell) || COPY.column(index))).filter((label): label is string => label !== null);
  return <>
    <div className="flex items-center justify-between gap-3"><h3 className="text-[13px] font-semibold text-primary">{COPY.columnsTitle}</h3>
      <Checkbox checked={headings} label={COPY.headings} onChange={event => onChange({ ...source, headings: event.currentTarget.checked })} /></div>
    <div className="grid grid-cols-5 gap-3">{COLUMNS.map(column => <div className="min-w-0 space-y-1" key={column}><span className="text-primary">{COPY.columns[column]}</span>
      <Select className="h-8 w-full" label={COPY.columns[column]} onChange={value => set(column, value)} options={options} value={mapping[column]?.toString() ?? NONE} /></div>)}</div>
    {mapping.name === null && mapping.code === null ? <p role="alert">{COPY.needColumn}</p> : <>
      <p className="text-primary" role="status">{COPY.found(listed.products.length)}{table.cut ? ` ${COPY.cut}` : ''}</p>
      {leftOut.length > 0 ? <p className="text-secondary" data-import-unmapped-columns="true">{COPY.leftOutColumns(leftOut)}</p> : null}
      <table className="w-full table-fixed text-left"><thead className="text-[11px] text-muted"><tr>{COLUMNS.map(column => <th className="py-1 pr-3 font-medium" key={column}>{COPY.columns[column]}</th>)}</tr></thead>
        <tbody>{listed.products.slice(0, 6).map(product => <tr className="border-t border-hairline" key={product.key}>
          {[product.name, product.code, product.variant, product.files.join(', '), product.note].map((value, index) => <td className="truncate py-1.5 pr-3 text-primary" key={COLUMNS[index]} title={value}>{value ?? ''}</td>)}</tr>)}</tbody></table>
      {listed.issues.length > 0 ? <details><summary className="focus-ring cursor-default rounded">{COPY.issues(listed.issues.length)}</summary>
        <ul className="mt-1 max-h-28 space-y-0.5 overflow-y-auto">{listed.issues.slice(0, LISTED_AT_A_TIME).map(issue => <li key={issue.line}>{COPY.row(issue.line)}{' '}
          {issue.kind === 'same-code' ? COPY.sameCode(issue.code!, issue.usedLine!) : COPY.issue[issue.kind === 'empty' ? 'empty' : 'full']}</li>)}</ul></details> : null}
    </>}
  </>;
}

function PhotosStep({ project, rows, documents, photos, products, matches, answers, chosen, onAnswers }: {
  project: LibraryProject; rows: readonly ProductRow[]; documents: readonly LibraryDocumentRef[]; photos: readonly MatchPhoto[];
  products: readonly ListedProduct[]; matches: readonly PhotoMatch[];
  answers: ReadonlyMap<string, string>; chosen: ReadonlyMap<string, string>; onAnswers: (answers: ReadonlyMap<string, string>) => void;
}) {
  const byId = useMemo(() => new Map(documents.map(photo => [photo.id, photo])), [documents]);
  const matchPhotoById = useMemo(() => new Map(photos.map(photo => [photo.id, photo])), [photos]);
  const byKey = useMemo(() => new Map(products.map(product => [product.key, product])), [products]);
  const sure = matches.filter(match => match.sure), unsure = matches.filter(match => !match.sure);
  const named = new Set(matches.map(match => match.photoId)), used = new Set(matches.flatMap(match => match.options.map(option => option.key)));
  const unmatched = documents.filter(photo => !named.has(photo.id)), absent = products.filter(product => !used.has(product.key));
  const { notInList, emptied } = useMemo(() => {
    const placements = planPlacements(project, rows, products, chosen);
    return { notInList: savedProductsNotInList(rows, placements), emptied: valuesEmptiedByList(project, placements) };
  }, [chosen, products, project, rows]);
  const [tab, setTab] = useState<Tab>(unsure.length > 0 ? 'unsure' : 'sure');
  const [shown, setShown] = useState(LISTED_AT_A_TIME);
  const counts: Record<Tab, number> = { unsure: unsure.length, sure: sure.length, unmatched: unmatched.length, absent: absent.length, notInThisList: notInList.length };
  const tabs: readonly Tab[] = notInList.length > 0 ? ['sure', 'unsure', 'unmatched', 'absent', 'notInThisList'] : ['sure', 'unsure', 'unmatched', 'absent'];
  const activeTab: Tab = tab === 'notInThisList' && notInList.length === 0 ? 'sure' : tab;
  const label = (key: string) => { const product = byKey.get(key)!; return [product.name, product.variant, product.code !== product.name ? product.code : undefined].filter(Boolean).join(' · '); };
  const rowLabel = (row: Pick<ProductRow, 'name' | 'variant' | 'code'>) => [row.name, row.variant, row.code !== row.name ? row.code : undefined].filter(Boolean).join(' · ');
  const open = unsure.filter(match => !answers.has(match.photoId)).length;
  const line = (photo: LibraryDocumentRef, end: React.ReactNode, subtitle?: string) => <li className="flex min-h-12 items-center gap-3 border-b border-hairline py-1.5" key={photo.id}>
    <Thumb className="h-10 w-10 shrink-0" photo={photo} />
    <span className="w-56 shrink-0 min-w-0">
      <span className="block truncate text-primary" title={photo.title}>{photo.title}</span>
      {subtitle ? <span className="block truncate text-[11px] text-muted" title={subtitle}>{subtitle}</span> : null}
    </span>{end}</li>;
  const emptiedLines = (['name', 'code', 'variant', 'note'] as const).map(column => ({ column, products: emptied.filter(entry => entry.column === column).map(({ product }) =>
    rowLabel({ name: product.name, variant: product.variant ?? null, code: product.code ?? null })) })).filter(entry => entry.products.length > 0);
  return <>
    {emptiedLines.length > 0 ? <div data-import-emptied="true" role="status">
      {emptiedLines.map(entry => <p className="text-primary" key={entry.column}>{COPY.emptied(entry.column, entry.products)}</p>)}
      <p>{COPY.emptiedHint}</p>
    </div> : null}
    <div aria-label={COPY.title} className={SEGMENT_TRACK} role="group">{tabs.map(name =>
      <button aria-pressed={activeTab === name} className={BUTTON_SEGMENT} key={name} onClick={() => { setTab(name); setShown(LISTED_AT_A_TIME); }} type="button">{COPY[name]}<span className="numeric text-muted">{counts[name]}</span></button>)}</div>
    {activeTab === 'unsure' ? (unsure.length === 0 ? <p>{COPY.noneUnsure}</p> : <div className="flex items-center justify-between gap-3"><p>{COPY.unsureHint}{open > 0 ? ` ${COPY.leftOut(open)}` : ''}</p>
      <button className={SECONDARY} disabled={open === 0} onClick={() => onAnswers(new Map(unsure.map(match => [match.photoId, answers.get(match.photoId) ?? match.options[0]!.key])))} type="button">{COPY.useBest}</button></div>) : null}
    {activeTab === 'notInThisList' ? <p>{COPY.notInListHint}</p> : null}
    <ul className="max-h-[42vh] overflow-y-auto">
      {activeTab === 'sure' ? sure.slice(0, shown).map(match => line(byId.get(match.photoId)!, <span className="min-w-0 truncate">{label(match.options[0]!.key)}</span>)) : null}
      {activeTab === 'unsure' ? unsure.slice(0, shown).map(match => {
        const current = matchPhotoById.get(match.photoId)?.row;
        const subtitle = current?.saved ? COPY.currentProduct(rowLabel(current)) : undefined;
        return line(byId.get(match.photoId)!, <span className="flex min-w-0 flex-wrap gap-1.5">
          {[...match.options.map(option => option.key), NONE].map(key => <button aria-pressed={answers.get(match.photoId) === key} className={ANSWER} key={key}
            onClick={() => onAnswers(new Map(answers).set(match.photoId, key))} type="button">{answers.get(match.photoId) === key ? <Check aria-hidden="true" className="h-3 w-3 shrink-0" /> : null}<span className="truncate">{key === NONE ? COPY.notOne : label(key)}</span></button>)}</span>, subtitle);
      }) : null}
      {activeTab === 'unmatched' ? unmatched.slice(0, shown).map(photo => line(photo, null)) : null}
      {activeTab === 'absent' ? absent.slice(0, shown).map(product => <li className="border-b border-hairline py-2 text-primary" key={product.key}>{label(product.key)}</li>) : null}
      {activeTab === 'notInThisList' ? notInList.slice(0, shown).map(row => <li className="flex items-center justify-between gap-3 border-b border-hairline py-2" key={row.id}>
        <span className="min-w-0 truncate text-primary">{rowLabel(row)}</span>
        <span className="numeric shrink-0 text-muted">{COPY.photoCount(row.photos.length)}</span>
      </li>) : null}
    </ul>
    {counts[activeTab] > shown ? <button className={SECONDARY} onClick={() => setShown(count => count + LISTED_AT_A_TIME)} type="button">{`Show ${Math.min(LISTED_AT_A_TIME, counts[activeTab] - shown).toString()} More`}</button> : null}
  </>;
}
