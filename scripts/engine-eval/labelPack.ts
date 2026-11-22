import { digest, type ArchiveCoverage, type CalibrationOutput, type describeTone } from './calibrationData';
import { JUDGE_FAMILIES, type CheckLabel, type JudgeFamily } from './calibrationJudge';
import type { CalibrationVote } from './rejudge';

export type ToneReadings = ReadonlyMap<string, Awaited<ReturnType<typeof describeTone>>>;
type Stratum = 'ready-but-failed' | 'judge-vs-judge' | 'judge-vs-measure' | 'clear-pass' | 'clear-fail';
const STRATA: readonly Stratum[] = ['judge-vs-measure', 'judge-vs-judge', 'ready-but-failed', 'clear-pass', 'clear-fail'];
export const CONTESTED_LIMIT = 0.15;

export interface LabelPackItem {
  readonly output: CalibrationOutput;
  readonly blindId: string;
  readonly stratum: Stratum;
}

type Phase = CalibrationVote['phase'];
type VotesByOutput = ReadonlyMap<string, readonly CalibrationVote[]>;

export function indexVotes(votes: readonly CalibrationVote[]): VotesByOutput {
  const successful = new Map<string, CalibrationVote>();
  for (const vote of votes) {
    if (vote.error !== null || vote.checks === null) continue;
    const key = JSON.stringify([vote.outputId, vote.family, vote.phase, vote.repeat]);
    if (successful.has(key)) throw new Error('Duplicate successful calibration vote.');
    successful.set(key, vote);
  }
  const result = new Map<string, CalibrationVote[]>();
  for (const vote of successful.values()) {
    const group = result.get(vote.outputId) ?? [];
    group.push(vote);
    result.set(vote.outputId, group);
  }
  return result;
}

export function repeatMajority(labels: readonly CheckLabel[]): CheckLabel | null {
  if (labels.length !== 3) return null;
  return labels.find(label => labels.filter(other => other === label).length >= 2) ?? 'uncertain';
}

export function unanimousReference(labels: readonly (CheckLabel | null)[]): CheckLabel | 'contested' | null {
  if (labels.length !== JUDGE_FAMILIES.length) return null;
  return agreement(labels);
}

function agreement(labels: readonly (CheckLabel | null)[]): CheckLabel | 'contested' | null {
  const first = labels[0];
  if (first == null || labels.some(label => label === null)) return null;
  return labels.every(label => label === first) ? first : 'contested';
}

export function acceptanceCheck(majorities: readonly (CheckLabel | null)[], contestedShare: number | null) {
  if (majorities.length !== JUDGE_FAMILIES.length || majorities.some(label => label === null)
    || contestedShare === null || contestedShare > CONTESTED_LIMIT) return 'excluded';
  return majorities.filter(label => label === 'pass').length >= 2 ? 'pass' : 'fail';
}

function votesFor(index: VotesByOutput, output: CalibrationOutput, family: JudgeFamily, check: string, phase: Phase) {
  return (index.get(output.id) ?? [])
    .filter(vote => vote.family === family && vote.phase === phase)
    .flatMap(vote => vote.checks?.find(result => result.id === check)?.label ?? []);
}

export function majoritiesFor(index: VotesByOutput, output: CalibrationOutput, id: string, families: readonly JudgeFamily[] = JUDGE_FAMILIES) {
  return families.map(family => repeatMajority(votesFor(index, output, family, id, 'rejudge')));
}

function strataFor(output: CalibrationOutput, index: VotesByOutput, tone: ToneReadings, families: readonly JudgeFamily[]): readonly Stratum[] {
  const groups: Stratum[] = [];
  const majorities = output.task.rubric.map(check => majoritiesFor(index, output, check.id, families));
  const numeric = tone.get(output.id)?.label;
  if (numeric && numeric !== 'uncertain' && majorities[0]?.some(label => label && label !== 'uncertain' && label !== numeric)) groups.push('judge-vs-measure');
  if (majorities.some(labels => new Set(labels.filter(label => label !== null)).size > 1)) groups.push('judge-vs-judge');
  if (output.ready && output.savedPass === false) groups.push('ready-but-failed');
  if (majorities.every(labels => labels.every(label => label === 'pass'))) groups.push('clear-pass');
  const references = majorities.map(agreement);
  if (references.includes('fail') && references.every(label => label === 'pass' || label === 'fail')) groups.push('clear-fail');
  return groups;
}

