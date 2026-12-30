/**
 * CI entry point for cassette replay.
 *
 * CI has never had a provider-contract signal: every Gemini canary is
 * key-gated and therefore unrunnable there, so the day Google changes a
 * `finishReason` enum, a part shape, or a `functionCall` field, the transport
 * normalizer finds out from a human rather than from a build.
 *
 * This runs the recorded canaries in `--replay`, which makes zero network
 * calls. With no corpus it skips loudly and exits 0 — a skip is honest, and
 * failing a build for evidence that was never recorded would only train people
 * to ignore it. It never falls back to a live run: there is no branch here that
 * can reach the network, and the canaries' replay mode has none either.
 *
 * The corpus is seeded by the owner with `--record` against a live key. This
 * runner cannot create one.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CASSETTE_CORPUS_ROOT,
  CASSETTE_REPLAY_FLAG,
  readCassetteCorpus,
} from './provider-cassette-io';

export interface CiStatusNoticeV1 {
  readonly detail: readonly string[];
  readonly headline: string;
  readonly title: string;
}

export const CASSETTE_CORPUS_UNGATED_NOTICE_V1: CiStatusNoticeV1 = Object.freeze({
  detail: Object.freeze([
    'The corpus is empty (`cassette-corpus-empty`), which is the expected shipped state — see `tests/cassettes/README.md`.',
    'While it is empty, a changed Gemini `finishReason` enum, part shape, or `functionCall` field will NOT fail this build.',
    'Hand-authored wire-shape coverage is unaffected: `geminiNodeTransport.test.ts` and `responsesProtocol.test.ts` still gate both vendors\' parsers against their closed failure taxonomies. Cassettes add recorded-exchange evidence on top of that, and add none today.',
    'Re-seeding needs a live billed key. Follow `tests/cassettes/README.md` > Re-seeding.',
  ]),
  headline: '0 cassettes replayed — provider wire-shape regression is UNGATED.',
  title: 'Provider cassette replay: nothing was checked',
});

export function formatCiStatusSummaryV1(notice: CiStatusNoticeV1): string {
  return [
    '### ' + notice.title,
    '',
    '**' + notice.headline + '**',
    '',
    ...notice.detail.map((detail) => '- ' + detail),
    '',
  ].join('\n');
}

export async function appendCiStatusSummary(
  notice: CiStatusNoticeV1,
  summaryPath: string | undefined = process.env.GITHUB_STEP_SUMMARY,
): Promise<void> {
  if (!summaryPath) return;
  const { appendFile } = await import('node:fs/promises');
  await appendFile(summaryPath, formatCiStatusSummaryV1(notice), 'utf8');
}

/** Each recorded canary, with the exact argv its closed grammar requires. */
export const REPLAY_CANARIES_V1 = Object.freeze([
  Object.freeze({
    args: Object.freeze(['--live', '--allow-remote-content', '--max-provider-dispatches=2']),
    id: 'agent-run-gemini-canary',
    script: 'scripts/agent-run-gemini-canary.ts',
  }),
  Object.freeze({
    args: Object.freeze(['--live', '--allow-remote-content', '--max-provider-dispatches=1', '--scenario=layer-opacity']),
    id: 'agent-invariant-gemini-canary',
    script: 'scripts/agent-invariant-gemini-canary.ts',
  }),
  Object.freeze({
    args: Object.freeze(['--live', '--allow-remote-content', '--max-provider-requests=3']),
    id: 'agent-run-gemini-replay-canary',
    script: 'scripts/agent-run-gemini-replay-canary.ts',
  }),
] as const);

export type ReplayCanaryId = (typeof REPLAY_CANARIES_V1)[number]['id'];

export const REPLAY_RUNNER_CLASSIFICATIONS_V1 = [
  'cassette-corpus-empty',
  'replay-passed',
  'replay-failed',
] as const;
export type ReplayRunnerClassificationV1 = (typeof REPLAY_RUNNER_CLASSIFICATIONS_V1)[number];

export interface ReplayCanaryOutcomeV1 {
  readonly id: string;
  readonly exitCode: number;
  readonly cassettes: number;
  readonly stdout: string;
}

export interface ReplayRunnerReportV1 {
  readonly status: 'skipped' | 'passed' | 'failed';
  readonly classification: ReplayRunnerClassificationV1;
  readonly cassettes: number;
  readonly canaries?: readonly ReplayCanaryOutcomeV1[];
}

export interface ReplayRunnerDependenciesV1 {
  /** Runs one canary in replay and reports its exit code and stdout. */
  readonly runCanary: (
    script: string,
    args: readonly string[],
  ) => Promise<{ readonly exitCode: number; readonly stdout: string }>;
  readonly readCorpus: typeof readCassetteCorpus;
  readonly corpusRoot: string;
}

