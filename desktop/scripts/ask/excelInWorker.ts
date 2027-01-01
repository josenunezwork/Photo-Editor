/** Runs in the thread that excelReading.ts starts for one Excel file. */
import { parentPort, workerData } from 'node:worker_threads';

import { csvText, excelTable, NOT_WHOLE, UnreadTable } from './excelTable';
import type { ExcelAsked, ExcelRead } from './excelReading';

function read({ bytes, locale }: ExcelAsked): ExcelRead {
  try {
    const { notes, rows, sheet, without } = excelTable(bytes, locale);
    return { csv: csvText(rows), sheet, rows: rows.length, columns: rows[0]!.length, without, notes };
  } catch (error) { return { why: error instanceof UnreadTable ? error.message : NOT_WHOLE }; }
}
parentPort!.postMessage(read(workerData as ExcelAsked));
