import { execFile } from 'node:child_process';
import { normalize } from 'node:path';
import { promisify } from 'node:util';
import {
  GENERAL_IMAGE_TYPED_FAMILY_ALLOWLIST,
  type GeneralImageTypedCoverageFamily,
} from '@/lib/automation/generalImage/operationRegistry';
import type { EvalQueueItem } from './evalPlan';
import type { RubricObservation } from './score';
import type { AssumedCanaryScore } from './taskTiers';
import type { EvalTaskDefinition } from './types';

const runExecFile = promisify(execFile);

export type EvalFamily = EvalTaskDefinition['category'];

export const ALL_EVAL_FAMILIES: readonly EvalFamily[] = Object.freeze([
  'background',
  'catalogue',
  'color-variant',
  'composite',
  'exposure',
  'framing',
  'glass',
  'mark-removal',
  'old-badge',
  'overlay-text',
  'straighten',
  'upscale',
]);

const EVAL_FAMILY_SET = new Set<string>(ALL_EVAL_FAMILIES);

/**
 * Fixed per-family regression sentinels (one r1 repeat each, keeping catalogue's repeat together).
 * Each sentinel is a non-canary task that exercises its family's route so a broken route surfaces
 * quickly without running the entire unrelated family.
 */
export const FAMILY_REGRESSION_SENTINELS: Readonly<Record<EvalFamily, readonly string[]>> = Object.freeze({
  background: ['E06-grommet-white'],
  catalogue: ['E15-ten-photo-catalogue'],
  'color-variant': ['E12-tan-locker-navy'],
  composite: ['L-grounding-easy'],
  exposure: ['E10-brighten-dark-blue'],
  framing: ['D-frame-square', 'E08-square-single-locker'],
  glass: ['H02'],
  'mark-removal': ['R06-wood-panel-inventory-label'],
  'old-badge': ['E02-gray-corner-logo'],
  'overlay-text': ['L-mailbox-easy'],
  straighten: ['E14-straighten-crop'],
  upscale: ['T10-upscale-02'],
});

const TYPED_COVERAGE_TO_EVAL_FAMILIES: Readonly<Record<GeneralImageTypedCoverageFamily, readonly EvalFamily[]>> = Object.freeze({
  framing: ['framing', 'straighten'],
  'mark-removal': ['mark-removal'],
  catalogue: ['catalogue'],
  upscale: ['upscale'],
  'overlay-text': ['overlay-text'],
  'color-variant': ['color-variant'],
  'old-badge': ['old-badge'],
  'compound-corner-framing': ['framing', 'old-badge'],
  composite: ['composite'],
  cutout: ['background'],
  'masked-exposure': ['exposure'],
});

const ALLOWLIST_KEYS = new Set<string>(Object.keys(GENERAL_IMAGE_TYPED_FAMILY_ALLOWLIST));

const OPERATION_REGISTRY_PATH = 'src/lib/automation/generalImage/operationRegistry.ts';

const FAMILY_FILE_RULES: readonly Readonly<{ readonly match: (path: string) => boolean; readonly families: readonly EvalFamily[]; readonly label: string }>[] = [
  {
    match: path => path === 'src/lib/automation/generalImage/framing.ts'
      || path === 'src/lib/marketplace/resample.ts'
      || path === 'src/lib/selection/subjectBackgroundFill.ts',
    families: ['framing', 'straighten'],
    label: 'framing/straighten executor',
  },
  {
    match: path => path === 'src/lib/automation/generalImage/operationRemoval.ts'
      || path === 'scripts/generalImageWorker/measuredMarkRemoval.ts'
      || path === 'scripts/generalImageWorker/measuredMarkRemoval.py'
      || /^scripts\/generalImageWorker\/lama[^/]*\.(?:ts|py)$/.test(path),
    families: ['mark-removal'],
    label: 'mark-removal executor',
  },
  {
    match: path => path.startsWith('scripts/catalogue/')
      || /^src\/lib\/automation\/generalImage\/method[^/]*\.ts$/.test(path)
      || /^scripts\/generalImageWorker\/(?:method|collection)[^/]*\.ts$/.test(path),
    families: ['catalogue'],
    label: 'catalogue executor',
  },
  {
    match: path => /^src\/lib\/automation\/generalImage\/upscale[^/]*\.ts$/.test(path),
    families: ['upscale'],
    label: 'upscale executor',
  },
  {
    match: path => path === 'scripts/generalImageWorker/glassPaneCount.ts'
      || path === 'scripts/generalImageWorker/glassPaneImageEdit.ts'
      || path === 'scripts/generalImageWorker/glassRecess.py',
    families: ['glass'],
    label: 'glass executor',
  },
  {
    match: path => path === 'src/lib/automation/generalImage/recolorResidue.ts',
    families: ['color-variant'],
    label: 'color-variant executor',
  },
  {
    match: path => path === 'scripts/generalImageWorker/compositeQuality.ts'
      || path === 'scripts/generalImageWorker/contactShadow.py'
      || path === 'scripts/generalImageWorker/floorShadowComposite.py'
      || path === 'scripts/generalImageWorker/harmonizeSubject.py'
      || path === 'scripts/generalImageWorker/defringeSubjectEdges.py'
      || path === 'scripts/generalImageWorker/defringeComponentBench.py',
    families: ['composite'],
    label: 'composite executor',
  },
  {
    match: path => path === 'scripts/generalImageWorker/marketplaceCutout.py'
      || path === 'scripts/generalImageWorker/marketplaceCutoutChild.py',
    families: ['background'],
    label: 'background cutout executor',
  },
  {
    match: path => path === 'src/lib/automation/generalImage/overlayStrokeFootprint.ts'
      || path === 'src/lib/automation/generalImage/overlayStructureGate.ts'
      || path === 'src/lib/automation/generalImage/overlayTextGuard.ts',
    families: ['overlay-text'],
    label: 'overlay-text executor',
  },
];

