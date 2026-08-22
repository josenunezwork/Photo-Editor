/**
 * Fixed, provider-free wrapper: replays the recorded cassette corpus and feeds
 * the outcome into the evidence ladder as its opt-in `cassetteEvidence` block.
 *
 * The block self-describes as replayed-recorded evidence — its exclusions
 * include `live-provider`, because a replay is never live-provider proof. With
 * an empty corpus it prints the full ladder report with a skipped block, warns
 * loudly on stderr, and exits 0: the empty corpus is the expected shipped state
 * (`tests/cassettes/README.md`), and a red build for never-recorded evidence
 * trains people to ignore red builds. A tampered cassette is different: the
 * corpus reader's digest verification throws before anything replays, and this
 * wrapper deliberately lets that rejection escape as a failure rather than
 * catching it into a skip. No branch here can reach the network.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalStableJson } from '../src/lib/automation/agent/agentRunProtocol';
import { cassetteEvidenceFromReplayReportV1, evaluateAgentRunEvidenceLadder } from './agent-run-evidence-ladder';
import {
  appendCiStatusSummary,
  CASSETTE_CORPUS_UNGATED_NOTICE_V1,
  type CiStatusNoticeV1,
} from './provider-cassette-corpus-claims';
import {
  productionReplayRunnerDependencies,
  runCassetteReplayCanaries,
  type ReplayRunnerDependenciesV1,
} from './run-cassette-replay-canaries';

/** Closed argv: this wrapper takes no arguments at all. */
export function parseCassetteLadderArguments(args: readonly string[]): boolean { return args.length === 0; }

async function ignoreCiStatusSummary(): Promise<void> { return undefined; }

export async function runCassetteLadderEvidence(
  args: readonly string[] = process.argv.slice(2),
  write: (line: string) => void = console.log,
  warn: (line: string) => void = console.error,
  dependencies: ReplayRunnerDependenciesV1 = productionReplayRunnerDependencies,
  annotate: (notice: CiStatusNoticeV1) => Promise<void> = ignoreCiStatusSummary,
): Promise<number> {
  if (!parseCassetteLadderArguments(args)) {
    write(JSON.stringify({ status: 'skipped', classification: 'invalid-cassette-ladder-arguments' }));
    return 2;
  }
  // A cassette-digest mismatch (or any corpus-read failure) propagates from
  // here: fail-closed, never skip-on-tamper.
  const replay = await runCassetteReplayCanaries(dependencies);
  const cassetteEvidence = cassetteEvidenceFromReplayReportV1(replay);
  const report = await evaluateAgentRunEvidenceLadder({ cassetteEvidence });
  if (cassetteEvidence.status === 'skipped') {
    if (cassetteEvidence.cassettes === 0) {
      warn(
        'run-agent-ladder-cassette-evidence: no provider cassettes are recorded, so the '
        + 'cassette evidence tier replayed nothing (cassette-corpus-empty). Seed the corpus '
        + 'with `npm run automation:agent-gemini-canary -- --record` against a live key.',
      );
      try {
        await annotate(CASSETTE_CORPUS_UNGATED_NOTICE_V1);
      } catch {
        warn(
          'run-agent-ladder-cassette-evidence: could not append the ungated status '
          + 'to GITHUB_STEP_SUMMARY; the empty-corpus tier remains a green skip.',
        );
      }
    } else {
      warn(
        'run-agent-ladder-cassette-evidence: the corpus has provider cassettes, but '
        + 'none belong to a replay-manifest canary, so the cassette tier replayed nothing.',
      );
    }
  }
  write(canonicalStableJson(report));
  // Failure composes, never overwrites: the report status stays rung-derived,
  // and the exit code is red if either the rungs or the replay failed.
  return report.status === 'failed' || cassetteEvidence.status === 'failed' ? 1 : 0;
}

export function isDirectCassetteLadderEntry(
  entryPath: string | undefined = process.argv[1],
  moduleUrl: string = import.meta.url,
): boolean {
  return Boolean(entryPath && (
    resolve(entryPath) === fileURLToPath(moduleUrl)
    || /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(entryPath)
  ));
}

if (isDirectCassetteLadderEntry()) void runCassetteLadderEvidence(
  process.argv.slice(2),
  console.log,
  console.error,
  productionReplayRunnerDependencies,
  appendCiStatusSummary,
).then((code) => { process.exitCode = code; });
