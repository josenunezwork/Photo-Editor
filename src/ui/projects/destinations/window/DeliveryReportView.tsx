import { useState } from 'react';
import { Check, CircleAlert, Clock, MinusCircle } from 'lucide-react';

import { downloadBlob } from '@/lib/export/exportFormats';
import { sanitizeBatchExportStem } from '@/lib/library/batchExportNames';
import { countOutcome, deliveryReportCsv, deliveryReportText, type ReportOutcome, type ReportSection, type ReportWords } from '@/lib/library/deliverables/deliveryReport';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { exactTimeText } from '@/lib/shell/timeFormat';
import { BUTTON_GHOST, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { DELIVERABLES_COPY } from '@/ui/projects/destinations/deliverablesCopy';
import type { ShownDeliveryReport } from '@/ui/projects/destinations/deliveryReports';
import { ShopListDialog } from './ShopListDialog';
import { SHOP_LIST_COPY } from './shopListCopy';

const COPY = DELIVERABLES_COPY.report;
const WORDS: ReportWords = { title: COPY.of, when: at => exactTimeText(at), where: COPY.where, outcome: COPY.outcome, columns: COPY.columns };
const ICONS = { exported: Check, problem: CircleAlert, 'not-reached': Clock, 'left-out': MinusCircle } satisfies Record<ReportOutcome, unknown>;
const TONES: Record<ReportOutcome, string> = { exported: 'text-success', problem: 'text-warn', 'not-reached': 'text-warn', 'left-out': 'text-muted' };
const OPEN_ROWS = 6;

export function saveDeliveryReport(report: ShownDeliveryReport, kind: 'csv' | 'txt'): void {
  const text = kind === 'csv' ? '\uFEFF' + deliveryReportCsv(report, WORDS) : deliveryReportText(report, WORDS);
  downloadBlob(new Blob([text], { type: kind === 'csv' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8' }),
    COPY.fileName(sanitizeBatchExportStem(report.projectName) || 'Project', kind));
}

function Outcome({ section, outcome }: { section: ReportSection; outcome: ReportOutcome }) {
  const [all, setAll] = useState(false);
  const rows = section.rows.filter(row => row.outcome === outcome);
  if (rows.length === 0) return null;
  const Icon = ICONS[outcome];
  const visible = all ? rows : rows.slice(0, OPEN_ROWS);
  return <div className="mt-2">
    <p className="flex items-center gap-1.5 text-[12px] font-medium text-primary"><Icon aria-hidden="true" className={'h-3.5 w-3.5 ' + TONES[outcome]} />
      {COPY.outcome[outcome]} <span className="font-normal tabular-nums text-secondary">{rows.length.toLocaleString('en-US')}</span></p>
    <ul className="mt-1 pl-5 text-[12px] leading-5 text-secondary">
      {visible.map((row, index) => <li key={index} className="flex min-w-0 gap-3">
        <span className="min-w-0 flex-1 truncate" title={row.photo}>{row.photo}</span>
        <span className="min-w-0 flex-1 truncate" title={row.file ?? row.reason}>{[row.file, row.reason].filter(Boolean).join(' · ')}</span>
      </li>)}
    </ul>
    {rows.length > visible.length ? <button type="button" className={BUTTON_GHOST + ' ml-2'} onClick={() => setAll(true)}>
      {DELIVERABLES_COPY.showMore(rows.length - visible.length)}</button> : null}
  </div>;
}

function OverCap({ section }: { section: ReportSection }) {
  const rows = section.rows.filter(row => row.outcome === 'exported' && row.overCap);
  if (rows.length === 0) return null;
  return <div className="mt-2 rounded-panel bg-warn-surface px-3 py-2" data-delivery-report-over-cap={rows.length}>
    <p className="flex items-center gap-1.5 text-[12px] font-medium text-primary"><CircleAlert aria-hidden="true" className="h-3.5 w-3.5 text-warn" />
      {COPY.overCapHeading(rows.length, section.maxFileKb)}</p>
    <ul className="mt-1 pl-5 text-[12px] leading-5 text-secondary">
      {rows.map((row, index) => <li key={index} className="flex min-w-0 gap-3">
        <span className="min-w-0 flex-1 truncate" title={row.photo}>{row.photo}</span>
        {row.file ? <span className="min-w-0 flex-1 truncate" title={row.file}>{row.file}</span> : null}
      </li>)}
    </ul>
  </div>;
}

export function DeliveryReportView({ report, documents }: { report: ShownDeliveryReport; documents: readonly LibraryDocumentRef[] }) {
  const [listing, setListing] = useState<ReportSection | null>(null);
  return <div className="h-full overflow-y-auto pr-1" data-delivery-report="true">
    <div className="flex items-start gap-3">
      <p className="min-w-0 flex-1 text-[12px] leading-5 text-secondary">{exactTimeText(report.at)}. {COPY.memory}</p>
      <button type="button" className={BUTTON_SECONDARY} onClick={() => saveDeliveryReport(report, 'csv')}>{COPY.saveCsv}</button>
      <button type="button" className={BUTTON_SECONDARY} onClick={() => saveDeliveryReport(report, 'txt')}>{COPY.saveText}</button>
    </div>
    {report.unnoted ? <p role="alert" className="mt-2 rounded-panel bg-warn-surface px-3 py-2 text-[12px] text-primary">{COPY.unnoted}</p> : null}
    {report.sections.map(section => <section key={section.destinationId} className="mt-3 border-t border-hairline pt-3">
      <div className="flex items-center gap-3"><h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-primary">{section.name}</h3>
        {countOutcome(section, 'exported') > 0 ? <button type="button" className={BUTTON_SECONDARY} onClick={() => setListing(section)}>{SHOP_LIST_COPY.open}</button> : null}</div>
      <p className="text-[12px] leading-5 text-secondary">{COPY.where(countOutcome(section, 'exported'), report.via, report.folderName)}{section.note ? ` ${section.note}` : ''}</p>
      {(['problem', 'not-reached'] as const).map(outcome => <Outcome key={outcome} section={section} outcome={outcome} />)}
      <OverCap section={section} />
      {(['exported', 'left-out'] as const).map(outcome => <Outcome key={outcome} section={section} outcome={outcome} />)}
    </section>)}
    {listing ? <ShopListDialog section={listing} projectName={report.projectName} documents={documents} onClose={() => setListing(null)} /> : null}
  </div>;
}