function isNonEnginePath(path: string): boolean {
  return path.startsWith('docs/')
    || path.startsWith('.codex/')
    || path.startsWith('scripts/engine-eval/')
    || path.startsWith('tests/')
    || path === 'CHANGELOG.md'
    || path === 'PLAN.md'
    || path === 'AGENTS.md'
    || path === 'scripts/README.md'
    || path === 'scripts/bundle-baseline.json'
    || path === 'scripts/featureProjects/workingSet/editor-source.json'
    || /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path)
    || /_test\.py$/.test(path);
}

/**
 * Extracts families toggled in `GENERAL_IMAGE_TYPED_FAMILY_ALLOWLIST` from a `-U0` unified diff
 * of `operationRegistry.ts`. Returns `null` when any non-comment line outside the allowlist changed
 * so shared registry edits fail closed to a full engine-wide score.
 */
export function parseOperationRegistryAllowlistDiff(diffText: string): readonly EvalFamily[] | null {
  const families = new Set<EvalFamily>();
  let sawEdit = false;
  const allowlistLine = /^[+-]\s*(?:'([a-z-]+)'|([a-z]+))\s*:\s*(?:true|false)\s*,?\s*(?:\/\/.*)?$/;
  for (const rawLine of diffText.split('\n')) {
    if (!rawLine || rawLine.startsWith('diff ') || rawLine.startsWith('index ')
      || rawLine.startsWith('--- ') || rawLine.startsWith('+++ ') || rawLine.startsWith('@@')) {
      continue;
    }
    if (!rawLine.startsWith('+') && !rawLine.startsWith('-')) continue;
    const body = rawLine.slice(1).trim();
    if (!body || body.startsWith('//') || body.startsWith('*') || body.startsWith('/*')) continue;
    sawEdit = true;
    const match = allowlistLine.exec(rawLine);
    const key = match?.[1] ?? match?.[2];
    if (!key || !ALLOWLIST_KEYS.has(key)) return null;
    for (const family of TYPED_COVERAGE_TO_EVAL_FAMILIES[key as GeneralImageTypedCoverageFamily]) {
      families.add(family);
    }
  }
  return sawEdit && families.size > 0 ? [...families].sort() : null;
}

export interface DerivedScoreScope {
  readonly mode: 'family-scoped' | 'full';
  readonly families: readonly EvalFamily[];
  readonly reasons: readonly string[];
  readonly engineWideFiles: readonly string[];
}

