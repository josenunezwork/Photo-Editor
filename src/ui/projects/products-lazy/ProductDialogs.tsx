import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ListChecks, Plus, X } from 'lucide-react';
import type { LibraryDocumentRef, LibraryProductShot } from '@/lib/library/types';
import { MAX_SHOTS, PRODUCT_LIMITS, photoShotId, type ProductRow } from '@/lib/library/productSheet';
import { DEFAULT_NAME_PATTERN, NAME_PARTS, planPhotoNames, readSavedRenamePattern, saveRenamePattern, type NamePlan } from '@/lib/library/products-lazy/productNames';
import { editedShots } from '@/lib/library/products-lazy/productShots';
import { csvText } from '@/lib/library/products-lazy/productListTable';
import { saveTextFile } from '@/lib/export/exportFormats';
import { countNoun } from '@/lib/shell/copyFormat';
import { Pencil } from '@/ui/icons/toolIcons';
import { Dialog } from '@/ui/primitives';
import { BUTTON_CHIP, BUTTON_ICON } from '@/ui/primitives/buttonStyles';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_LG, DIALOG_WIDTH_MD } from '@/ui/primitives/dialogLayout';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { SECONDARY } from '@/ui/projects/projectButtonStyles';
import type { MissingProduct } from './missingShots';
import { missingShotsCsv, printMissingShots } from './missingShots';

const FIELD = TEXT_FIELD_CLASS.dialog;

const SHOTS = {
  title: 'Shot List', body: 'The photos every product in this project should have.', add: 'Add Shot', save: 'Save', cancel: 'Cancel', placeholder: 'Shot name',
  remove: (label: string) => `Remove ${label || 'this shot'}`, up: (label: string) => `Move ${label} up`, down: (label: string) => `Move ${label} down`,
  used: (count: number) => countNoun(count, 'photo'),
  lost: (count: number) => `${countNoun(count, 'photo')} will have no shot. The photos stay.`,
} as const;

export function ShotListDialog({ shots, documents, onClose, onSave }: {
  shots: readonly LibraryProductShot[]; documents: readonly LibraryDocumentRef[]; onClose: () => void; onSave: (shots: readonly LibraryProductShot[]) => void;
}) {
  const [entries, setEntries] = useState<readonly { key: number; id: string | null; label: string }[]>(() => shots.map((shot, key) => ({ key, ...shot })));
  const used = useMemo(() => {
    const counts = new Map<string, number>();
    for (const photo of documents) { const id = photoShotId(photo, shots); if (id) counts.set(id, (counts.get(id) ?? 0) + 1); }
    return counts;
  }, [documents, shots]);
  // Ids still stored on photos count as taken, so an old shot's photos never turn up under a new one.
  const next = editedShots(entries, [...shots.map(shot => shot.id), ...documents.flatMap(photo => (typeof photo.shot === 'string' ? [photo.shot] : []))]);
  const lost = [...used].reduce((sum, [id, count]) => (next.some(shot => shot.id === id) ? sum : sum + count), 0);
  const move = (index: number, by: number) => setEntries(list => { const copy = [...list]; const [entry] = copy.splice(index, 1); copy.splice(index + by, 0, entry!); return copy; });
  return <Dialog open icon={ListChecks} title={SHOTS.title} onOpenChange={open => { if (!open) onClose(); }} footer={<>
    <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{SHOTS.cancel}</button>
    <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={next.length === 0} onClick={() => onSave(next)} type="button">{SHOTS.save}</button></>}>
    <div className="space-y-3 text-[12px] text-secondary">
      <p>{SHOTS.body}</p>
      <ol className="space-y-1.5">{entries.map((entry, index) => <li className="flex items-center gap-1.5" key={entry.key}>
        <span className="numeric w-4 shrink-0 text-right text-[11px] text-muted">{index + 1}</span>
        <input aria-label={`${SHOTS.placeholder} ${(index + 1).toString()}`} autoFocus={entry.id === null && index === entries.length - 1} className={FIELD} maxLength={PRODUCT_LIMITS.shotLabel} placeholder={SHOTS.placeholder} value={entry.label}
          onChange={event => { const label = event.currentTarget.value; setEntries(list => list.map(row => (row.key === entry.key ? { ...row, label } : row))); }} />
        <span className="numeric w-20 shrink-0 text-right text-[11px] text-muted">{entry.id && used.has(entry.id) ? SHOTS.used(used.get(entry.id)!) : ''}</span>
        <button aria-label={SHOTS.up(entry.label)} className={BUTTON_ICON} disabled={index === 0} onClick={() => move(index, -1)} type="button"><ArrowUp aria-hidden="true" className="h-3.5 w-3.5" /></button>
        <button aria-label={SHOTS.down(entry.label)} className={BUTTON_ICON} disabled={index === entries.length - 1} onClick={() => move(index, 1)} type="button"><ArrowDown aria-hidden="true" className="h-3.5 w-3.5" /></button>
        <button aria-label={SHOTS.remove(entry.label)} className={BUTTON_ICON} onClick={() => setEntries(list => list.filter(row => row.key !== entry.key))} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button>
      </li>)}</ol>
      <button className={SECONDARY} disabled={entries.length >= MAX_SHOTS} onClick={() => setEntries(list => [...list, { key: Math.max(-1, ...list.map(row => row.key)) + 1, id: null, label: '' }])} type="button"><Plus aria-hidden="true" className="h-3.5 w-3.5" />{SHOTS.add}</button>
      {lost > 0 ? <p role="status">{SHOTS.lost(lost)}</p> : null}
    </div>
  </Dialog>;
}

