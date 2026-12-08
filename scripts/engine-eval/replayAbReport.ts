/**
 * Paired frozen-replay verdict: pure classification, photo clustering, sign test and report text.
 * No model call and no pixel access here; replayAb.ts supplies digests and deterministic measures.
 * Arm A is the baseline and arm B the candidate, so "improved" always means B is better than A.
 */

export type ReplayAbArmName = 'A' | 'B';
export type ReplayAbSplit = 'tune' | 'check';
/**
 * `source` replays each recorded source as it stands (the default, comparable with older reports). `compete` runs the
 * frozen solver's proposal and layer competition with deterministic ranking, so a change to a competitor the program
 * did not name can show.
 */
export type ReplayAbRanking = 'source' | 'compete';

export interface ReplayAbRunOutcome {
  readonly runKey: string;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  /** Native result PNG inside the private output directory. */
  readonly file: string | null;
}

export type ReplayAbArmOutcome =
  | Readonly<{ status: 'ok'; digest: string; runs: readonly ReplayAbRunOutcome[]; wallMs: number; competitionsRun: number }>
  | Readonly<{ status: 'refused' | 'error'; message: string; wallMs: number }>;

export interface ReplayAbLayerMeasure {
  readonly runKey: string;
  readonly layerId: string;
  readonly witnessDefect: boolean;
  readonly witnessKinds: readonly string[];
  readonly seamStep: number;
  readonly haloFraction: number;
  readonly retainedContour: number | null;
  readonly textureRatio: number | null;
  readonly residue: number;
  readonly penalty: number;
}

export interface ReplayAbArmMeasures {
  /** Mean absolute error to the planted truth inside the edit zone and its ring, in 8-bit levels; null when no truth exists. */
  readonly truthLoss: number | null;
  /** Native pixels outside every captured matte and ring that differ from the source by more than 2 levels. */
  readonly outsideScopeChangedPx: number;
  readonly layers: readonly ReplayAbLayerMeasure[];
}

export interface ReplayAbMeasures {
  readonly A: ReplayAbArmMeasures;
  readonly B: ReplayAbArmMeasures;
  /** Removal layers on which the production draft comparator decisively prefers that arm's draft. */
  readonly signalVotes: Readonly<Record<ReplayAbArmName, number>>;
  /** Native pixels that differ between the two arms. */
  readonly changedPixels: number;
  /** Order-balanced 1:1 crops (A|B and B|A) in the private output directory. */
  readonly cropFiles: readonly string[];
}

export interface ReplayAbStaleness {
  /** Landings between the capture's engine revision and arm A; null when the revision is unknown. */
  readonly ageLandings: number | null;
  /** Captured rank picks older than the replayed program turn. */
  readonly stalePicks: number;
  /** Fresh captured picks whose winner differs from the source the program names. */
  readonly rankDisagreements: number;
}

export interface ReplayAbItemInput {
  readonly id: string;
  /** Source photo identity (sha256); items of one photo form one cluster. */
  readonly photo: string;
  readonly family: string;
  readonly split: ReplayAbSplit;
  readonly staleness: ReplayAbStaleness;
  readonly arms: Readonly<Record<ReplayAbArmName, ReplayAbArmOutcome>>;
  readonly measures: ReplayAbMeasures | null;
}

export type ReplayAbVerdict = 'tie' | 'improved' | 'worse' | 'undecided' | 'both-failed';
export type ReplayAbDecidedBy =
  | 'byte-identical' | 'refusal' | 'error' | 'outside-scope' | 'truth' | 'witness' | 'signals' | 'none' | 'unmeasured';

export interface ReplayAbClassification {
  readonly changed: boolean;
  readonly verdict: ReplayAbVerdict;
  readonly decidedBy: ReplayAbDecidedBy;
}

/** Truth loss differences below this many levels are rounding, not a result. */
export const REPLAY_AB_TRUTH_EPSILON = 0.25;
/** Outside-scope pixel counts closer than this are treated as equal (resampling at the ring edge). */
export const REPLAY_AB_OUTSIDE_SLACK_PX = 16;

const defects = (measures: ReplayAbArmMeasures) => measures.layers.filter(layer => layer.witnessDefect).length;

