import { appendFile, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { isRecord } from '@/lib/guards';
import { assertDevPath, calibrationCorpusReceipt, digest, loadDevOutputs, loadJudgeInput, type CalibrationOutput } from './calibrationData';
import {
  calibrationEvidence, openCalibrationJudge, parseCalibrationChecks, preflightCalibrationJudge, type CheckLabel,
} from './calibrationJudge';
import {
  CLARIFIED_RUBRIC_VERSION, CLARIFIED_RUBRIC_VERSIONS, clarifiedCheckTypes, clarifiedJudgeInput, hasClarifiedCheck,
  type ClarifiedRubricVersion,
} from './clarifiedRubric';
import { checkType, CONTESTED_LIMIT, indexVotes, majoritiesFor } from './labelPack';
import type { CalibrationVote } from './rejudge';

export const CONSENSUS_FAMILIES = ['codex-cli', 'agy-cli'] as const;
const REPEATS = [1, 2, 3] as const;

async function devRealPath(path: string) {
  assertDevPath(path);
  const actual = await realpath(path);
  assertDevPath(actual);
  return actual;
}

async function readDevFile(path: string) {
  const actual = await devRealPath(path);
  if (actual !== path) throw new Error('Expected a regular DEV receipt path.');
  return readFile(actual, 'utf8');
}

export async function readConsensusVotes(directory: string, outputs: readonly CalibrationOutput[], allowMissing = false) {
  const root = await devRealPath(directory);
  const byId = new Map(outputs.map(output => [output.id, output]));
  return (await Promise.all(CONSENSUS_FAMILIES.map(async family => {
    const content = await readDevFile(join(root, `${family}.jsonl`)).catch((error: NodeJS.ErrnoException) => {
      if (allowMissing && error.code === 'ENOENT') return '';
      throw error;
    });
    return content.split(/\r?\n/).filter(line => line.trim()).flatMap((line): CalibrationVote[] => {
      const row: unknown = JSON.parse(line);
      const output = isRecord(row) && typeof row.outputId === 'string' ? byId.get(row.outputId) : undefined;
      if (!isRecord(row) || row.family !== family || !output || (row.phase !== 'rejudge' && row.phase !== 'label')
        || (row.phase === 'label' ? row.repeat !== 1 : !REPEATS.some(repeat => repeat === row.repeat))
        || typeof row.durationMs !== 'number' || !Number.isFinite(row.durationMs) || row.durationMs < 0
        || (row.error !== null && typeof row.error !== 'string')) throw new Error(`Invalid ${family} calibration vote.`);
      if (row.phase !== 'rejudge' || row.error !== null) return [];
      const checks = parseCalibrationChecks(JSON.stringify({ checks: row.checks }), output.task.rubric.map(check => check.id));
      return [{ family, phase: 'rejudge', outputId: output.id, repeat: Number(row.repeat), durationMs: row.durationMs, checks, error: null }];
    });
  }))).flat();
}

export async function loadAgreementReference(archives: readonly string[], replay: string) {
  const { outputs, coverage } = await loadDevOutputs(archives, 'scripts/engine-eval/tasks.json');
  const root = await devRealPath(replay);
  const corpus: unknown = JSON.parse(await readDevFile(join(root, 'corpus.json')));
  const current = calibrationCorpusReceipt(outputs, coverage);
  // Older task digests predate quarantine metadata. The request, rubric and raster digests still have to match.
  const legacy = { ...current, outputs: current.outputs.map((row, index) => {
    const { status: _status, quarantineReason: _reason, ...task } = outputs[index]!.task;
    return { ...row, task: digest(JSON.stringify(task)) };
  }) };
  if (!isDeepStrictEqual(corpus, current) && !isDeepStrictEqual(corpus, legacy)) {
    throw new Error('DEV archives differ from the archived judge corpus.');
  }
  const votes = await readConsensusVotes(root, outputs);
  if (votes.length !== outputs.length * REPEATS.length * CONSENSUS_FAMILIES.length) {
    throw new Error('The reference requires three archived votes from each family on every draft.');
  }
  indexVotes(votes);
  return { outputs, coverage, votes, corpusDigest: digest(JSON.stringify(corpus)) };
}

interface Counts {
  complete: number;
  agreed: number;
  contested: number;
  bothUncertain: number;
  solPass: number;
  geminiPass: number;
  solUncertain: number;
  geminiUncertain: number;
}

type VotePair = readonly [CheckLabel | null, CheckLabel | null];
const empty = (): Counts => ({
  complete: 0, agreed: 0, contested: 0, bothUncertain: 0,
  solPass: 0, geminiPass: 0, solUncertain: 0, geminiUncertain: 0,
});

export function consensusFor(index: ReturnType<typeof indexVotes>, output: CalibrationOutput, id: string): VotePair {
  const [sol, gemini] = majoritiesFor(index, output, id, CONSENSUS_FAMILIES);
  return [sol ?? null, gemini ?? null];
}

function tally(counts: Counts, [sol, gemini]: VotePair) {
  if (sol === null || gemini === null) return;
  counts.complete++;
  counts.solPass += Number(sol === 'pass');
  counts.geminiPass += Number(gemini === 'pass');
  counts.solUncertain += Number(sol === 'uncertain');
  counts.geminiUncertain += Number(gemini === 'uncertain');
  if (sol !== gemini) counts.contested++;
  else if (sol === 'uncertain') counts.bothUncertain++;
  else counts.agreed++;
}

export function agreementReport(
  outputs: readonly CalibrationOutput[], original: readonly CalibrationVote[], revised: readonly CalibrationVote[],
  version: ClarifiedRubricVersion = CLARIFIED_RUBRIC_VERSION,
) {
  const beforeIndex = indexVotes(original);
  const afterIndex = indexVotes(revised);
  const rows = new Map<string, { before: Counts; matchedBefore: Counts; after: Counts; eligible: number }>();
  for (const output of outputs) {
    const eligible = hasClarifiedCheck(output.task, version);
    for (const { id } of output.task.rubric) {
      const type = checkType(output.task, id);
      const before = consensusFor(beforeIndex, output, id);
      const after = consensusFor(afterIndex, output, id);
      for (const key of ['All checks', `Type / ${type}`, `Family / ${output.task.category} / ${type}`, `Check / ${output.task.id} / ${id}`]) {
        const row = rows.get(key) ?? { before: empty(), matchedBefore: empty(), after: empty(), eligible: 0 };
        tally(row.before, before);
        row.eligible += Number(eligible);
        if (eligible && after[0] !== null && after[1] !== null) {
          tally(row.matchedBefore, before);
          tally(row.after, after);
        }
        rows.set(key, row);
      }
    }
  }
  return [...rows].sort(([a], [b]) => a.localeCompare(b));
}

// Evaluate complete type cohorts. A modest improvement cannot offset a material drop in either pass rate.
export function rewriteDecision(before: Counts, after: Counts, eligible: number) {
  if (!eligible || after.complete !== eligible || before.complete !== eligible) return 'Pending';
  if (after.agreed <= before.agreed) return 'Agreement did not rise';
  const collapses = (original: number, revised: number) =>
    (original > 0 && revised === 0) || original - revised > eligible * 0.10;
  if (collapses(before.solPass, after.solPass) || collapses(before.geminiPass, after.geminiPass)) return 'Pass rate fell';
  return 'Eligible on DEV';
}

function rate(n: number, total: number) {
  return total ? `${n}/${total} (${(100 * n / total).toFixed(1)}%)` : '—';
}

export function renderAgreement(
  reference: Awaited<ReturnType<typeof loadAgreementReference>>, revised: readonly CalibrationVote[], version: ClarifiedRubricVersion,
) {
  const rows = agreementReport(reference.outputs, reference.votes, revised, version);
  const header = [
    '# Development judge agreement', '',
    'Generated by `scripts/engine-eval/judgeAgreement.ts` from the archived two-family replay.',
    `Corpus SHA-256 \`${reference.corpusDigest}\`. ${reference.outputs.length} delivered receipts and ${new Set(reference.outputs.map(output => output.pixels)).size} distinct draft byte sets. Each family contributes three votes per receipt. Repeated rasters retain their original receipt weights.`,
    'Agreement means identical binary majorities. A disagreement is contested. Two uncertain majorities are unresolved. The contested marker uses the ledger’s 15% threshold. These are judge labels on development drafts.', '',
    '| Check type, family or manifest check | Binary agreement | Contested | Both uncertain | Sol pass | Gemini pass | Above 15% |',
    '| --- | ---: | ---: | ---: | ---: | ---: | --- |',
  ];
  for (const [key, { before }] of rows) {
    const { complete, agreed, contested, bothUncertain, solPass, geminiPass } = before;
    header.push(`| ${key} | ${rate(agreed, complete)} | ${rate(contested, complete)} | ${bothUncertain} | ${rate(solPass, complete)} | ${rate(geminiPass, complete)} | ${contested / complete > CONTESTED_LIMIT ? 'Yes' : '—'} |`);
  }
  const revision = [
    '', `## Rejudge with \`${version}\``, '',
    'Before and after use the same receipts with complete evidence. Unchanged checks on replayed drafts are controls. An edited type needs complete paired coverage, strictly higher binary agreement and no family pass-rate drop greater than 10 percentage points or drop to zero from a positive rate.', '',
    '| Check type | Matched / planned | Binary agreement before → after | Sol pass before → after | Gemini pass before → after | Uncertain Sol before → after | Uncertain Gemini before → after | Decision |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
  ];
  const changes = (before: Counts, after: Counts, eligible: number) => {
    const change = (field: keyof Counts) => `${rate(before[field], before.complete)} → ${rate(after[field], after.complete)}`;
    return `${after.complete}/${eligible} | ${change('agreed')} | ${change('solPass')} | ${change('geminiPass')}`;
  };
  for (const [key, { matchedBefore: before, after, eligible }] of rows.filter(([key]) => key.startsWith('Type / '))) {
    const type = key.slice('Type / '.length);
    const decision = clarifiedCheckTypes(version).includes(type) ? rewriteDecision(before, after, eligible) : 'Unchanged';
    const solUncertain = `${rate(before.solUncertain, before.complete)} → ${rate(after.solUncertain, after.complete)}`;
    const geminiUncertain = `${rate(before.geminiUncertain, before.complete)} → ${rate(after.geminiUncertain, after.complete)}`;
    revision.push(`| ${type} | ${changes(before, after, eligible)} | ${solUncertain} | ${geminiUncertain} | ${decision} |`);
  }
  revision.push('', '### Replayed manifest checks', '',
    '| Manifest check | Matched / planned | Binary agreement before → after | Sol pass before → after | Gemini pass before → after |',
    '| --- | ---: | ---: | ---: | ---: |');
  for (const [key, { matchedBefore: before, after, eligible }] of rows) {
    if (key.startsWith('Check / ') && eligible) revision.push(`| ${key.slice('Check / '.length)} | ${changes(before, after, eligible)} |`);
  }

  return [...header, ...revision, ''].join('\n');
}

async function bind(path: string, value: unknown) {
  const content = JSON.stringify(value, null, 2) + '\n';
  try {
    await writeFile(path, content, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    if (await readDevFile(path) !== content) throw new Error('Replay protocol differs. Use a fresh output directory.');
  }
}

async function replay(
  reference: Awaited<ReturnType<typeof loadAgreementReference>>, out: string, signal: AbortSignal, version: ClarifiedRubricVersion,
) {
  const outputs = reference.outputs.filter(output => hasClarifiedCheck(output.task, version));
  const index = indexVotes(await readConsensusVotes(out, outputs, true));
  const orderedTypes = new Map(clarifiedCheckTypes(version).map(type => [
    type, outputs.filter(output => output.task.rubric.some(check => checkType(output.task, check.id) === type)).length,
  ]));
  const rank = (output: CalibrationOutput) => Math.min(...output.task.rubric
    .map(check => orderedTypes.get(checkType(output.task, check.id)) ?? Infinity));
  const hasVote = (output: CalibrationOutput, family: typeof CONSENSUS_FAMILIES[number], repeat: number) =>
    index.get(output.id)?.some(vote => vote.family === family && vote.repeat === repeat);
  const judges = [];
  for (const family of CONSENSUS_FAMILIES) {
    if (outputs.every(output => REPEATS.every(repeat => hasVote(output, family, repeat)))) continue;
    const judge = await openCalibrationJudge(family, signal);
    await bind(join(out, `${family}-profile.json`), { model: judge.model, executableProfile: judge.executableProfile });
    await preflightCalibrationJudge(judge, signal);
    judges.push({ family, judge, count: 0, failures: 0, path: join(out, `${family}.jsonl`) });
    console.log(`${family} image preflight passed (${judge.model}).`);
  }
  console.log(`Rejudging ${outputs.length} bound DEV receipts on subscription routes (up to ${outputs.length * 6} calls).`);
  // Finish both families on each draft and cover rare check types first so an interrupted replay can still report pairs.
  for (const output of outputs.sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))) {
    signal.throwIfAborted();
    if (judges.every(({ family }) => REPEATS.every(repeat => hasVote(output, family, repeat)))) continue;
    const input = clarifiedJudgeInput(await loadJudgeInput(output), version);
    const evidence = calibrationEvidence(input, output.id);
    const ids = output.task.rubric.map(check => check.id);
    for (const state of judges) {
      const { judge, family, path } = state;
      for (const repeat of REPEATS) {
        if (hasVote(output, family, repeat)) continue;
        const start = performance.now();
        const outcome = await judge.dispatch(evidence, signal).then(answer => parseCalibrationChecks(answer, ids))
          .then(checks => ({ checks, error: null }), (error: unknown) => ({
            checks: null, error: error instanceof SyntaxError ? 'Invalid judge JSON.' : error instanceof Error ? error.message : 'Judge failed.',
          }));
        signal.throwIfAborted();
        const vote: CalibrationVote = {
          ...outcome, family, phase: 'rejudge', outputId: output.id, repeat, durationMs: Math.round(performance.now() - start),
        };
        await appendFile(path, JSON.stringify(vote) + '\n', { mode: 0o600 });
        state.failures = outcome.error === null ? 0 : state.failures + 1;
        if (outcome.error !== null) console.error(`${family} ${output.id}/${repeat}: ${outcome.error}`);
        if (state.failures >= 3 || /rate.limit|usage limit|subscription limit|sign-in required|cleanup-uncertain/i.test(outcome.error ?? '')) {
          throw new Error(`${family} replay stopped after a judge failure. Resume with the same output directory.`);
        }
        if (++state.count % 20 === 0) console.log(`${family}: ${state.count} clarified votes attempted.`);
      }
    }
  }
  for (const { family, count } of judges) console.log(`${family}: ${count} clarified votes attempted.`);

}

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2).filter(arg => arg !== '--'), options: {
    archive: { type: 'string', multiple: true }, reference: { type: 'string' },
    out: { type: 'string' }, 'send-dev-evidence': { type: 'boolean' },
    'rubric-version': { type: 'string', default: CLARIFIED_RUBRIC_VERSION },
  } });
  if (!values.archive?.length || !values.reference || (values['send-dev-evidence'] && !values.out)) {
    throw new Error('Supply the ordered --archive roots and --reference replay. For subscription judge calls, also supply --out and --send-dev-evidence.');
  }
  const version = CLARIFIED_RUBRIC_VERSIONS.find(candidate => candidate === values['rubric-version']);
  if (!version) throw new Error('Unknown clarified rubric version.');
  const reference = await loadAgreementReference(values.archive, values.reference);
  if (!values.out) { process.stdout.write(renderAgreement(reference, [], version)); return; }
  assertDevPath(values.out);
  if (values['send-dev-evidence']) await mkdir(resolve(values.out), { recursive: true, mode: 0o700 });
  const out = await devRealPath(values.out);
  const expected = { protocol: version, corpusDigest: reference.corpusDigest };
  if (values['send-dev-evidence']) await bind(join(out, 'binding.json'), expected);
  else if (!isDeepStrictEqual(JSON.parse(await readDevFile(join(out, 'binding.json'))), expected)) throw new Error('Wrong replay binding.');
  const stop = new AbortController();
  const abort = () => stop.abort(new Error('Replay interrupted.'));
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  try {
    if (values['send-dev-evidence']) await replay(reference, out, stop.signal, version);
  } finally {
    process.off('SIGTERM', abort);
    process.off('SIGINT', abort);
    const outputs = reference.outputs.filter(output => hasClarifiedCheck(output.task, version));
    const revised = await readConsensusVotes(out, outputs, true);
    const report = renderAgreement(reference, revised, version);
    if (values['send-dev-evidence']) {
      await writeFile(join(out, 'agreement.md'), report, { mode: 0o600 });
      console.log(`Saved ${revised.length}/${outputs.length * REPEATS.length * CONSENSUS_FAMILIES.length} subscription votes.`);
      if (revised.length !== outputs.length * REPEATS.length * CONSENSUS_FAMILIES.length) process.exitCode = 2;
    } else process.stdout.write(report);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
}
