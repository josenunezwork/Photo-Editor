/**
 * What one run did, photo by photo, for the report a person can read and save. Kept in memory for the page's visit;
 * file names and reasons are never stored.
 */
import { quoteCsvCell } from '@/lib/library/batchExportSettings';
import { arrowText } from '@/lib/shell/copyFormat';
import type { DeliveryVia } from './deliveryState';

export type ReportOutcome = 'exported' | 'problem' | 'not-reached' | 'left-out';

export interface ReportRow {
  readonly photo: string;
  /** For a list made from the report later: the exported photo in the project. */
  readonly photoId?: string;
  readonly outcome: ReportOutcome;
  /** The written file name, with its folder when the run made one per destination. */
  readonly file?: string;
  readonly reason?: string;
  /** True when exported despite exceeding the destination's file-size limit. */
  readonly overCap?: true;
}

export interface ReportSection {
  readonly destinationId: string;
  readonly name: string;
  readonly recipe: string;
  /** The destination's file-size limit in KB when active (non-PNG), for over-limit summaries. */
  readonly maxFileKb?: number;
  /** One more line about the section, such as how many photos were already up to date. */
  readonly note?: string;
  readonly rows: readonly ReportRow[];
}

export interface DeliveryReport {
  readonly projectName: string;
  readonly at: number;
  readonly via: DeliveryVia;
  readonly folderName?: string;
  readonly sections: readonly ReportSection[];
}

export interface ReportWords {
  readonly title: (projectName: string) => string;
  readonly when: (at: number) => string;
  /** Where the files went, in the words exports already use for a folder, a ZIP or downloads. */
  readonly where: (count: number, via: DeliveryVia, folderName?: string) => string;
  readonly outcome: Readonly<Record<ReportOutcome, string>>;
  readonly columns: readonly [destination: string, photo: string, outcome: string, file: string, reason: string];
}

export function countOutcome(section: ReportSection, outcome: ReportOutcome): number {
  return section.rows.reduce((sum, row) => sum + (row.outcome === outcome ? 1 : 0), 0);
}

export function deliveryReportCsv(report: DeliveryReport, words: ReportWords): string {
  const rows = report.sections.flatMap(section => section.rows.map(row =>
    [section.name, row.photo, words.outcome[row.outcome], row.file ?? '', row.reason ?? '']));
  return [words.columns, ...rows].map(row => row.map(quoteCsvCell).join(',')).join('\r\n') + '\r\n';
}

export function deliveryReportText(report: DeliveryReport, words: ReportWords): string {
  const lines = [words.title(report.projectName), words.when(report.at)];
  for (const section of report.sections) {
    lines.push('', `${section.name} (${section.recipe})`, words.where(countOutcome(section, 'exported'), report.via, report.folderName),
      ...(section.note ? [section.note] : []));
    for (const outcome of ['exported', 'problem', 'not-reached', 'left-out'] as const) {
      const rows = section.rows.filter(row => row.outcome === outcome);
      if (rows.length === 0) continue;
      lines.push('', `${words.outcome[outcome]}: ${rows.length.toString()}`);
      for (const row of rows) lines.push(`  ${row.file ? arrowText(row.photo, row.file) : row.photo}${row.reason ? ` - ${row.reason}` : ''}`);
    }
  }
  return lines.join('\n') + '\n';
}