/**
 * Deterministic order of the two arms on one capture. First rule that separates them wins:
 * a failed arm loses; then pixels written outside the captured scope; then planted truth loss;
 * then removal-witness defect count; then the production draft comparator. Anything else is
 * "changed, undecided": it counts as reached but as neither a win nor a loss.
 */
export function classifyReplayAbItem(item: Pick<ReplayAbItemInput, 'arms' | 'measures'>): ReplayAbClassification {
  const { A, B } = item.arms;
  if (A.status !== 'ok' && B.status !== 'ok') return { changed: false, verdict: 'both-failed', decidedBy: 'none' };
  // One arm delivering nothing is a loss for that arm. It stays in the denominator.
  if (B.status !== 'ok') return { changed: true, verdict: 'worse', decidedBy: B.status === 'refused' ? 'refusal' : 'error' };
  if (A.status !== 'ok') return { changed: true, verdict: 'improved', decidedBy: A.status === 'refused' ? 'refusal' : 'error' };
  if (A.digest === B.digest) return { changed: false, verdict: 'tie', decidedBy: 'byte-identical' };
  const measures = item.measures;
  if (!measures) return { changed: true, verdict: 'undecided', decidedBy: 'unmeasured' };
  const outside = measures.B.outsideScopeChangedPx - measures.A.outsideScopeChangedPx;
  if (Math.abs(outside) > REPLAY_AB_OUTSIDE_SLACK_PX) {
    return { changed: true, verdict: outside < 0 ? 'improved' : 'worse', decidedBy: 'outside-scope' };
  }
  if (measures.A.truthLoss !== null && measures.B.truthLoss !== null) {
    const truth = measures.B.truthLoss - measures.A.truthLoss;
    if (Math.abs(truth) >= REPLAY_AB_TRUTH_EPSILON) {
      return { changed: true, verdict: truth < 0 ? 'improved' : 'worse', decidedBy: 'truth' };
    }
  }
  const witness = defects(measures.B) - defects(measures.A);
  if (witness !== 0) return { changed: true, verdict: witness < 0 ? 'improved' : 'worse', decidedBy: 'witness' };
  const votes = measures.signalVotes.B - measures.signalVotes.A;
  if (votes !== 0) return { changed: true, verdict: votes > 0 ? 'improved' : 'worse', decidedBy: 'signals' };
  return { changed: true, verdict: 'undecided', decidedBy: 'none' };
}

/** Exact one-sided sign test: P(X >= successes) for X ~ Binomial(trials, 1/2). */
export function signTestOneSided(successes: number, trials: number): number {
  if (!Number.isInteger(successes) || !Number.isInteger(trials) || successes < 0 || trials < 0 || successes > trials) {
    throw new Error('Sign test needs 0 <= successes <= trials.');
  }
  if (trials === 0) return 1;
  let coefficient = 1;
  let tail = 0;
  for (let k = 0; k <= trials; k += 1) {
    if (k >= successes) tail += coefficient;
    coefficient = coefficient * (trials - k) / (k + 1);
  }
  return tail / 2 ** trials;
}

export interface ReplayAbPhotoCounts {
  readonly changed: number;
  readonly improved: number;
  readonly worse: number;
  /** Photos holding both an improved and a worse item: excluded from the sign test. */
  readonly mixed: number;
}

/**
 * One vote per source photo. Several captures of one photo are not independent evidence, so a
 * photo is improved only when it has an improved item and no worse one (and the reverse).
 */
export function clusterReplayAbByPhoto(
  items: readonly Readonly<{ photo: string; classification: ReplayAbClassification }>[],
): ReplayAbPhotoCounts {
  const photos = new Map<string, { improved: number; worse: number }>();
  for (const item of items) {
    if (!item.classification.changed) continue;
    const entry = photos.get(item.photo) ?? { improved: 0, worse: 0 };
    if (item.classification.verdict === 'improved') entry.improved += 1;
    if (item.classification.verdict === 'worse') entry.worse += 1;
    photos.set(item.photo, entry);
  }
  let improved = 0, worse = 0, mixed = 0;
  for (const entry of photos.values()) {
    if (entry.improved && entry.worse) mixed += 1;
    else if (entry.improved) improved += 1;
    else if (entry.worse) worse += 1;
  }
  return { changed: photos.size, improved, worse, mixed };
}