export function selectLabelPack(
  outputs: readonly CalibrationOutput[], votes: readonly CalibrationVote[], tone: ToneReadings,
  size = 60, families: readonly JudgeFamily[] = JUDGE_FAMILIES,
): LabelPackItem[] {
  if (new Set(families).size !== families.length || families.length < 2) throw new Error('Sampling requires two or more distinct judge families.');
  const index = indexVotes(votes);
  const candidates = outputs.map(output => ({
    output, strata: strataFor(output, index, tone, families), order: digest(`sample/${output.id}`),
  })).sort((a, b) => a.order.localeCompare(b.order));
  const chosen: LabelPackItem[] = [];
  const seen = new Set<string>();
  const take = (stratum: Stratum, count: number) => {
    const byTask = new Map<string, number>();
    for (const item of chosen.filter(item => item.stratum === stratum)) {
      byTask.set(item.output.task.id, (byTask.get(item.output.task.id) ?? 0) + 1);
    }
    while (count > 0 && chosen.length < size) {
      const next = candidates.filter(item => item.strata.includes(stratum) && !seen.has(item.output.pixels))
        .sort((a, b) => (byTask.get(a.output.task.id) ?? 0) - (byTask.get(b.output.task.id) ?? 0))[0];
      if (!next) return;
      const { output } = next;
      chosen.push({ output, stratum, blindId: digest(`blind-label/${output.id}`).slice(0, 24) });
      seen.add(output.pixels);
      byTask.set(output.task.id, (byTask.get(output.task.id) ?? 0) + 1);
      count--;
    }
  };
  // Reserve each group a share before filling space left by scarce disagreements.
  for (const stratum of STRATA) take(stratum, Math.floor(size / STRATA.length));
  while (chosen.length < size) {
    const before = chosen.length;
    for (const stratum of STRATA) take(stratum, 1);
    if (before === chosen.length) break;
  }
  return chosen.sort((a, b) => a.blindId.localeCompare(b.blindId));
}

const specificTypes: Readonly<Record<string, string>> = {
  'interior-realism': 'interior realism', 'glass-plausibility': 'glass appearance',
  'hardware-preserved': 'hardware detail', 'people-room-preserved': 'outside preservation',
  'floor-shadow': 'composite integration', 'lighting-match': 'composite integration', 'edge-integration': 'composite integration',
  'people-and-product-intact': 'product and people preservation', 'red-text-gone': 'text removal', 'red-custom-gone': 'text removal',
  'doors-and-locks-intact': 'product preservation', 'us-mail-plate-intact': 'hardware detail',
  'background-preserved': 'outside preservation', 'bronze-mailbox-faithful': 'product preservation',
  'hardware-and-labels': 'hardware detail', 'outside-unchanged': 'outside preservation',
  'silver-doors-faithful': 'product preservation', 'outgoing-and-usmail': 'hardware detail',
  'badge-removed': 'badge removal', 'locker-unchanged': 'product preservation', 'clean-background': 'cleanup quality',
  'corner-clean': 'cleanup quality', 'target-dimensions': 'dimensions', sharpness: 'sharpness',
  'no-invented-detail': 'hardware detail', 'product-fidelity': 'product preservation',
  'dark-blue-finish': 'color change', 'geometry-faithful': 'product preservation',
};

const numberedTypes: Readonly<Record<string, readonly string[]>> = {
  'old-badge': ['badge removal', 'cleanup quality', 'product preservation'],
  'overlay-text': ['text removal', 'cleanup quality', 'product preservation'],
  background: ['background replacement', 'product preservation', 'cleanup quality'],
  framing: ['dimensions and background', 'framing', 'product preservation', 'badge removal'],
  catalogue: ['dimensions and background', 'framing', 'product preservation', 'badge removal'],
  exposure: ['tone change', 'hardware detail', 'outside preservation'],
  'color-variant': ['color change', 'color coverage', 'product preservation'],
  straighten: ['straightening and dimensions', 'product and people preservation', 'framing'],
  glass: ['glass appearance', 'product preservation', 'outside preservation'],
  composite: ['composite integration', 'product preservation', 'outside preservation'],
  'F01-corner-specks': ['cleanup quality', 'badge removal', 'product preservation'],
  'F02-less-dark-navy': ['tone change', 'color change', 'product preservation'],
  'E05-both-margin-captions': ['text removal', 'outside preservation', 'product preservation'],
};

export function checkType(task: CalibrationOutput['task'], id: string): string {
  const slot = /^check-([1-9]\d*)$/.exec(id);
  return specificTypes[id] ?? (slot ? (numberedTypes[task.id] ?? numberedTypes[task.category])?.[Number(slot[1]) - 1] : undefined)
    ?? `${task.id}/${id}`;
}

interface Counts { successes: number; trials: number }

