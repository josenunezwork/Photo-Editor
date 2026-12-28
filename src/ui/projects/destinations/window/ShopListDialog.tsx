/** A product list for the shop from one destination's exported files. The list a person opens is read here and not kept. */
import { useMemo, useRef, useState } from 'react';

import { downloadBlob } from '@/lib/export/exportFormats';
import { sanitizeBatchExportStem } from '@/lib/library/batchExportNames';
import type { ReportSection } from '@/lib/library/deliverables/deliveryReport';
import {
  pictureAddressStart, readShopTable, shopListFromPhotos, shopListFromTable, type ShopListPhoto, type ShopTable,
} from '@/lib/library/deliverables/shopList';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { FileSpreadsheet } from '@/ui/icons/moreIcons';
import { BUTTON_GHOST, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_LG } from '@/ui/primitives/dialogLayout';
import { TextField } from '@/ui/primitives/TextField';
import { SHOP_LIST_COPY as COPY } from './shopListCopy';

const MAX_LIST_BYTES = 32 * 1024 * 1024;
const HEADING = 'text-[13px] font-semibold text-primary';
const HELP = 'mt-0.5 text-[12px] leading-5 text-secondary';

export function ShopListDialog({ section, projectName, documents, onClose }: {
  section: ReportSection; projectName: string; documents: readonly LibraryDocumentRef[]; onClose: () => void;
}) {
  const [list, setList] = useState<{ readonly name: string; readonly table: ShopTable } | null>(null);
  const [problem, setProblem] = useState<keyof typeof COPY.list.problems | null>(null);
  const [address, setAddress] = useState('');
  const [titleAsAltText, setTitleAsAltText] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const { photos, notExported } = useMemo(() => {
    const byId = new Map(documents.map(ref => [ref.id, ref]));
    const found: ShopListPhoto[] = [], missing: { photo: string; reason: string }[] = [];
    for (const row of section.rows) {
      const ref = row.photoId === undefined ? undefined : byId.get(row.photoId);
      if (row.outcome !== 'exported' || !row.file) missing.push({ photo: row.photo, reason: row.reason ?? '' });
      else if (!ref) missing.push({ photo: row.photo, reason: COPY.why.gone });
      else {
        const { sku, handle, title, imagePosition } = ref.product ?? {};
        found.push({
          title: ref.title, file: row.file.slice(row.file.lastIndexOf('/') + 1), ...(sku ? { sku } : {}), ...(handle ? { handle } : {}),
          ...(title ? { productTitle: title } : {}), ...(imagePosition === undefined ? {} : { imagePosition }),
        });
      }
    }
    return { photos: found, notExported: missing };
  }, [documents, section]);

  const start = pictureAddressStart(address);
  const typed = address.trim() !== '';
  const addressStart = start?.start ?? null;
  const known = start !== null && start.file !== null && photos.some(photo => photo.file.normalize('NFC') === start.file?.normalize('NFC'));
  const made = useMemo(() => {
    const options = { addressStart, titleAsAltText };
    return list ? shopListFromTable(list.table, photos, options) : shopListFromPhotos(photos, options);
  }, [addressStart, list, photos, titleAsAltText]);
  const count = made.replaced + made.added;
  const leftOut = [...notExported, ...made.unplaced.map(({ photo, why }) => ({ photo: photo.title, reason: COPY.why[why] }))];

  const open = async (file: File) => {
    if (file.size > MAX_LIST_BYTES) { setProblem('too-big'); return; }
    try {
      const { decodeListBytes } = await import('@/lib/library/products-lazy/productListTable');
      const table = readShopTable(decodeListBytes(new Uint8Array(await file.arrayBuffer())));
      if (typeof table === 'string') { setProblem(table); return; }
      setProblem(null);
      setList({ name: file.name, table });
    } catch { setProblem('unreadable'); }
  };
  // UTF-8 without a mark: some importers read the mark as part of the first column's name.
  const save = () => downloadBlob(new Blob([made.csv], { type: 'text/csv;charset=utf-8' }), COPY.fileName(sanitizeBatchExportStem(projectName) || 'Project'));

  return <Dialog open icon={FileSpreadsheet} title={COPY.title} subtitle={COPY.subtitle(section.name, photos.length)} surfaceWidthClass={DIALOG_WIDTH_LG}
    onOpenChange={next => { if (!next) onClose(); }} footer={<div className="flex w-full items-center justify-end gap-2">
      <p role="status" className="min-w-0 flex-1 text-[12px] text-secondary">{COPY.result(count, made.products)}{list && count > 0 ? ` · ${COPY.split(made.replaced, made.added)}` : ''}</p>
      <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose}>{COPY.close}</button>
      <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={count === 0 || (typed && start === null)} onClick={save}>{COPY.save}</button>
    </div>}>
    <div className="max-h-[calc(100vh-216px)] space-y-4 overflow-y-auto pr-1" data-shop-list="true">
      <p className="text-[12px] leading-5 text-secondary">{COPY.intro}</p>
      <section>
        <h3 className={HEADING}>{COPY.list.heading}</h3>
        <p className={HELP}>{COPY.list.help}{list ? '' : ` ${COPY.list.without}`}</p>
        <div className="mt-2 flex items-center gap-2">
          <button type="button" className={BUTTON_SECONDARY} onClick={() => fileRef.current?.click()}>{list ? COPY.list.change : COPY.list.choose}</button>
          {list ? <><span className="min-w-0 truncate text-[12px] text-primary" title={list.name}>{list.name}</span>
            <button type="button" className={BUTTON_GHOST} onClick={() => setList(null)}>{COPY.list.remove}</button></> : null}
        </div>
        <input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" className="hidden" data-shop-list-file="true"
          onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void open(file); }} />
        {problem ? <p role="alert" className="mt-2 text-[12px] leading-5 text-primary">{COPY.list.problems[problem]}</p> : null}
      </section>
      <section>
        <h3 className={HEADING}>{COPY.address.heading}</h3>
        <p className={HELP + ' mb-2'}>{COPY.address.help}</p>
        <TextField label={COPY.address.label} value={address} placeholder={COPY.address.placeholder} spellCheck={false} autoComplete="off" inputMode="url"
          onChange={event => setAddress(event.currentTarget.value)} error={typed && start === null ? COPY.address.invalid : undefined}
          note={start === null || start.file === null ? typed ? undefined : COPY.address.empty : known ? COPY.address.found(start.file) : COPY.address.otherName(start.file)} />
      </section>
      <Checkbox checked={titleAsAltText} label={COPY.titleAsAlt} onChange={event => setTitleAsAltText(event.currentTarget.checked)} />
      {leftOut.length > 0 ? <section data-shop-list-left-out="true">
        <h3 className={HEADING}>{COPY.leftOut(leftOut.length)}</h3>
        {section.note ? <p className={HELP}>{section.note}</p> : null}
        {list ? <p className={HELP}>{COPY.oldStays}</p> : null}
        <ul className="mt-1 max-h-40 overflow-y-auto text-[12px] leading-5 text-secondary">{leftOut.map((row, index) => <li key={index} className="flex min-w-0 gap-3">
          <span className="w-[38%] shrink-0 truncate text-primary" title={row.photo}>{row.photo}</span><span className="min-w-0 flex-1">{row.reason}</span></li>)}</ul>
      </section> : section.note ? <p className="text-[12px] leading-5 text-secondary">{section.note}</p> : null}
    </div>
  </Dialog>;
}