export interface ReplayAbTotals {
  readonly captures: number;
  readonly changed: number;
  readonly ties: number;
  readonly improved: number;
  readonly worse: number;
  readonly undecided: number;
  readonly bothFailed: number;
  readonly stale: number;
  readonly photos: ReplayAbPhotoCounts;
  /** One-sided p that B is better, over changed photos with a single direction. */
  readonly signTestP: number;
  /** One-sided p that B is worse, same photos. */
  readonly signTestPWorse: number;
}

export interface ReplayAbItemRow extends ReplayAbItemInput {
  readonly classification: ReplayAbClassification;
  readonly stale: boolean;
}

export interface ReplayAbReportInput {
  readonly arms: Readonly<Record<ReplayAbArmName, Readonly<{ revision: string; imageId: string | null }>>>;
  readonly evaluatorRevision: string | null;
  readonly memory: string;
  readonly workers: number;
  readonly wallMs: number;
  readonly loadAverage: Readonly<{ start: number; end: number }> | null;
  readonly staleAfterLandings: number;
  readonly items: readonly ReplayAbItemInput[];
  readonly ranking?: ReplayAbRanking;
}

export interface ReplayAbReport {
  readonly schemaVersion: 1;
  readonly headline: string;
  readonly reach: 'reached' | 'no-evidence';
  readonly ranking: ReplayAbRanking;
  /** Layer competitions each arm ran over all captures; present in `compete` ranking only. */
  readonly competitionsRun?: Readonly<Record<ReplayAbArmName, number>>;
  /** Captures (both splits) whose verdict came from the draft comparator; compete ranking only, present when there are any. */
  readonly signalDecided?: number;
  readonly arms: ReplayAbReportInput['arms'];
  readonly sameRevision: boolean;
  readonly evaluatorRevision: string | null;
  readonly memory: string;
  readonly workers: number;
  readonly wallMs: number;
  readonly loadAverage: ReplayAbReportInput['loadAverage'];
  readonly staleAfterLandings: number;
  readonly totals: ReplayAbTotals;
  readonly splits: Readonly<Record<ReplayAbSplit, ReplayAbTotals>>;
  readonly staleDetail: Readonly<{ olderThanThreshold: number; unknownAge: number; withStalePicks: number; rankDisagreements: number }>;
  /** Per-item rows for the tune split only. The check split is reported as totals. */
  readonly items: readonly ReplayAbItemRow[];
  readonly judgeCalls: 0;
  readonly modelCalls: 0;
  readonly paidCalls: 0;
}

function isStale(staleness: ReplayAbStaleness, staleAfterLandings: number): boolean {
  return staleness.ageLandings === null || staleness.ageLandings > staleAfterLandings || staleness.stalePicks > 0;
}

function totalsOf(rows: readonly ReplayAbItemRow[]): ReplayAbTotals {
  const count = (verdict: ReplayAbVerdict) => rows.filter(row => row.classification.verdict === verdict).length;
  const photos = clusterReplayAbByPhoto(rows);
  const decided = photos.improved + photos.worse;
  return {
    captures: rows.length,
    changed: rows.filter(row => row.classification.changed).length,
    ties: count('tie'),
    improved: count('improved'),
    worse: count('worse'),
    undecided: count('undecided'),
    bothFailed: count('both-failed'),
    stale: rows.filter(row => row.stale).length,
    photos,
    signTestP: signTestOneSided(photos.improved, decided),
    signTestPWorse: signTestOneSided(photos.worse, decided),
  };
}

const formatP = (p: number) => (p >= 0.9995 ? '1.000' : p.toFixed(3));

export function replayAbHeadline(totals: ReplayAbTotals): string {
  return `changed drafts ${totals.changed} of ${totals.captures}; improved ${totals.improved}, worse ${totals.worse}, `
    + `sign-test p=${formatP(totals.signTestP)}; stale ${totals.stale}`;
}

export const REPLAY_AB_NO_EVIDENCE = 'no evidence: the bank does not reach this change';
export const REPLAY_AB_NO_COMPETITION = 'no evidence: no changed capture ran a layer competition in either arm (ranking compete)';
export const REPLAY_AB_SIGNALS_CAVEAT = 'Caveat: a "signals" verdict is the production draft comparator (compareRemovalDrafts) voting on a '
  + 'witness tie; the development choice bank scored that comparator worse than random as a general ranker, so treat it as undecided.';