export function deriveScoreScopeFromDiff(input: {
  readonly changedFiles: readonly string[];
  readonly operationRegistryDiff?: string;
}): DerivedScoreScope {
  const families = new Set<EvalFamily>();
  const reasons: string[] = [];
  const engineWideFiles: string[] = [];

  for (const rawPath of input.changedFiles) {
    const path = rawPath.trim();
    if (!path || isNonEnginePath(path)) continue;
    if (path === OPERATION_REGISTRY_PATH) {
      const allowlistFamilies = input.operationRegistryDiff
        ? parseOperationRegistryAllowlistDiff(input.operationRegistryDiff)
        : null;
      if (!allowlistFamilies) {
        engineWideFiles.push(path);
        continue;
      }
      for (const family of allowlistFamilies) families.add(family);
      reasons.push(`allowlist toggle in ${path} -> ${allowlistFamilies.join(', ')}`);
      continue;
    }
    const rule = FAMILY_FILE_RULES.find(candidate => candidate.match(path));
    if (!rule) {
      engineWideFiles.push(path);
      continue;
    }
    for (const family of rule.families) families.add(family);
    reasons.push(`${rule.label} (${path}) -> ${rule.families.join(', ')}`);
  }

  if (engineWideFiles.length > 0) {
    return {
      mode: 'full',
      families: ALL_EVAL_FAMILIES,
      reasons: [`engine-wide files changed: ${engineWideFiles.join(', ')}`],
      engineWideFiles,
    };
  }
  if (families.size === 0 || families.size >= ALL_EVAL_FAMILIES.length) {
    return {
      mode: 'full',
      families: ALL_EVAL_FAMILIES,
      reasons: families.size === 0 ? ['no family-specific routing or executor diff detected'] : ['all families affected'],
      engineWideFiles: [],
    };
  }
  return {
    mode: 'family-scoped',
    families: [...families].sort(),
    reasons,
    engineWideFiles: [],
  };
}

export async function inspectScoreScopeGitDiff(comparisonMain: string, head: string): Promise<DerivedScoreScope> {
  const { stdout: filesOut } = await runExecFile('git', ['diff', '--name-only', '-z', '--no-renames', comparisonMain, head, '--']);
  const changedFiles = filesOut.split('\0').filter(Boolean);
  let operationRegistryDiff = '';
  if (changedFiles.includes(OPERATION_REGISTRY_PATH)) {
    const { stdout } = await runExecFile('git', ['diff', '-U0', comparisonMain, head, '--', OPERATION_REGISTRY_PATH]);
    operationRegistryDiff = stdout;
  }
  return deriveScoreScopeFromDiff({ changedFiles, operationRegistryDiff });
}

export function parseScopedFamilies(rawValues: readonly string[]): readonly EvalFamily[] {
  const parsed = new Set<EvalFamily>();
  for (const raw of rawValues) {
    const family = raw.trim();
    if (!family) continue;
    if (!EVAL_FAMILY_SET.has(family)) {
      throw new Error(`Unknown --scope-families value "${family}". Valid families: ${ALL_EVAL_FAMILIES.join(', ')}.`);
    }
    parsed.add(family as EvalFamily);
  }
  if (parsed.size === 0) {
    throw new Error(`--scope-families requires at least one family (${ALL_EVAL_FAMILIES.join(', ')}).`);
  }
  return [...parsed].sort();
}

export interface RegressionSentinelSelection {
  readonly family: EvalFamily;
  readonly taskId: string;
  readonly runKeys: readonly string[];
  readonly trials: number;
}

export interface ScopedDevPlan {
  readonly mode: 'family-scoped' | 'full';
  readonly targetFamilies: readonly EvalFamily[];
  readonly targetItems: readonly EvalQueueItem[];
  readonly regressionItems: readonly EvalQueueItem[];
  readonly plannedItems: readonly EvalQueueItem[];
  readonly targetAssumedCanaries: readonly AssumedCanaryScore[];
  readonly regressionSentinels: readonly RegressionSentinelSelection[];
  readonly targetDistinctPhotos: number;
}

/**
 * Builds a family-scoped dev schedule: runs every non-canary repeat of the target families in full
 * plus one fixed regression sentinel repeat (`r1`) for every other family present in the cohort.
 */
