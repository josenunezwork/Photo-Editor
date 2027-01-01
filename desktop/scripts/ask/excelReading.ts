/** Reads an Excel file in a thread of its own, with a limit on its time and memory, so that a Stop ends it at once whatever the file does. */
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

import { MOST_EXCEL, NOT_WHOLE, TOO_LARGE } from './excelTable';

export interface ExcelAsked { readonly bytes: Uint8Array; readonly locale: string }
export type ExcelRead = { readonly csv: string; readonly sheet: string; readonly rows: number; readonly columns: number; readonly without: readonly string[]; readonly notes: readonly string[] } | { readonly why: string };

/** Of the thread's own memory, in MB. What is unpacked lies beside it and has its own limit (excelTable.ts). */
const MOST_MS = 20_000, MOST_MB = 512, ROOT = join(import.meta.dirname, '../../..');
let code: Promise<string> | null = null;
const workerCode = (): Promise<string> => code ??= (async () => {
  const { build } = createRequire(join(ROOT, 'desktop/package.json'))('esbuild') as typeof import('esbuild');
  const made = await build({ entryPoints: [join(import.meta.dirname, 'excelInWorker.ts')], bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'silent', absWorkingDir: ROOT });
  return made.outputFiles[0]!.text;
})();

/** `bytes` are given away. */
export async function readExcel(bytes: Uint8Array<ArrayBuffer>, signal: AbortSignal, { locale = Intl.DateTimeFormat().resolvedOptions().locale, mostMs = MOST_MS } = {}): Promise<ExcelRead> {
  if (bytes.length > MOST_EXCEL) return { why: 'It is larger than 50 MB. Put the list alone into a file of its own.' };
  const worker = new Worker(await workerCode(), { eval: true, env: {}, execArgv: [], workerData: { bytes, locale } satisfies ExcelAsked, transferList: [bytes.buffer], resourceLimits: { maxOldGenerationSizeMb: MOST_MB } });
  let timer: ReturnType<typeof setTimeout> | undefined, stop = (): void => undefined;
  try {
    return await new Promise<ExcelRead>((done, fail) => {
      stop = () => { fail(signal.reason as Error); };
      signal.addEventListener('abort', stop, { once: true });
      if (signal.aborted) stop();
      timer = setTimeout(() => { done({ why: 'It took too long to read, so it was stopped. Put the rows that are needed into a file of their own.' }); }, mostMs);
      worker.once('message', (read: ExcelRead) => { done(read); });
      worker.once('error', (error: NodeJS.ErrnoException) => { done({ why: error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? TOO_LARGE : NOT_WHOLE }); });
      worker.once('exit', () => { done({ why: NOT_WHOLE }); });
    });
  } finally { clearTimeout(timer); signal.removeEventListener('abort', stop); await worker.terminate(); }
}