const RENAME = {
  title: 'Rename Photos', pattern: 'Name pattern', add: 'Add:', parts: { code: 'Code', name: 'Name', variant: 'Color', shot: 'Shot', n: 'Number' }, cancel: 'Cancel',
  save: (count: number) => (count === 0 ? 'Rename' : `Rename ${countNoun(count, 'Photo')}`),
  scope: (photos: number, products: number) => `${countNoun(photos, 'photo')} in ${countNoun(products, 'product')}. Files on disk keep their names.`,
  before: 'Now', after: 'New name', clash: (count: number) => `${countNoun(count, 'new name')} would be used twice.`, number: 'Add a Number',
  skipped: (count: number, part: string) => `${countNoun(count, 'photo')} ${count === 1 ? 'is' : 'are'} left out: the product has no ${part}.`,
  guessed: (count: number) => `${countNoun(count, 'photo')} ${count === 1 ? 'has' : 'have'} only a guessed shot, so ${count === 1 ? 'its name leaves' : 'their names leave'} it out.`, useGuesses: 'Use These Shots',
  same: 'These photos already have these names.', more: (count: number) => `and ${count.toString()} more`,
} as const;
const PREVIEW_ROWS = 80;

export function ProductRenameDialog({ rows, documents, shots, guesses, onUseGuesses, onClose, onSave }: {
  rows: readonly ProductRow[]; documents: readonly LibraryDocumentRef[]; shots: readonly LibraryProductShot[]; 
  /** Shots only guessed from the names this is about to replace. */
  guesses: ReadonlyMap<string, string>; onUseGuesses: () => void; onClose: () => void; onSave: (plan: NamePlan) => void;
}) {
  const [pattern, setPattern] = useState(() => readSavedRenamePattern() ?? (rows.some(row => row.code) ? DEFAULT_NAME_PATTERN : '{name}_{shot}_{n}'));
  const plan = useMemo(() => planPhotoNames(rows, documents, shots, pattern), [documents, pattern, rows, shots]);
  // The names that clash come first: they are what stops the rename.
  const listed = useMemo(() => [...plan.changes].sort((a, b) => Number(plan.clashes.has(b.after)) - Number(plan.clashes.has(a.after))), [plan]);
  const blocked = plan.changes.length === 0 || plan.clashes.size > 0;
  const missing = plan.skipped[0]?.part;
  const guessed = pattern.includes('{shot}') ? rows.reduce((sum, row) => sum + row.photos.filter(photo => guesses.has(photo.id)).length, 0) : 0;
  return <Dialog open icon={Pencil} surfaceWidthClass={DIALOG_WIDTH_LG} title={RENAME.title} onOpenChange={open => { if (!open) onClose(); }} footer={<>
    <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{RENAME.cancel}</button>
    <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={blocked} onClick={() => { saveRenamePattern(pattern); onSave(plan); }} type="button">{RENAME.save(plan.changes.length)}</button></>}>
    <div className="space-y-3 text-[12px] text-secondary">
      <label className="block text-primary">{RENAME.pattern}
        <input autoFocus className={`${FIELD} mt-1`} maxLength={200} onChange={event => setPattern(event.currentTarget.value)} value={pattern} /></label>
      <div className="flex flex-wrap items-center gap-1.5">{RENAME.add}{NAME_PARTS.map(part =>
        <button className={BUTTON_CHIP} key={part} onClick={() => setPattern(text => `${text}${text === '' || /[\s_-]$/u.test(text) ? '' : '_'}{${part}}`)} type="button">{RENAME.parts[part]}</button>)}</div>
      <p>{RENAME.scope(rows.reduce((sum, row) => sum + row.photos.length, 0), rows.filter(row => row.photos.length > 0).length)}</p>
      {plan.clashes.size > 0 ? <p className="flex items-center gap-2 text-ai-error-raised" role="alert">{RENAME.clash(plan.clashes.size)}
        {pattern.includes('{n}') ? null : <button className={SECONDARY} onClick={() => setPattern(text => `${text}_{n}`)} type="button">{RENAME.number}</button>}</p> : null}
      {guessed > 0 ? <p className="flex items-center gap-2" role="status">{RENAME.guessed(guessed)}<button className={SECONDARY} onClick={onUseGuesses} type="button">{RENAME.useGuesses}</button></p> : null}
      {missing ? <p role="status">{RENAME.skipped(plan.skipped.length, RENAME.parts[missing].toLowerCase())}</p> : null}
      {plan.changes.length === 0 && plan.unchanged > 0 ? <p role="status">{RENAME.same}</p> : null}
      {listed.length > 0 ? <div className="max-h-[38vh] overflow-y-auto rounded-panel border border-hairline">
        <table className="w-full table-fixed text-left"><thead className="sticky top-0 bg-elevated text-[11px] text-muted"><tr><th className="px-3 py-1.5 font-medium">{RENAME.before}</th><th className="px-3 py-1.5 font-medium">{RENAME.after}</th></tr></thead>
          <tbody>{listed.slice(0, PREVIEW_ROWS).map(change => <tr className="border-t border-hairline" key={change.id}>
            <td className="truncate px-3 py-1.5" title={change.before}>{change.before}</td>
            <td className={`truncate px-3 py-1.5 ${plan.clashes.has(change.after) ? 'text-ai-error-raised' : 'text-primary'}`} title={change.after}>{change.after}</td></tr>)}</tbody></table>
        {listed.length > PREVIEW_ROWS ? <p className="border-t border-hairline px-3 py-1.5 text-[11px] text-muted">{RENAME.more(listed.length - PREVIEW_ROWS)}</p> : null}
      </div> : null}
    </div>
  </Dialog>;
}