export function buildReplayAbReport(input: ReplayAbReportInput): ReplayAbReport {
  const rows: ReplayAbItemRow[] = input.items.map(item => ({
    ...item,
    classification: classifyReplayAbItem(item),
    stale: isStale(item.staleness, input.staleAfterLandings),
  }));
  const totals = totalsOf(rows);
  const tune = rows.filter(row => row.split === 'tune');
  const check = rows.filter(row => row.split === 'check');
  const ranking = input.ranking ?? 'source';
  const competitionsOf = (row: ReplayAbItemRow, arm: ReplayAbArmName) => {
    const outcome = row.arms[arm];
    return outcome.status === 'ok' ? outcome.competitionsRun : 0;
  };
  const competitions = (arm: ReplayAbArmName) => rows.reduce((sum, row) => sum + competitionsOf(row, arm), 0);
  const competitionsRun = ranking === 'compete' ? { A: competitions('A'), B: competitions('B') } : null;
  // Source ranking keeps the report it had before compete ranking existed, key for key.
  const signalDecided = ranking === 'compete' ? rows.filter(row => row.classification.decidedBy === 'signals').length : 0;
  // In compete ranking a change that no competition produced did not exercise the ranking this mode exists to test,
  // so reach needs a changed capture that ran a competition in at least one arm; another capture's competitions do not count.
  const reached = competitionsRun
    ? rows.some(row => row.classification.changed && competitionsOf(row, 'A') + competitionsOf(row, 'B') > 0)
    : totals.changed > 0;
  return {
    schemaVersion: 1,
    headline: competitionsRun
      ? `ranking compete, competitions A ${competitionsRun.A}, B ${competitionsRun.B}; ${replayAbHeadline(totals)}`
      : replayAbHeadline(totals),
    reach: reached ? 'reached' : 'no-evidence',
    ranking,
    ...(competitionsRun ? { competitionsRun } : {}),
    ...(signalDecided ? { signalDecided } : {}),
    arms: input.arms,
    sameRevision: input.arms.A.revision === input.arms.B.revision && input.arms.A.imageId === input.arms.B.imageId,
    evaluatorRevision: input.evaluatorRevision,
    memory: input.memory,
    workers: input.workers,
    wallMs: input.wallMs,
    loadAverage: input.loadAverage,
    staleAfterLandings: input.staleAfterLandings,
    totals,
    splits: { tune: totalsOf(tune), check: totalsOf(check) },
    staleDetail: {
      olderThanThreshold: rows.filter(row => row.staleness.ageLandings !== null && row.staleness.ageLandings > input.staleAfterLandings).length,
      unknownAge: rows.filter(row => row.staleness.ageLandings === null).length,
      withStalePicks: rows.filter(row => row.staleness.stalePicks > 0).length,
      rankDisagreements: rows.reduce((sum, row) => sum + row.staleness.rankDisagreements, 0),
    },
    // Check-split rows never leave this function: a lane tuning on per-item check results would overfit the bank.
    items: tune,
    judgeCalls: 0,
    modelCalls: 0,
    paidCalls: 0,
  };
}

/** 0 = report written; 2 = `--require-reach` and no capture ran the change. */
export function replayAbExitCode(report: ReplayAbReport, options: Readonly<{ requireReach: boolean }>): 0 | 2 {
  return options.requireReach && report.reach === 'no-evidence' ? 2 : 0;
}

function splitLine(name: string, totals: ReplayAbTotals): string {
  return `- ${name}: ${totals.captures} captures, changed ${totals.changed}, improved ${totals.improved}, worse ${totals.worse}, `
    + `undecided ${totals.undecided}, failed in both arms ${totals.bothFailed}; photos improved ${totals.photos.improved}, `
    + `worse ${totals.photos.worse}, mixed ${totals.photos.mixed}; sign-test p=${formatP(totals.signTestP)}`;
}

const fixed = (value: number | null, digits = 2) => (value === null ? '-' : value.toFixed(digits));

