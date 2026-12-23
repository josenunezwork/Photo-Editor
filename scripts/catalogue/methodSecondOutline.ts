import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { runMethodFiles, type MethodRunOptions, type MethodRunRow } from './methodRun';
import { runSecondOutline, SECOND_OUTLINE_FOLDER, SECOND_OUTLINE_NOTE, secondOutlineLine, secondOutlineModels, type SecondOutlineModel } from './secondOutline';
import { atomic } from './storage';

/** Beside the run's `receipt.json`, which never names these pictures: there the photos stay held and nothing packages them. */
const REPORT = SECOND_OUTLINE_FOLDER + '.json';

/** The second try for `method run`: pictures to look at for held photos without an outline. Null when nothing was tried. */
export async function secondOutlineForMethodRun(options: MethodRunOptions, run: { readonly methodDigest: string; readonly rows: readonly MethodRunRow[] },
  ports: { readonly models?: readonly SecondOutlineModel[]; readonly runMethod?: (options: MethodRunOptions) => Promise<{ readonly rows: readonly MethodRunRow[] }> } = {}) {
  // Outlines a person supplied are their answer.
  if (options.mattes !== undefined) return null;
  const { input, out, brandMarks, sources, saveBrandMarks: _saved, subjectMap: _subjects, onProgress: _progress, onSetLearned: _learned, resume: _resume, jobs, ...rest } = options;
  const photos = run.rows.map(({ source }) => source), marks = brandMarks !== undefined ? { brandMarks } : {};
  const outcome = await runSecondOutline({
    input, out, rows: run.rows, models: ports.models ?? await secondOutlineModels(), log: line => console.error(line),
    binding: { method: run.methodDigest, photos: run.rows.map(row => [row.source, row.sourceSha256]), sources: sources ?? null, ...marks, parameters: rest.parameters ?? {},
      answers: rest.answers ?? {}, allowSmaller: rest.allowSmaller === true, keepCaptions: rest.keepCaptions === true, catalogueRelease: rest.catalogueRelease === true,
      baseline: rest.baseline ?? null, witnessSources: rest.witnessSources ?? null },
    method: async part => (await (ports.runMethod ?? runMethodFiles)({ witnessSources: photos, ...rest, ...marks, ...(jobs !== undefined ? { jobs } : {}), input, ...part, resume: true })).rows,
  });
  if (!outcome) { await rm(join(out, REPORT), { force: true }); return null; }
  const { summary, shown } = outcome;
  await atomic(out, REPORT, { schema: 'method-second-outline-v1', verdict: 'look', note: SECOND_OUTLINE_NOTE, ...summary,
    pictures: [...shown].map(([source, { row, folder, model }]) => ({ source, model, outputs: row.outputs.map(({ path, sha256 }) => ({ path: `${folder}/${path}`, sha256 })) })) });
  return { asked: summary.asked, shown: summary.shown, report: REPORT, line: `${secondOutlineLine(summary)}. They stay held; see ${join(out, REPORT)}` };
}