function tally<K>(rows: Map<K, Counts>, key: K, success: boolean) {
  const counts = rows.get(key) ?? { successes: 0, trials: 0 };
  counts.successes += Number(success);
  counts.trials++;
  rows.set(key, counts);
}

const percent = (n: number) => `${(100 * n).toFixed(1)}%`;
const fraction = (a: number, b: number) => b ? `${a}/${b} (${percent(a / b)})` : '—';
const rate = (count?: Counts) => count ? fraction(count.successes, count.trials) : '—';

export function wilson95(successes: number, trials: number): readonly [number, number] | null {
  if (!trials) return null;
  const p = successes / trials;
  const z = 1.959963984540054;
  const scale = 1 + z ** 2 / trials;
  const middle = p + z ** 2 / (2 * trials);
  const half = z * Math.sqrt(p * (1 - p) / trials + z ** 2 / (4 * trials ** 2));
  return [Math.max(0, (middle - half) / scale), Math.min(1, (middle + half) / scale)];
}

export function renderCalibrationReport(
  outputs: readonly CalibrationOutput[], coverage: readonly ArchiveCoverage[],
  votes: readonly CalibrationVote[], tone: ToneReadings, pack: readonly LabelPackItem[],
): string {
  const index = indexVotes(votes);
  const pairs = [[0, 1], [0, 2], [1, 2]] as const;
  const flips = JUDGE_FAMILIES.map(() => new Map<string, Counts>());
  const disagreement = pairs.map(() => new Map<string, Counts>());
  const types = [...new Set(outputs.flatMap(output => output.task.rubric.map(check => checkType(output.task, check.id))))].sort();
  const sensitivity = new Map<JudgeFamily, Counts>();
  const specificity = new Map<JudgeFamily, Counts>();
  const contested = new Map<string, Counts>();
  const contestedItems: string[] = [];
  const acceptance = new Map<string, Counts>();
  const labelledCheckCount = pack.reduce((total, { output }) => total + output.task.rubric.length, 0);
  let unanimousUncertain = 0;
  for (const output of outputs) {
    for (const check of output.task.rubric) {
      const type = checkType(output.task, check.id);
      const labels = JUDGE_FAMILIES.map(family => votesFor(index, output, family, check.id, 'rejudge'));
      labels.forEach((series, index) => {
        if (series.length !== 3) return;
        const changed = new Set(series).size > 1;
        tally(flips[index]!, type, changed);
        tally(flips[index]!, 'All checks', changed);
      });
      const majorities = labels.map(repeatMajority);
      pairs.forEach(([a, b], index) => {
        if (majorities[a] === null || majorities[b] === null) return;
        const split = majorities[a] !== majorities[b];
        tally(disagreement[index]!, type, split);
        tally(disagreement[index]!, 'All checks', split);
      });
    }
  }
  for (const { output, blindId } of pack) {
    for (const check of output.task.rubric) {
      const type = checkType(output.task, check.id);
      const labels = JUDGE_FAMILIES.map(family => votesFor(index, output, family, check.id, 'label')[0] ?? null);
      const reference = unanimousReference(labels);
      if (reference === null) continue;
      tally(contested, type, reference === 'contested');
      tally(contested, 'All checks', reference === 'contested');
      if (reference === 'contested') {
        contestedItems.push(`| ${blindId} | ${type} | ${check.id} | ${labels.join(' | ')} |`);
        continue;
      }
      if (reference === 'uncertain') {
        unanimousUncertain++;
        continue;
      }
      const majorities = majoritiesFor(index, output, check.id);
      JUDGE_FAMILIES.forEach((family, familyIndex) => {
        if (majorities[familyIndex] !== null) tally(reference === 'pass' ? sensitivity : specificity, family, majorities[familyIndex] === reference);
      });
    }
  }
  const completePack = labelledCheckCount > 0 && contested.get('All checks')?.trials === labelledCheckCount;
  if (completePack) {
    for (const output of outputs) {
      for (const check of output.task.rubric) {
        const type = checkType(output.task, check.id);
        const observed = contested.get(type);
        const verdict = acceptanceCheck(majoritiesFor(index, output, check.id), observed ? observed.successes / observed.trials : null);
        if (verdict !== 'excluded') tally(acceptance, type, verdict === 'pass');
      }
    }
  }
  const toneRows = outputs.flatMap(output => {
    const reading = tone.get(output.id);
    if (!reading) return [];
    const labels = majoritiesFor(index, output, 'check-1');
    const comparable = labels.map(label => reading.label === 'uncertain' || label === null || label === 'uncertain' ? '—' : label === reading.label ? 'agrees' : 'conflict');
    return [`| ${output.archive + 1} / ${output.runKey} | ${reading.sourceCode.toFixed(2)} → ${reading.resultCode.toFixed(2)} | ${reading.target} | ${reading.error.toFixed(2)} | ${reading.label} | ${output.savedTonePass === null ? '—' : output.savedTonePass ? 'pass' : 'fail'} | ${labels.map((label, i) => label === null ? '—' : `${label} (${comparable[i]})`).join(' | ')} |`];
  });
  const packCounts = STRATA.map(stratum => `| ${stratum} | ${pack.filter(item => item.stratum === stratum).length} |`);
  return [
    '### model consensus, not human ground truth',
    '',
    'This DEV calibration reuses saved photo bytes. One flip is a check whose three fresh calls from the same family do not all agree. Pairwise disagreement compares three-call family majorities for the same check and includes uncertain labels. Missing or errored turns are absent from comparison denominators.',
    '',
    '| Archive | DEV receipts | Saved outputs |',
    '| --- | ---: | ---: |',
    ...coverage.map((entry, i) => `| ${i + 1} | ${entry.receipts} | ${entry.outputs} |`),
    '',
    '| Judge | Rejudge calls admitted / planned | Label calls admitted / planned | Recorded errors |',
    '| --- | ---: | ---: | ---: |',
    ...JUDGE_FAMILIES.map(family => {
      const completed = votes.filter(vote => vote.family === family && vote.error === null);
      return `| ${family} | ${completed.filter(vote => vote.phase === 'rejudge').length}/${outputs.length * 3} | ${completed.filter(vote => vote.phase === 'label').length}/${pack.length} | ${votes.filter(vote => vote.family === family && vote.error !== null).length} |`;
    }),
    '',
    '| Check type | Sol flips | Gemini flips | Claude flips | Sol / Gemini differ | Sol / Claude differ | Gemini / Claude differ |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...['All checks', ...types].map(type => `| ${type} | ${[...flips, ...disagreement].map(series => rate(series.get(type))).join(' | ')} |`),
    '',
    '#### E10 measured tone and visual brightening',
    '',
    'The deterministic label uses the registered luma target error. At or below 3 code values passes, and at or above 11 fails. Intermediate values are uncertain. Absolute target error and visible brightening are different observations.',
    '',
    '| Output | Source → result luma | Target | Error | Measure | Saved Sol | New Sol | Gemini | Claude |',
    '| --- | --- | ---: | ---: | --- | --- | --- | --- | --- |',
    ...toneRows,
    '',
    '#### Blind reference and contested checks',
    '',
    ...(!completePack ? ['The three-family label pass is incomplete. Acceptance remains uncalibrated.', ''] : []),
    '| Pack stratum | Distinct outputs |',
    '| --- | ---: |',
    ...packCounts,
    '',
    'Sensitivity and specificity compare each family’s rejudge majority with the separate unanimous label pass. A family contributes to its own reference through its fresh label. These rates describe agreement on an enriched sample. Unanimous uncertain checks are outside the sensitivity and specificity denominators.',
    '',
    '| Family | Sensitivity on unanimous passes | Specificity on unanimous fails | Contested share |',
    '| --- | ---: | ---: | ---: |',
    ...JUDGE_FAMILIES.map(family => `| ${family} | ${rate(sensitivity.get(family))} | ${rate(specificity.get(family))} | ${rate(contested.get('All checks'))} |`),
    '',
    `Unanimous uncertain checks: ${unanimousUncertain}. A check passes when at least two family majorities pass. Exclude types above 15% observed contested. Types with no complete labels are uncalibrated. The 95% Wilson intervals are descriptive for this stratified pack, with related checks and photos.`,
    '',
    '| Check type | Contested / labelled | 95% Wilson interval | Acceptance status | Rejudge checks passing |',
    '| --- | ---: | --- | --- | ---: |',
    ...['All checks', ...types].map(type => {
      const count = contested.get(type);
      const interval = count ? wilson95(count.successes, count.trials) : null;
      const status = !completePack || !count ? 'uncalibrated'
        : type === 'All checks' ? 'descriptive' : count.successes / count.trials > CONTESTED_LIMIT ? 'excluded' : 'eligible';
      return `| ${type} | ${rate(count)} | ${interval ? `${percent(interval[0])}–${percent(interval[1])}` : '—'} | ${status} | ${rate(acceptance.get(type))} |`;
    }),
    '',
    '| Contested item | Check type | Rubric ID | Sol | Gemini | Claude |',
    '| --- | --- | --- | --- | --- | --- |',
    ...contestedItems,
    '',
  ].join('\n');
}
