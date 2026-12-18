import { useId, useMemo, useState } from 'react';
import { Download } from 'lucide-react';

import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import { ExportNameList } from './ExportGapLines';
import { EXPORT_RECORD_COPY as COPY } from './exportRecordCopy';

export interface ExportRecordSheetProps {
  readonly open: boolean;
  readonly at: number;
  readonly destination: 'downloads' | 'folder' | 'zip';
  readonly outcome: 'completed' | 'stopped' | 'unconfirmed';
  /** Files the export set out to write. */
  readonly asked: number;
  /** Files handed over whose row could not be recorded: counted, and absent from `files`. */
  readonly unhashed: number;
  /**
   * One row per file handed over; `photoName` is the photo's name now, or null once it has left the project. A
   * `fileName` the record kept only as a digest is shown as "(name not kept)", never as the digest.
   */
  readonly files: readonly { readonly fileName: string; readonly photoName: string | null }[];
  /** Names of the project's photos with no file in that export. */
  readonly notInIt: readonly string[];
  readonly onClose: () => void;
}

/**
 * How the record marks a file name it kept only as a digest (`EXPORT_FILE_NAME_DIGEST_PREFIX`, held equal by this
 * sheet's test; written here so the sheet imports no library module).
 */
export const FILE_NAME_DIGEST_PREFIX = 'sha256:';

/** Rows drawn at once; the rest are counted, and Find reaches them. */
const ROW_LIMIT = 200;
/** The list scrolls at about this many rows, which is when looking for one name by eye stops working. */
const FIND_FROM_ROWS = 13;
const NAME_ORDER = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const FIELD_CLASS =
  'focus-ring min-h-8 w-full rounded border-0 bg-control-fill px-2.5 text-[13px] text-primary transition-colors duration-150 ease-pro placeholder:text-muted hover:bg-control-fill-hover';
const META_CLASS = 'text-[11px] leading-4 text-muted';
const CALLOUT_CLASS = 'rounded-floating bg-warn-surface px-3 py-2 text-[11px] leading-4 text-primary';
const SHOW_CLASS =
  'focus-ring rounded px-1 text-[11px] font-medium text-primary underline underline-offset-2 transition-colors duration-150 ease-pro hover:text-secondary';
const CELL_CLASS = 'px-2.5 py-1 align-top [overflow-wrap:anywhere]';

/**
 * What the last export sent out, file by file, read from this device's record. It takes plain props and reads no
 * store, so it can only show what its opener handed it; it offers no way to copy or save the list, because the names
 * are kept on this device and nowhere else.
 */
export function ExportRecordSheet({
  open, at, destination, outcome, asked, unhashed, files, notInIt, onClose,
}: ExportRecordSheetProps): JSX.Element | null {
  const id = useId();
  const [query, setQuery] = useState('');
  const [notInItShown, setNotInItShown] = useState(false);
  const sorted = useMemo(
    () => files.map(row => row.fileName.startsWith(FILE_NAME_DIGEST_PREFIX) ? { ...row, fileName: COPY.nameNotKept } : row)
      .sort((left, right) => NAME_ORDER.compare(left.fileName, right.fileName)
        || (left.fileName < right.fileName ? -1 : left.fileName > right.fileName ? 1 : 0)),
    [files],
  );
  const needle = query.trim().toLowerCase();
  const matching = useMemo(
    () => needle ? sorted.filter(row => row.fileName.toLowerCase().includes(needle)
      || (row.photoName ?? COPY.gone).toLowerCase().includes(needle)) : sorted,
    [needle, sorted],
  );
  const shown = matching.slice(0, ROW_LIMIT);
  const more = matching.length - shown.length;
  // Every file handed over counts, including the ones whose row is missing from the list.
  const written = files.length + Math.max(0, unhashed);

  return (
    <Dialog
      footer={<button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={onClose} type="button">{COPY.done}</button>}
      icon={Download}
      onOpenChange={(next) => { if (!next) onClose(); }}
      open={open}
      subtitle={COPY.summary(written, COPY.destinations[destination])}
      surfaceWidthClass="w-[min(640px,calc(100vw-2rem))]"
      title={COPY.title(COPY.when(at))}
      tone="tool"
    >
      <div className="grid gap-3 text-[12px] text-primary" data-export-record-sheet="true">
        {outcome === 'stopped' ? <p className={CALLOUT_CLASS}>{COPY.stopped(written, asked)}</p> : null}
        {outcome === 'unconfirmed' ? <p className={CALLOUT_CLASS}>{COPY.unconfirmed}</p> : null}
        {unhashed > 0 ? <p className={CALLOUT_CLASS}>{COPY.unhashed(unhashed)}</p> : null}
        {sorted.length >= FIND_FROM_ROWS ? (
          <input aria-label={COPY.find} className={FIELD_CLASS} onChange={event => setQuery(event.target.value)}
            placeholder={COPY.find} type="search" value={query} />
        ) : null}
        {shown.length > 0 ? (
          <div aria-label={COPY.listLabel} className="focus-ring max-h-[40vh] overflow-y-auto rounded bg-inset" role="region" tabIndex={0}>
            <table className="w-full table-fixed border-collapse text-left">
              <thead>
                <tr>
                  <th className={`sticky top-0 bg-inset ${CELL_CLASS} ${META_CLASS} font-medium`} scope="col">{COPY.columns.file}</th>
                  <th className={`sticky top-0 bg-inset ${CELL_CLASS} ${META_CLASS} font-medium`} scope="col">{COPY.columns.photo}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row, index) => (
                  <tr key={`${index.toString()}:${row.fileName}`}>
                    <td className={`${CELL_CLASS} text-primary`}>{row.fileName}</td>
                    <td className={`${CELL_CLASS} ${row.photoName === null ? 'text-muted' : 'text-secondary'}`}>{row.photoName ?? COPY.gone}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : needle ? <p className={META_CLASS} role="status">{COPY.noMatch}</p> : null}
        {more > 0 ? <p className={META_CLASS}>{COPY.more(more)}</p> : null}
        {notInIt.length > 0 ? (
          <div className="grid gap-1.5 text-[11px] leading-4 text-secondary" data-export-record-not-in-it="true">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
              <span className="text-primary" id={`${id}-not-in-it`}>{COPY.notInIt(notInIt.length)}</span>
              <button aria-controls={`${id}-not-in-it-names`} aria-describedby={`${id}-not-in-it`} aria-expanded={notInItShown}
                className={SHOW_CLASS} onClick={() => setNotInItShown(shownNow => !shownNow)} type="button">
                {notInItShown ? COPY.hide : COPY.show}
              </button>
            </p>
            {notInItShown ? (
              <div id={`${id}-not-in-it-names`}><ExportNameList label={COPY.notInIt(notInIt.length)} names={notInIt} /></div>
            ) : null}
          </div>
        ) : null}
        <p className={META_CLASS}>{COPY.deviceOnly}</p>
      </div>
    </Dialog>
  );
}

export default ExportRecordSheet;