export function planScopedDevItems(
  allNonCanaryItems: readonly EvalQueueItem[],
  targetFamilies: readonly EvalFamily[],
  assumedCanaries: readonly AssumedCanaryScore[],
  canaryFamilyByTaskId: ReadonlyMap<string, EvalFamily>,
  mode: 'sequential' | 'screen' = 'sequential',
): ScopedDevPlan {
  const presentFamilies = [...new Set(allNonCanaryItems.map(item => item.task.category))].sort();
  const targetSet = new Set<EvalFamily>(targetFamilies.filter(family => presentFamilies.includes(family)));
  if (targetSet.size === 0) {
    throw new Error(`None of the requested scoped families (${targetFamilies.join(', ')}) exist in the active development cohort.`);
  }
  const fullTargetItems = allNonCanaryItems.filter(item => targetSet.has(item.task.category));
  const targetItems = mode === 'screen'
    ? fullTargetItems.filter(item => item.runTag === 'r1')
    : fullTargetItems;
  const targetAssumedCanaries = assumedCanaries.filter(canary => {
    const family = canaryFamilyByTaskId.get(canary.taskId);
    return family !== undefined && targetSet.has(family);
  });

  const regressionItems: EvalQueueItem[] = [];
  const regressionSentinels: RegressionSentinelSelection[] = [];
  for (const family of presentFamilies) {
    if (targetSet.has(family)) continue;
    const candidates = FAMILY_REGRESSION_SENTINELS[family];
    const r1ByFamily = allNonCanaryItems.filter(item => item.task.category === family && item.runTag === 'r1');
    const chosenTaskId = candidates.find(id => r1ByFamily.some(item => item.task.id === id))
      ?? r1ByFamily[0]?.task.id;
    if (!chosenTaskId) continue;
    const chosen = r1ByFamily.filter(item => item.task.id === chosenTaskId);
    regressionItems.push(...chosen);
    regressionSentinels.push({
      family,
      taskId: chosenTaskId,
      runKeys: chosen.map(item => item.runKey),
      trials: chosen.length,
    });
  }

  const targetDistinctPhotos = new Set(targetItems.map(item => normalize(item.task.photoPaths[item.photoIndex]!))).size;
  return {
    mode: regressionSentinels.length === 0 ? 'full' : 'family-scoped',
    targetFamilies: [...targetSet].sort(),
    targetItems,
    regressionItems,
    plannedItems: [...targetItems, ...regressionItems],
    targetAssumedCanaries,
    regressionSentinels,
    targetDistinctPhotos,
  };
}

export interface RegressionSentinelOutcome {
  readonly family: EvalFamily;
  readonly taskId: string;
  readonly trials: number;
  readonly baselineDelivered: number;
  readonly candidateDelivered: number;
  readonly baselineMeanRubric: number;
  readonly candidateMeanRubric: number;
  readonly difference: number;
  readonly alarm: boolean;
  readonly reason: string | null;
}

const SENTINEL_RUBRIC_DROP_ALARM = -0.5;

/**
 * Evaluates fixed non-target regression sentinels against the registered baseline arm's matching
 * trials, flagging delivery loss or a material rubric drop that indicates a broken route.
 */
export function evaluateRegressionSentinels(
  sentinels: readonly RegressionSentinelSelection[],
  baseline: ReadonlyMap<string, RubricObservation>,
  candidate: ReadonlyMap<string, RubricObservation>,
): { readonly families: readonly RegressionSentinelOutcome[]; readonly alarms: readonly RegressionSentinelOutcome[] } {
  const families: RegressionSentinelOutcome[] = [];
  for (const sentinel of sentinels) {
    const matched = sentinel.runKeys.filter(key => baseline.has(key) && candidate.has(key));
    if (!matched.length) continue;
    const baseRows = matched.map(key => baseline.get(key)!);
    const candRows = matched.map(key => candidate.get(key)!);
    const baselineDelivered = baseRows.filter(row => row.delivered).length;
    const candidateDelivered = candRows.filter(row => row.delivered).length;
    const baselineMeanRubric = baseRows.reduce((sum, row) => sum + row.rubric, 0) / baseRows.length;
    const candidateMeanRubric = candRows.reduce((sum, row) => sum + row.rubric, 0) / candRows.length;
    const difference = candidateMeanRubric - baselineMeanRubric;
    const deliveryDrop = candidateDelivered < baselineDelivered;
    const rubricDrop = difference <= SENTINEL_RUBRIC_DROP_ALARM;
    const alarm = deliveryDrop || rubricDrop;
    const reason = deliveryDrop
      ? `delivery dropped (${candidateDelivered}/${matched.length} vs baseline ${baselineDelivered}/${matched.length})`
      : rubricDrop
        ? `rubric dropped ${difference.toFixed(4)} (${candidateMeanRubric.toFixed(4)} vs baseline ${baselineMeanRubric.toFixed(4)})`
        : null;
    families.push({
      family: sentinel.family,
      taskId: sentinel.taskId,
      trials: matched.length,
      baselineDelivered,
      candidateDelivered,
      baselineMeanRubric,
      candidateMeanRubric,
      difference,
      alarm,
      reason,
    });
  }
  return { families, alarms: families.filter(row => row.alarm) };
}