async function spawnCanary(
  script: string,
  args: readonly string[],
): Promise<{ exitCode: number; stdout: string }> {
  const { execFile } = await import('node:child_process');
  const repoRoot = resolve(fileURLToPath(import.meta.url), '../..');
  return new Promise((resolveResult) => {
    execFile(
      process.platform === 'win32' ? 'npx.cmd' : 'npx',
      ['vite-node', script, '--', ...args, CASSETTE_REPLAY_FLAG],
      { cwd: repoRoot, env: process.env },
      (error, stdout) => {
        const code = error && typeof (error as { code?: unknown }).code === 'number'
          ? (error as unknown as { code: number }).code
          : error ? 1 : 0;
        resolveResult({ exitCode: code, stdout: String(stdout) });
      },
    );
  });
}

export const productionReplayRunnerDependencies: ReplayRunnerDependenciesV1 = {
  corpusRoot: CASSETTE_CORPUS_ROOT,
  readCorpus: readCassetteCorpus,
  runCanary: spawnCanary,
};

async function ignoreCiStatusSummary(): Promise<void> { return undefined; }

/**
 * A canary passes replay only by exiting 0. A `cassette-miss` in its output is
 * called out separately because it is the interesting failure: the recorded
 * shape no longer matches what the transport builds.
 */
export async function runCassetteReplayCanaries(
  dependencies: ReplayRunnerDependenciesV1 = productionReplayRunnerDependencies,
): Promise<ReplayRunnerReportV1> {
  const corpus = await dependencies.readCorpus(dependencies.corpusRoot);
  if (corpus.cassettes.length === 0) {
    return { cassettes: 0, classification: 'cassette-corpus-empty', status: 'skipped' };
  }

  const outcomes: ReplayCanaryOutcomeV1[] = [];
  for (const canary of REPLAY_CANARIES_V1) {
    const scoped = await dependencies.readCorpus(
      `${dependencies.corpusRoot}/${canary.id}`,
    );
    // A canary with no recording of its own is not a failure; the corpus is
    // seeded canary by canary, so an unrecorded one is simply not yet covered.
    if (scoped.cassettes.length === 0) continue;
    const { exitCode, stdout } = await dependencies.runCanary(canary.script, canary.args);
    outcomes.push({ cassettes: scoped.cassettes.length, exitCode, id: canary.id, stdout });
  }

  if (outcomes.length === 0) {
    return { cassettes: corpus.cassettes.length, classification: 'cassette-corpus-empty', status: 'skipped' };
  }
  const failed = outcomes.some((outcome) => outcome.exitCode !== 0);
  return {
    canaries: Object.freeze(outcomes),
    cassettes: corpus.cassettes.length,
    classification: failed ? 'replay-failed' : 'replay-passed',
    status: failed ? 'failed' : 'passed',
  };
}

export async function main(
  write: (line: string) => void = console.log,
  warn: (line: string) => void = console.error,
  dependencies: ReplayRunnerDependenciesV1 = productionReplayRunnerDependencies,
  annotate: (notice: CiStatusNoticeV1) => Promise<void> = ignoreCiStatusSummary,
): Promise<number> {
  const report = await runCassetteReplayCanaries(dependencies);
  if (report.status === 'skipped') {
    // Loud on stderr, exit 0: an empty corpus is a known, expected state, and a
    // red build for missing evidence teaches people to ignore red builds.
    if (report.cassettes === 0) {
      warn(
        'run-cassette-replay-canaries: no provider cassettes are recorded, so the '
        + 'provider-contract check did not run. Seed the corpus with '
        + '`npm run automation:agent-gemini-canary -- --record` against a live key.',
      );
      try {
        await annotate(CASSETTE_CORPUS_UNGATED_NOTICE_V1);
      } catch {
        warn(
          'run-cassette-replay-canaries: could not append the ungated status to '
          + 'GITHUB_STEP_SUMMARY; the empty-corpus result remains a green skip.',
        );
      }
    } else {
      warn(
        'run-cassette-replay-canaries: the corpus has provider cassettes, but none '
        + 'belong to a replay-manifest canary, so the provider-contract check did not run.',
      );
    }
    write(JSON.stringify({ cassettes: report.cassettes, classification: report.classification, status: 'skipped' }));
    return 0;
  }
  write(JSON.stringify(report));
  return report.status === 'passed' ? 0 : 1;
}

export function isDirectCassetteReplayEntry(
  entryPath: string | undefined = process.argv[1],
  moduleUrl: string = import.meta.url,
): boolean {
  return Boolean(entryPath && (
    resolve(entryPath) === fileURLToPath(moduleUrl)
    || /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(entryPath)
  ));
}

if (isDirectCassetteReplayEntry()) void main(
  console.log,
  console.error,
  productionReplayRunnerDependencies,
  appendCiStatusSummary,
).then((code) => { process.exitCode = code; });