const MISSING = {
  title: 'Missing Shots', body: (shots: number, products: number) => `${countNoun(shots, 'shot')} to take for ${countNoun(products, 'product')}.`,
  save: 'Save as CSV', print: 'Print…', close: 'Close', printFailed: 'Couldn’t open the print window here. Save the list as CSV instead.',
} as const;

export function MissingShotsDialog({ projectName, fileBase, missing, onClose, onSaved }: {
  projectName: string; fileBase: string; missing: readonly MissingProduct[]; onClose: () => void; onSaved: (fileName: string) => void;
}) {
  const [failed, setFailed] = useState(false);
  const total = missing.reduce((sum, product) => sum + product.shots.length, 0);
  return <Dialog open icon={ListChecks} surfaceWidthClass={DIALOG_WIDTH_MD} title={MISSING.title} subtitle={MISSING.body(total, missing.length)} onOpenChange={open => { if (!open) onClose(); }} footer={<>
    <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{MISSING.close}</button>
    <button className={SECONDARY} onClick={() => { const name = `${fileBase}-missing-shots.csv`; saveTextFile(name, csvText(missingShotsCsv(missing)), 'text/csv;charset=utf-8'); onSaved(name); }} type="button">{MISSING.save}</button>
    <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => setFailed(!printMissingShots(projectName, missing))} type="button">{MISSING.print}</button></>}>
    {failed ? <p className="mb-2 text-[12px] text-secondary" role="alert">{MISSING.printFailed}</p> : null}
    <ul className="max-h-[50vh] divide-y divide-hairline overflow-y-auto text-[12px]">{missing.map(product => <li className="flex items-baseline gap-3 py-2" key={product.id}>
      <span className="min-w-0 flex-1 truncate text-primary" title={product.name}>{product.name}{product.code ? <span className="ml-2 text-muted">{product.code}</span> : null}</span>
      <span className="shrink-0 text-secondary">{product.shots.join(', ')}</span></li>)}</ul>
  </Dialog>;
}