function armCell(row: ReplayAbItemRow, arm: ReplayAbArmName): string {
  const outcome = row.arms[arm];
  if (outcome.status !== 'ok') return outcome.status;
  const measures = row.measures?.[arm];
  if (!measures) return 'ok';
  const kinds = [...new Set(measures.layers.flatMap(layer => layer.witnessKinds))].join('+') || 'clean';
  const residue = measures.layers.length ? Math.max(...measures.layers.map(layer => layer.residue)) : null;
  return `witness ${kinds}; residue ${fixed(residue)}; outside ${measures.outsideScopeChangedPx} px; truth ${fixed(measures.truthLoss)}`;
}

export function renderReplayAbMarkdown(report: ReplayAbReport): string {
  const { totals } = report;
  const lines = [report.headline];
  if (report.competitionsRun && report.reach === 'no-evidence'
    && (totals.changed > 0 || report.competitionsRun.A + report.competitionsRun.B === 0)) {
    lines.push(REPLAY_AB_NO_COMPETITION);
  } else if (report.reach === 'no-evidence') {
    lines.push(report.sameRevision && totals.ties === totals.captures && totals.captures > 0
      ? `A/A: ${totals.ties} of ${totals.captures} byte ties (same revision and sandbox image in both arms)`
      : REPLAY_AB_NO_EVIDENCE);
  }
  lines.push(
    '',
    '# Paired frozen replay',
    '',
    `- Arm A (baseline) ${report.arms.A.revision.slice(0, 12)}, arm B (candidate) ${report.arms.B.revision.slice(0, 12)}; `
      + `measures from evaluator ${report.evaluatorRevision?.slice(0, 12) ?? 'unknown'}`,
    `- Sandbox memory ${report.memory}, ranking ${report.ranking}, ${report.workers} worker(s) per arm, `
      + `${(report.wallMs / 1000).toFixed(1)} s wall`
      + (report.loadAverage ? `, load ${report.loadAverage.start.toFixed(1)} -> ${report.loadAverage.end.toFixed(1)}` : ''),
    `- Model calls ${report.modelCalls}, judge calls ${report.judgeCalls}, paid calls ${report.paidCalls}`,
    `- Byte ties ${totals.ties}, undecided ${totals.undecided}, failed in both arms ${totals.bothFailed}`,
    ...(report.ranking === 'compete' ? [`- ${REPLAY_AB_SIGNALS_CAVEAT}`] : []),
    `- Photos: changed ${totals.photos.changed}, improved ${totals.photos.improved}, worse ${totals.photos.worse}, `
      + `mixed ${totals.photos.mixed}; p(better)=${formatP(totals.signTestP)}, p(worse)=${formatP(totals.signTestPWorse)}`,
    `- Stale: ${report.staleDetail.olderThanThreshold} older than ${report.staleAfterLandings} landings, `
      + `${report.staleDetail.unknownAge} of unknown age, ${report.staleDetail.withStalePicks} with stale rank picks; `
      + `captured-vs-source pick disagreements ${report.staleDetail.rankDisagreements}`,
    '',
    '## Splits',
    '',
    splitLine('tune', report.splits.tune),
    `${splitLine('check', report.splits.check)} (totals only)`,
  );
  const changed = report.items.filter(row => row.classification.changed);
  if (changed.length) {
    lines.push('', '## Changed items (tune)', '', '| Item | Family | Verdict | Decided by | A | B | Changed px |', '|---|---|---|---|---|---|---|');
    for (const row of changed) {
      lines.push(`| ${row.id} | ${row.family} | ${row.classification.verdict} | ${row.classification.decidedBy} | `
        + `${armCell(row, 'A')} | ${armCell(row, 'B')} | ${row.measures?.changedPixels ?? '-'} |`);
    }
  }
  const losses = changed.filter(row => row.classification.verdict === 'worse');
  if (losses.length) {
    lines.push('', '## Losses: look at each one at 1:1', '');
    for (const row of losses) {
      const failure = row.arms.B.status !== 'ok' ? ` Arm B ${row.arms.B.status}: ${row.arms.B.message}` : '';
      lines.push(`- ${row.id}:${failure} ${row.measures?.cropFiles.length ? row.measures.cropFiles.join(' , ') : 'no crop (one arm produced no draft)'}`);
    }
  }
  return `${lines.join('\n')}\n`;
}
