import { rm, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { batchLock, batchRead } from './batchJournal';
import { hash } from './identity';
import { runMethodFiles, type MethodRunOptions, type MethodRunRow } from './methodRun';
import { runSecondOutline, SECOND_OUTLINE_FOLDER, SECOND_OUTLINE_NOTE, secondOutlineLine, secondOutlineModels, type SecondOutlineModel } from './secondOutline';
import { atomic, message } from './storage';

// Keep separate from receipt.json so held photos remain unreferenced there and are never packaged.
const REPORT = SECOND_OUTLINE_FOLDER + '.json';

type Ports = { readonly models?: readonly SecondOutlineModel[]; readonly runMethod?: (options: MethodRunOptions) => Promise<{ readonly rows: readonly MethodRunRow[] }> };

export async function secondOutlineForMethodRun(options: MethodRunOptions, run: { readonly rows: readonly MethodRunRow[] }, ports: Ports = {}) {
  try {
    const models = options.mattes !== undefined ? [] : ports.models ?? await secondOutlineModels();
    if (!models.length) { await rm(join(options.out, REPORT), { force: true }); return null; }
    const unlock = await batchLock(options.out);
    try { return await tryAgain(options, run.rows, models, ports.runMethod ?? runMethodFiles); }
    finally { await unlock(); await rmdir(join(options.out, '.batch-locks')).catch(() => undefined); }
  } catch (error) {
    const unavailable = message(error).split('\n', 1)[0]!;
    return { asked: 0, shown: 0, unavailable, line: `second outline: could not finish (${unavailable}). The run itself is finished.` };
  }
}

async function tryAgain(options: MethodRunOptions, rows: readonly MethodRunRow[], models: readonly SecondOutlineModel[], runMethod: NonNullable<Ports['runMethod']>) {
  const { input, out, saveBrandMarks: _saved, subjectMap: _subjects, onProgress: _progress, onSetLearned: _learned, ...rest } = options;
  const outcome = await runSecondOutline({
    input, out, rows, models, log: line => console.error(line),
    binding: { run: hash(await batchRead(join(out, 'run.json'))), photos: rows.map(row => [row.source, row.sourceSha256]) },
    method: async part => (await runMethod({ witnessSources: rows.map(({ source }) => source), ...rest, input, ...part, resume: true })).rows,
  });
  if (!outcome) { await rm(join(out, REPORT), { force: true }); return null; }
  const { summary, shown } = outcome;
  await atomic(out, REPORT, { schema: 'method-second-outline-v1', verdict: 'look', note: SECOND_OUTLINE_NOTE, ...summary,
    pictures: [...shown].map(([source, { row, folder, model }]) => ({ source, model, outputs: row.outputs.map(({ path, sha256 }) => ({ path: `${folder}/${path}`, sha256 })) })) });
  return { asked: summary.asked, shown: summary.shown, report: REPORT, line: `${secondOutlineLine(summary)}. They stay held; see ${join(out, REPORT)}` };
}
