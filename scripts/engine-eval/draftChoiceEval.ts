/**
 * Draft-choice meter. `oracleBudget.ts --dump-candidates <private dir>` saves, per planted case, every draft the
 * main-arm competition rendered together with its truth loss. This file reads that dump back and scores a selector
 * by regret (chosen loss minus the best dumped loss), on CPU and without Docker.
 *
 * Run it on the saved banks before and after any change to how a removal draft is chosen (`compareRemovalDrafts`,
 * `chooseRemovalFinalist`, the physical ranking): the "live finalist replay" row and its table by rule go through that
 * code. It scores the marked pixels only, so look at the changed pictures too.
 *
 * A selector sees a `DraftChoiceView` only: the photo before the edit, the matte and the drafts. Truth losses live
 * on `DraftChoiceTruthCase`, which no selector is handed, so a selector cannot learn from the planted answer.
 */
import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  buildRemovalSurroundModel, compareRemovalDrafts, measureRemovalDraftSignals,
} from '@/lib/automation/generalImage/sources/removalDraftSignals';
import {
  chooseRemovalFinalist, finalistDisagreement, leadsOnEveryAxis, rastersIdenticalInRoi,
  type PhysicalCandidate, type RemovalFinalistChoice,
} from '@/lib/automation/generalImage/sources/compete';
import { measureRingContrastMatch } from '@/lib/automation/generalImage/measuredVerification';
import { computePhotoPhysicsProfile } from '@/lib/automation/generalImage/photoPhysicsProfile';
import { physicalQualityMatte, type PhysicalDraftFeatures } from '@/lib/automation/generalImage/sources/physicalDraftFeatures';
import { developmentSplit } from './developmentSplit';
import { developmentPath } from './removalPhysicsBank';
import { isEntryModule } from '../lib/isEntryModule';

export const DRAFT_CHOICE_DUMP_VERSION = 1;
/** The dump is rendered at the worker memory a person gets. A dump made with more is refused on load. */
export const DRAFT_CHOICE_DUMP_MEMORY = '512m';
/** Same screen as the error-budget study: a region error above this is visible. */
const VISIBLE_RGB_MAE = 5;
const EPSILON = 1e-9;
const CASE_ID = /^[a-z0-9][a-z0-9-]*$/;

export interface DraftChoiceTruth {
  readonly ink: number;
  readonly shadow: number | null;
  readonly loss: number;
  readonly outsideChanged: number;
}

export interface DraftChoiceTruthCandidate {
  readonly id: string;
  readonly hardChecks: boolean;
  readonly truth: DraftChoiceTruth;
}

/** Everything needed to score a choice. Selectors never receive this. */
export interface DraftChoiceTruthCase {
  readonly id: string;
  readonly group: string;
  readonly sourceSha256: string;
  /** The draft main delivered when the dump was made, or null when it delivered none. */
  readonly mainChoice: string | null;
  readonly noDraft: DraftChoiceTruth;
  readonly candidates: readonly DraftChoiceTruthCandidate[];
  /**
   * With `oracleBudget.ts --finalist-path`: the draft the ranker-configured production route delivered (previews
   * shared, ranking deferred; the signal rule decides, a signal tie keeps the leader), or null for no draft. Its truth
   * is scored from that route's own output, which a grain finish can make differ from the dumped draft of the same id.
   */
  readonly productionChoice?: string | null;
  readonly productionTruth?: DraftChoiceTruth;
  readonly productionPath?: DraftChoiceProductionPath;
}

/** How the production finalist was reached; `oracleBudget.ts` `classifyFinalistPath` documents each label. */
export type DraftChoiceProductionPath = 'rerun-differs' | 'ranker' | 'signal-challenger' | 'leader-kept';

export interface DraftChoiceViewCandidate {
  readonly id: string;
  /** Text after the last colon of the id, for example `lama` or `donor`. */
  readonly route: string;
  readonly hardChecks: boolean;
  readonly raster: Raster;
  /** The physical ranking's measurements of this draft, when the dump recorded them. */
  readonly physical?: PhysicalDraftFeatures;
}

/** What a selector may read. It carries no truth value. */
export interface DraftChoiceView {
  readonly before: Raster;
  readonly matte: ResolvedMatte;
  readonly candidates: readonly DraftChoiceViewCandidate[];
  readonly physical?: DraftChoicePhysicalContext;
}

export interface DraftChoiceCase {
  readonly truth: DraftChoiceTruthCase;
  /** Null when the case came from a table of losses and has no rasters. */
  readonly view: DraftChoiceView | null;
  /** How many competitions the case ran. Signals fit one matte, so a case with more than one has no view. */
  readonly frames: number;
}

export type DraftSelector = (view: DraftChoiceView) => string | null;
export type DraftChooser = (item: DraftChoiceCase) => string | null;

export interface DraftChoiceDumpCandidate extends DraftChoiceTruthCandidate {
  readonly digest: string;
  readonly raster: Raster;
  readonly physical?: PhysicalDraftFeatures;
}

/** Case-level context of the physical ranking (an infinite penalty is stored in JSON as null): what every draft's features were measured against. */
export interface DraftChoicePhysicalContext {
  readonly noiseFloor: number;
  readonly witnesses: number;
  readonly ringContamination: number | null;
  /** The draft the physical ranking put first, or null when none was ranked. */
  readonly leader: string | null;
  /** True when compete.ts took the corner fast path and never ran the physical ranking. */
  readonly fastPathTaken: boolean;
}

export interface DraftChoiceDumpCase extends Omit<DraftChoiceTruthCase, 'candidates'> {
  readonly before: Raster;
  readonly matte: ResolvedMatte;
  readonly frames: number;
  readonly candidates: readonly DraftChoiceDumpCandidate[];
  readonly physical?: DraftChoicePhysicalContext;
}

export interface DraftChoiceManifest {
  readonly version: number;
  readonly revision: string;
  readonly image: string;
  readonly memory: string;
  readonly complete: boolean;
  readonly cases: readonly { readonly id: string; readonly candidates: number }[];
  /** Cases whose sandbox was killed (for example at the memory limit): no drafts, kept out of every number. */
  readonly skipped?: readonly { readonly id: string; readonly reason: string }[];
}

const VARIANT_SUFFIX = /-v[0-9]+-s[0-9]+$/;
/** The registered case a seeded plant variant (`<case>-v<k>-s<seed>`) was planted from; a base case is its own base. */
export const baseCaseId = (id: string) => id.replace(VARIANT_SUFFIX, '');

type StoredCandidate = DraftChoiceTruthCandidate & {
  readonly digest: string; readonly rasterSha256: string; readonly box: PixelRect | null;
  readonly physical?: PhysicalDraftFeatures;
};
type StoredCase = Omit<DraftChoiceTruthCase, 'candidates'> & {
  readonly version: number; readonly frames: number; readonly width: number; readonly height: number;
  readonly beforeSha256: string;
  readonly matte: { readonly roi: PixelRect; readonly reliable: boolean; readonly edge?: 'open' | 'bounded';
    readonly admitsEdgeWrites?: true };
  readonly candidates: readonly StoredCandidate[];
  readonly physical?: DraftChoicePhysicalContext;
};

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

/**
 * Resolves the directory a dump is written to. Dumps hold photo pixels, so the directory must be absolute, must not
 * reach a held-out folder through any link, and must lie outside the repository.
 */
export async function privateDumpDirectory(directory: string, repository: string): Promise<string> {
  if (!isAbsolute(directory)) throw new Error('Supply an absolute private directory for the candidate dump.');
  const resolved = await developmentPath(directory, true);
  const inside = relative(await developmentPath(repository), resolved);
  if (!inside || (!inside.startsWith('..') && !isAbsolute(inside))) {
    throw new Error('Write the candidate dump outside the repository: it holds photo pixels.');
  }
  return resolved;
}

async function writeAtomic(path: string, data: string | Uint8Array) {
  await writeFile(path + '.tmp', data, { mode: 0o600 });
  await rename(path + '.tmp', path);
}

function changedBox(before: Raster, after: Raster): PixelRect | null {
  let x0 = before.width, y0 = before.height, x1 = -1, y1 = -1;
  for (let y = 0; y < before.height; y++) {
    for (let x = 0; x < before.width; x++) {
      const i = (y * before.width + x) * 4;
      if (before.data[i] === after.data[i] && before.data[i + 1] === after.data[i + 1]
          && before.data[i + 2] === after.data[i + 2] && before.data[i + 3] === after.data[i + 3]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** Writes one case. A draft is stored as the box of pixels that differ from `before`, which restores it exactly. */
export async function writeDraftChoiceCase(directory: string, item: DraftChoiceDumpCase): Promise<void> {
  if (!CASE_ID.test(item.id)) throw new Error(`Unexpected case id ${item.id}.`);
  const { before, matte } = item;
  const pixels = matte.roi.width * matte.roi.height;
  if (matte.alpha.length !== pixels || matte.band.length !== pixels) throw new Error(`${item.id} has a malformed matte.`);
  const folder = join(directory, item.id);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await writeAtomic(join(folder, 'before.rgba.gz'), gzipSync(before.data));
  await writeAtomic(join(folder, 'matte-alpha.gz'), gzipSync(matte.alpha));
  await writeAtomic(join(folder, 'matte-band.gz'), gzipSync(matte.band));
  const candidates: StoredCandidate[] = [];
  for (const [index, candidate] of item.candidates.entries()) {
    const { raster, ...rest } = candidate;
    if (raster.width !== before.width || raster.height !== before.height) {
      throw new Error(`${item.id} draft ${candidate.id} is not on the working grid.`);
    }
    const box = changedBox(before, raster);
    if (box) {
      const crop = new Uint8Array(box.width * box.height * 4);
      for (let y = 0; y < box.height; y++) {
        const from = ((box.y + y) * raster.width + box.x) * 4;
        crop.set(raster.data.subarray(from, from + box.width * 4), y * box.width * 4);
      }
      await writeAtomic(join(folder, `candidate-${index}.rgba.gz`), gzipSync(crop));
    }
    candidates.push({ ...rest, rasterSha256: sha256(raster.data), box });
  }
  const stored: StoredCase = {
    version: DRAFT_CHOICE_DUMP_VERSION, id: item.id, group: item.group, sourceSha256: item.sourceSha256,
    mainChoice: item.mainChoice, noDraft: item.noDraft, frames: item.frames,
    width: before.width, height: before.height, beforeSha256: sha256(before.data),
    matte: { roi: matte.roi, reliable: matte.reliable, ...(matte.edge ? { edge: matte.edge } : {}),
      ...(matte.admitsEdgeWrites ? { admitsEdgeWrites: true as const } : {}) },
    candidates,
    ...(item.physical ? { physical: item.physical } : {}),
    ...(item.productionTruth ? {
      productionChoice: item.productionChoice ?? null, productionTruth: item.productionTruth,
      ...(item.productionPath ? { productionPath: item.productionPath } : {}),
    } : {}),
  };
  // Written last: a case folder without case.json is an interrupted write.
  await writeAtomic(join(folder, 'case.json'), JSON.stringify(stored, null, 2) + '\n');
}

export async function writeDraftChoiceManifest(directory: string, manifest: Omit<DraftChoiceManifest, 'version'>) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  await writeAtomic(join(directory, 'manifest.json'),
    JSON.stringify({ version: DRAFT_CHOICE_DUMP_VERSION, ...manifest }, null, 2) + '\n');
}

async function readChecked(path: string, length: number, expectedSha256?: string): Promise<Uint8Array> {
  const data = new Uint8Array(gunzipSync(await readFile(path)));
  if (data.length !== length) throw new Error(`${path} has ${data.length} bytes, expected ${length}.`);
  if (expectedSha256 && sha256(data) !== expectedSha256) throw new Error(`${path} does not match its recorded digest.`);
  return data;
}

/** True when the case was written completely (case.json is the last file of a case). */
export async function hasDraftChoiceCase(directory: string, id: string): Promise<boolean> {
  return readFile(join(directory, id, 'case.json')).then(() => true, () => false);
}

async function loadCase(directory: string, id: string): Promise<DraftChoiceCase> {
  if (!CASE_ID.test(id)) throw new Error(`Unexpected case id ${id}.`);
  const folder = join(directory, id);
  const stored = JSON.parse(await readFile(join(folder, 'case.json'), 'utf8')) as StoredCase;
  if (stored.version !== DRAFT_CHOICE_DUMP_VERSION || stored.id !== id) throw new Error(`${id} is not a version ${DRAFT_CHOICE_DUMP_VERSION} case.`);
  const { width, height } = stored;
  const before: Raster = { width, height, data: await readChecked(join(folder, 'before.rgba.gz'), width * height * 4, stored.beforeSha256) };
  const pixels = stored.matte.roi.width * stored.matte.roi.height;
  const matte: ResolvedMatte = {
    ...stored.matte,
    alpha: await readChecked(join(folder, 'matte-alpha.gz'), pixels),
    band: await readChecked(join(folder, 'matte-band.gz'), pixels),
  };
  const candidates: DraftChoiceViewCandidate[] = [];
  for (const [index, candidate] of stored.candidates.entries()) {
    const data = before.data.slice();
    const { box } = candidate;
    if (box) {
      const crop = await readChecked(join(folder, `candidate-${index}.rgba.gz`), box.width * box.height * 4);
      for (let y = 0; y < box.height; y++) {
        data.set(crop.subarray(y * box.width * 4, (y + 1) * box.width * 4), ((box.y + y) * width + box.x) * 4);
      }
    }
    if (sha256(data) !== candidate.rasterSha256) throw new Error(`${id} draft ${candidate.id} does not match its recorded digest.`);
    candidates.push(Object.freeze({
      id: candidate.id, route: routeOf(candidate.id),
      hardChecks: candidate.hardChecks, raster: { width, height, data },
      ...(candidate.physical ? { physical: candidate.physical } : {}),
    }));
  }
  return {
    truth: {
      id, group: stored.group, sourceSha256: stored.sourceSha256, mainChoice: stored.mainChoice, noDraft: stored.noDraft,
      candidates: stored.candidates.map(({ id: candidateId, hardChecks, truth }) => ({ id: candidateId, hardChecks, truth })),
      ...(stored.productionTruth ? {
        productionChoice: stored.productionChoice ?? null, productionTruth: stored.productionTruth,
        ...(stored.productionPath ? { productionPath: stored.productionPath } : {}),
      } : {}),
    },
    view: stored.frames <= 1
      ? Object.freeze({ before, matte, candidates, ...(stored.physical ? { physical: stored.physical } : {}) }) : null,
    frames: stored.frames,
  };
}

/** Reads the manifest and then each case it names. It never lists a directory. */
export async function loadDraftChoiceDump(directory: string, options: { allowIncomplete?: boolean } = {}) {
  const root = await developmentPath(directory);
  const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')) as DraftChoiceManifest;
  if (manifest.version !== DRAFT_CHOICE_DUMP_VERSION) throw new Error('Unsupported candidate dump version.');
  if (manifest.memory !== DRAFT_CHOICE_DUMP_MEMORY) {
    throw new Error(`The dump was rendered at ${manifest.memory}; only ${DRAFT_CHOICE_DUMP_MEMORY} dumps are scored.`);
  }
  if (!manifest.complete && !options.allowIncomplete) throw new Error('The candidate dump is incomplete.');
  const cases: DraftChoiceCase[] = [];
  for (const entry of manifest.cases) {
    const item = await loadCase(root, entry.id);
    if (item.truth.candidates.length !== entry.candidates) throw new Error(`${entry.id} lost candidates after the dump.`);
    cases.push(item);
  }
  return { manifest, cases };
}

const compareTruth = (a: DraftChoiceTruth, b: DraftChoiceTruth) => a.loss - b.loss || a.outsideChanged - b.outsideChanged;
const visible = (truth: DraftChoiceTruth) => Math.max(truth.ink, truth.shadow ?? 0) > VISIBLE_RGB_MAE;

function best(item: DraftChoiceTruthCase): DraftChoiceTruthCandidate | null {
  return item.candidates.length
    ? item.candidates.reduce((low, next) => compareTruth(next.truth, low.truth) < 0 ? next : low) : null;
}

function truthOf(item: DraftChoiceTruthCase, choice: string | null): DraftChoiceTruth {
  if (choice === null) return item.noDraft;
  const found = item.candidates.find(candidate => candidate.id === choice);
  if (!found) throw new Error(`${item.id}: the selector chose ${choice}, which is not one of the drafts.`);
  return found.truth;
}

/** The route oracle of the error-budget study: the dumped draft with the lowest truth loss. Regret 0 by definition. */
export const truthBestChooser: DraftChooser = item => best(item.truth)?.id ?? null;
export const recordedMainChooser: DraftChooser = item => item.truth.mainChoice;

/** Uniform choice among the dumped drafts from a fixed seed, as the "no skill" reference. */
export function randomChooser(seed: number): DraftChooser {
  let state = seed >>> 0;
  return item => {
    // mulberry32
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const unit = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    const { candidates } = item.truth;
    return candidates.length ? candidates[Math.floor(unit * candidates.length)]!.id : null;
  };
}

export function selectorChooser(selector: DraftSelector): DraftChooser {
  return item => {
    if (!item.view) throw new Error(`${item.truth.id} has no rasters for a selector to read.`);
    return selector(item.view);
  };
}

/**
 * The production pairwise order (`compareRemovalDrafts`) run as a tournament over every dumped draft. Drafts that
 * pass the hard checks are taken in order of signal penalty; a later draft replaces the holder only when the
 * production comparison decides for it, and a tie keeps the holder. The live competition applies the same comparison
 * to its two finalists only, after its own physical ranking, so this number describes the comparison, not the
 * whole competition.
 */
export const signalTournamentSelector: DraftSelector = view => {
  const passing = view.candidates.filter(candidate => candidate.hardChecks);
  const pool = passing.length ? passing : view.candidates;
  if (!pool.length) return null;
  const model = buildRemovalSurroundModel(view.before, view.matte);
  const sigma = computePhotoPhysicsProfile(view.before).sigmaFlat ?? 1;
  const measured = pool.map((candidate, index) => ({
    candidate, index, signals: measureRemovalDraftSignals(view.before, candidate.raster, view.matte, model, sigma),
  })).sort((a, b) => a.signals.penalty - b.signals.penalty || a.index - b.index);
  let holder = measured[0]!;
  for (const challenger of measured.slice(1)) {
    if (compareRemovalDrafts(holder.signals, challenger.signals).challengerWins) holder = challenger;
  }
  return holder.candidate.id;
};

/** How the live route settles a saved case. `ranker` is a signal tie: live asks the model, the replay keeps the leader. */
export type FinalistReplayPath = RemovalFinalistChoice['decidedBy'] | 'ranker' | 'uncontested' | 'recorded';

export interface FinalistReplay {
  readonly choice: string | null;
  readonly path: FinalistReplayPath;
  /** The two finalists, when the pair was contested. */
  readonly leader?: string;
  readonly challenger?: string;
}

/**
 * What the ranker-configured live route picks on a saved case with today's code, so a change to the draft choice can be
 * scored on every bank without Docker: the drafts are ordered by the saved physical penalty and the pair goes through
 * the steps of `runLayerCompetition` itself. The recorded choice stands where the dump has no ranking, took the corner
 * path, or delivered a draft the ranking did not put first (a structural recovery, which live also keeps).
 */
export function replayFinalistChoice({ truth, view }: DraftChoiceCase): FinalistReplay {
  const recorded = { choice: truth.mainChoice, path: 'recorded' } as const;
  if (!view?.physical || view.physical.fastPathTaken) return recorded;
  const { before, matte } = view;
  const sigma = computePhotoPhysicsProfile(before).sigmaFlat;
  const passing = view.candidates.filter(candidate => candidate.hardChecks);
  const ranked = (passing.length ? passing : view.candidates).flatMap(({ id, raster, physical }) => physical ? [{ id, raster, physical }] : [])
    // JSON stores an infinite penalty as null.
    .sort((a, b) => (a.physical.penalty ?? Infinity) - (b.physical.penalty ?? Infinity));
  const [first, second] = ranked.filter((entry, i) => !ranked.slice(0, i).some(other =>
    rastersIdenticalInRoi(other.raster, entry.raster, matte.roi)));
  if (!first || first.id !== truth.mainChoice) return recorded;
  const uncontested = { choice: first.id, path: 'uncontested' } as const;
  if (!second || !passing.length) return uncontested;
  const quality = physicalQualityMatte(before, matte) ?? matte;
  const candidate = ({ id, raster, physical }: typeof first) => ({
    candidate: { proposal: { id }, raster, score: { ringMatch: measureRingContrastMatch(before, raster, quality, sigma) } },
    penalty: physical.penalty, axes: physical.axes, outerInkResidualPixels: physical.outerInkResidualPixels,
  }) as unknown as PhysicalCandidate;
  const leader = candidate(first), challenger = candidate(second);
  if (leadsOnEveryAxis(leader, challenger)
    || finalistDisagreement(before, first.raster, second.raster, matte.roi).nearIdentical) return uncontested;
  const decided = chooseRemovalFinalist({ baseRaster: before, matte }, leader, challenger, sigma);
  return { choice: decided?.winner.proposal.id ?? first.id, path: decided?.choice.decidedBy ?? 'ranker', leader: first.id, challenger: second.id };
}

/** A smaller difference in truth loss is rounding, not a better or worse draft. */
const REPLAY_LEVEL = 0.3;

/** One line per rule: how often it settled a contested pair, and whether its swaps landed on the better draft. */
export function formatFinalistReplayTable(cases: readonly DraftChoiceCase[], replays: ReadonlyMap<string, FinalistReplay>): string {
  const rules = new Map<FinalistReplayPath, { cases: number; kept: number[]; swapped: number[] }>();
  for (const { truth } of cases) {
    const { path, choice, leader, challenger } = replays.get(truth.id)!;
    const rule = rules.get(path) ?? { cases: 0, kept: [], swapped: [] };
    rule.cases++;
    if (leader !== undefined && challenger !== undefined) {
      const other = choice === leader ? challenger : leader;
      (choice === leader ? rule.kept : rule.swapped).push(truthOf(truth, choice).loss - truthOf(truth, other).loss);
    }
    rules.set(path, rule);
  }
  const verdict = (deltas: readonly number[]) => `${deltas.length} (${deltas.filter(delta => delta < -REPLAY_LEVEL).length} better, `
    + `${deltas.filter(delta => delta > REPLAY_LEVEL).length} worse than the other finalist)`;
  return ['rule: cases, leader kept, challenger swapped in',
    ...[...rules].sort((a, b) => b[1].cases - a[1].cases).map(([path, rule]) => `  ${path}: ${rule.cases}`
      + (rule.kept.length + rule.swapped.length ? `, kept ${verdict(rule.kept)}, swapped ${verdict(rule.swapped)}` : ''))].join('\n');
}

/** Text after the last colon of a draft id, for example `lama` or `donor`. */
const routeOf = (id: string) => id.slice(id.lastIndexOf(':') + 1);

/** What the route prior may read about a draft: its id and whether it passed the hard checks. No truth value. */
export interface RoutePriorDraft {
  readonly id: string;
  readonly hardChecks: boolean;
}

/**
 * A route prior, read from draft ids and hard checks only: when the recorded choice is the single-tone `match-ring`
 * fill and a `lama` draft passed the hard checks, take the `lama` draft; otherwise keep the recorded choice. The
 * physical ranking scores a draft on ring and boundary terms, which a fill built from the ring satisfies by
 * construction. The rule switches on the choice main recorded, which is the physical leader in all but a handful of
 * dumped cases; a fresh dump should count that gap again before the rule is read as "the leader yields".
 */
export function matchRingYieldsToLama(recordedChoice: string | null, drafts: readonly RoutePriorDraft[]): string | null {
  if (recordedChoice === null || routeOf(recordedChoice) !== 'match-ring') return recordedChoice;
  return drafts.find(draft => draft.hardChecks && routeOf(draft.id) === 'lama')?.id ?? recordedChoice;
}

/**
 * `matchRingYieldsToLama` as a meter row. It hands the rule the recorded choice and each draft's id and hard-check
 * result, never a truth record. This row exists to confirm or kill that lead on a fresh dump; no engine code follows
 * it yet.
 */
export const matchRingYieldsToLamaChooser: DraftChooser = ({ truth }) => matchRingYieldsToLama(
  truth.mainChoice, truth.candidates.map(({ id, hardChecks }) => ({ id, hardChecks })));

/** One-sided sign test: the chance of at least `improved` wins among `improved + worse` when neither side is favoured. */
export function signTestP(improved: number, worse: number): number {
  const n = improved + worse;
  if (n === 0) return 1;
  let term = 0.5 ** n, tail = 0;
  for (let k = 0; k <= n; k++) {
    if (k >= improved) tail += term;
    term = term * (n - k) / (k + 1);
  }
  return Math.min(1, tail);
}

export interface DraftChoiceRow {
  readonly id: string; readonly split: 'tune' | 'check'; readonly selectable: boolean;
  readonly choice: string | null; readonly loss: number; readonly mainLoss: number; readonly bestLoss: number;
  readonly regret: number;
  /** True when the recorded main choice is below the visibility screen and this choice is above it. */
  readonly newlyVisible: boolean;
}

export interface DraftChoiceSummary {
  readonly cases: number; readonly photos: number;
  readonly meanLoss: number; readonly meanMainLoss: number; readonly meanBestLoss: number;
  readonly meanRegret: number; readonly maxRegret: number;
  /** Mean over source photos of each photo's mean regret: a photo with many variants counts once. */
  readonly photoMeanRegret: number;
  /** Mean levels gained over the recorded main choice. */
  readonly meanGain: number;
  /** Share of the route-oracle gain over main that the selector captured; null when the oracle gains nothing. */
  readonly gainCaptured: number | null;
  readonly casesImproved: number; readonly casesWorse: number;
  readonly photosImproved: number; readonly photosWorse: number;
  /** Sign test over photos that changed against the recorded main choice. */
  readonly signTestP: number;
  /** Largest loss increase of one case against the recorded main choice. */
  readonly worstCaseLoss: number;
  /** Cases the recorded main choice left below the visibility screen and this choice put above it. */
  readonly newlyVisible: number;
}

function summarize(rows: readonly DraftChoiceRow[], photoOf: ReadonlyMap<string, string>): DraftChoiceSummary {
  const mean = (read: (row: DraftChoiceRow) => number) => rows.length ? rows.reduce((sum, row) => sum + read(row), 0) / rows.length : 0;
  const photos = new Map<string, number>();
  const photoRegret = new Map<string, number[]>();
  for (const row of rows) {
    const photo = photoOf.get(row.id)!;
    photos.set(photo, (photos.get(photo) ?? 0) + row.loss - row.mainLoss);
    photoRegret.set(photo, [...photoRegret.get(photo) ?? [], row.regret]);
  }
  const perPhoto = [...photoRegret.values()].map(values => values.reduce((sum, value) => sum + value, 0) / values.length);
  const photoDeltas = [...photos.values()];
  const photosImproved = photoDeltas.filter(delta => delta < -EPSILON).length;
  const photosWorse = photoDeltas.filter(delta => delta > EPSILON).length;
  const meanMainLoss = mean(row => row.mainLoss), meanBestLoss = mean(row => row.bestLoss), meanLoss = mean(row => row.loss);
  const oracleGain = meanMainLoss - meanBestLoss;
  return {
    cases: rows.length, photos: photos.size, meanLoss, meanMainLoss, meanBestLoss,
    meanRegret: mean(row => row.regret), maxRegret: rows.reduce((max, row) => Math.max(max, row.regret), 0),
    photoMeanRegret: perPhoto.length ? perPhoto.reduce((sum, value) => sum + value, 0) / perPhoto.length : 0,
    meanGain: meanMainLoss - meanLoss,
    gainCaptured: oracleGain > EPSILON ? (meanMainLoss - meanLoss) / oracleGain : null,
    casesImproved: rows.filter(row => row.loss < row.mainLoss - EPSILON).length,
    casesWorse: rows.filter(row => row.loss > row.mainLoss + EPSILON).length,
    photosImproved, photosWorse, signTestP: signTestP(photosImproved, photosWorse),
    worstCaseLoss: rows.reduce((max, row) => Math.max(max, row.loss - row.mainLoss), 0),
    newlyVisible: rows.filter(row => row.newlyVisible).length,
  };
}

/** Regret of one source photo's cases: its registered cases and every seeded variant planted on it. */
export interface DraftChoicePhotoGroup {
  /** First 12 hex digits of the source photo sha256. */
  readonly photo: string;
  readonly baseCases: readonly string[];
  readonly cases: number;
  readonly variants: number;
  readonly meanRegret: number;
  readonly maxRegret: number;
}

export interface DraftChoiceReport {
  /** Per-case rows for the tune split only: the check split is reported as totals so it cannot be tuned on. */
  readonly tuneRows: readonly DraftChoiceRow[];
  /** Regret per source photo, tune photos only (check photos are in the check totals). */
  readonly tunePhotoGroups: readonly DraftChoicePhotoGroup[];
  readonly all: DraftChoiceSummary; readonly tune: DraftChoiceSummary; readonly check: DraftChoiceSummary;
  /** The same totals on cases where at least one dumped draft is below the visibility screen. */
  readonly selectable: { readonly all: DraftChoiceSummary; readonly tune: DraftChoiceSummary; readonly check: DraftChoiceSummary };
}

/** Scores a choice: by default the dumped draft's truth. */
export type DraftChoiceScorer = (item: DraftChoiceTruthCase, choice: string | null) => DraftChoiceTruth;

export function evaluateDraftChoice(cases: readonly DraftChoiceCase[], choose: DraftChooser,
  score: DraftChoiceScorer = truthOf): DraftChoiceReport {
  const photoOf = new Map(cases.map(item => [item.truth.id, item.truth.sourceSha256]));
  if (photoOf.size !== cases.length) throw new Error('Case ids must be unique.');
  const rows = cases.map((item): DraftChoiceRow => {
    const { truth } = item;
    const choice = choose(item);
    const chosen = score(truth, choice), main = truthOf(truth, truth.mainChoice);
    const loss = chosen.loss;
    const bestLoss = (best(truth)?.truth ?? truth.noDraft).loss;
    return {
      id: truth.id, split: developmentSplit(truth.sourceSha256),
      selectable: truth.candidates.some(candidate => !visible(candidate.truth)),
      choice, loss, mainLoss: main.loss, bestLoss, regret: loss - bestLoss,
      newlyVisible: !visible(main) && visible(chosen),
    };
  });
  const part = (keep: (row: DraftChoiceRow) => boolean) => summarize(rows.filter(keep), photoOf);
  const groups = new Map<string, DraftChoiceRow[]>();
  for (const row of rows.filter(item => item.split === 'tune')) {
    const photo = photoOf.get(row.id)!;
    groups.set(photo, [...groups.get(photo) ?? [], row]);
  }
  return {
    tuneRows: rows.filter(row => row.split === 'tune'),
    tunePhotoGroups: [...groups].map(([photo, members]) => ({
      photo: photo.slice(0, 12), baseCases: [...new Set(members.map(row => baseCaseId(row.id)))].sort(),
      cases: members.length, variants: members.filter(row => baseCaseId(row.id) !== row.id).length,
      meanRegret: members.reduce((sum, row) => sum + row.regret, 0) / members.length,
      maxRegret: members.reduce((max, row) => Math.max(max, row.regret), 0),
    })).sort((a, b) => b.meanRegret - a.meanRegret || a.photo.localeCompare(b.photo)),
    all: part(() => true), tune: part(row => row.split === 'tune'), check: part(row => row.split === 'check'),
    selectable: {
      all: part(row => row.selectable), tune: part(row => row.selectable && row.split === 'tune'),
      check: part(row => row.selectable && row.split === 'check'),
    },
  };
}

export const PRODUCTION_FINALIST_ROW = 'production finalist, ranker-configured route (signal rule; ties keep the leader)';

/**
 * The production finalist row: cases dumped with `--finalist-path`, each scored from `productionTruth` (never from the
 * dumped draft of that id). Null when no case carries the fields. Counts the `ranker` cases (a signal tie production
 * sends to the model ranker; this row keeps the leader there) and the `rerun-differs` cases (the arm's pool was not the
 * main arm's, so its choice is from a different pool).
 */
export function evaluateProductionFinalist(cases: readonly DraftChoiceCase[]) {
  const scored = cases.filter(item => item.truth.productionTruth);
  if (!scored.length) return null;
  const count = (path: DraftChoiceProductionPath) => scored.filter(item => item.truth.productionPath === path).length;
  return {
    cases: scored.length, ranker: count('ranker'), rerunDiffers: count('rerun-differs'),
    signalChallenger: count('signal-challenger'), leaderKept: count('leader-kept'),
    report: evaluateDraftChoice(scored, item => item.truth.productionChoice ?? null, item => item.productionTruth!),
  };
}

export interface ProductionFinalistComparison {
  readonly cases: number; readonly photos: number;
  readonly meanLoss: number; readonly meanOtherLoss: number;
  readonly casesImproved: number; readonly casesWorse: number;
  readonly photosImproved: number; readonly photosWorse: number; readonly signTestP: number;
  readonly worstCaseLoss: number;
  /** Cases whose production choice differs between the two dumps. */
  readonly choiceChanged: number;
}

/**
 * Pairs two `--finalist-path` dumps of the same bank (for example main and a branch that changes the finalist rule):
 * "improved" means `other` has a lower production loss than `base`. Refuses dumps whose cases, photos or dumped
 * draft pools differ, since then the two numbers do not describe the same choice.
 */
export function compareProductionFinalists(base: readonly DraftChoiceCase[], other: readonly DraftChoiceCase[]): ProductionFinalistComparison {
  const byId = new Map(other.map(item => [item.truth.id, item.truth]));
  const pool = (truth: DraftChoiceTruthCase) => JSON.stringify(truth.candidates.map(({ id, truth: t }) => [id, t.loss]));
  const deltas: { id: string; photo: string; base: number; other: number; changed: boolean }[] = [];
  for (const { truth } of base) {
    const match = byId.get(truth.id);
    if (!match || match.sourceSha256 !== truth.sourceSha256 || pool(match) !== pool(truth)) {
      throw new Error(`${truth.id}: the two dumps do not hold the same case and drafts.`);
    }
    if (!truth.productionTruth || !match.productionTruth) throw new Error(`${truth.id}: both dumps need --finalist-path.`);
    deltas.push({ id: truth.id, photo: truth.sourceSha256, base: truth.productionTruth.loss, other: match.productionTruth.loss,
      changed: (truth.productionChoice ?? null) !== (match.productionChoice ?? null) });
  }
  if (byId.size !== base.length) throw new Error('The two dumps hold different case sets.');
  const photos = new Map<string, number>();
  for (const row of deltas) photos.set(row.photo, (photos.get(row.photo) ?? 0) + row.other - row.base);
  const photoDeltas = [...photos.values()];
  const photosImproved = photoDeltas.filter(delta => delta < -EPSILON).length;
  const photosWorse = photoDeltas.filter(delta => delta > EPSILON).length;
  const mean = (read: (row: typeof deltas[number]) => number) => deltas.length ? deltas.reduce((sum, row) => sum + read(row), 0) / deltas.length : 0;
  return {
    cases: deltas.length, photos: photos.size, meanLoss: mean(row => row.base), meanOtherLoss: mean(row => row.other),
    casesImproved: deltas.filter(row => row.other < row.base - EPSILON).length,
    casesWorse: deltas.filter(row => row.other > row.base + EPSILON).length,
    photosImproved, photosWorse, signTestP: signTestP(photosImproved, photosWorse),
    worstCaseLoss: deltas.reduce((max, row) => Math.max(max, row.other - row.base), 0),
    choiceChanged: deltas.filter(row => row.changed).length,
  };
}

function parseCsv(text: string): Record<string, string>[] {
  const [header, ...lines] = text.trim().split('\n');
  const names = header!.split(',');
  return lines.map(line => {
    const cells = line.split(',');
    if (cells.length !== names.length) throw new Error('The per-case table has a quoted or malformed row.');
    return Object.fromEntries(names.map((name, i) => [name, cells[i]!]));
  });
}

/**
 * Rebuilds truth-only cases from the committed per-case table of the error-budget study. Each case offers the draft
 * main delivered and the route oracle's draft, so the truth-best choice over them must give back the committed
 * route arm. There are no rasters: selectors cannot run on these cases.
 */
export function draftChoiceCasesFromBudgetCsv(text: string): DraftChoiceCase[] {
  const arms = new Map<string, Map<string, Record<string, string>>>();
  for (const row of parseCsv(text)) {
    if (!arms.has(row.case!)) arms.set(row.case!, new Map());
    arms.get(row.case!)!.set(row.arm!, row);
  }
  return [...arms].map(([id, rows]) => {
    const main = rows.get('main'), route = rows.get('route');
    if (!main || !route) throw new Error(`${id} lacks a main or route row.`);
    const truth = (row: Record<string, string>): DraftChoiceTruth => ({
      ink: Number(row.ink), shadow: row.shadow === '' ? null : Number(row.shadow), loss: Number(row.loss),
      outsideChanged: Number(row.outsideChanged),
    });
    const entry = (row: Record<string, string>) => ({ id: row.digest!, hardChecks: row.hardChecks === 'True', truth: truth(row) });
    const drafts = [main, route].filter(row => row.id !== 'no-draft');
    const candidates = drafts.filter((row, i) => drafts.findIndex(other => other.digest === row.digest) === i).map(entry);
    // A no-draft row scores the untouched marked photo, which is the same in every arm.
    const untouched = [main, route].find(row => row.id === 'no-draft');
    return {
      truth: {
        id, group: main.family!, sourceSha256: main.sourceSha256!,
        mainChoice: main.id === 'no-draft' ? null : main.digest!,
        noDraft: untouched ? truth(untouched) : { ink: Infinity, shadow: null, loss: Infinity, outsideChanged: 0 },
        candidates,
      },
      view: null, frames: 1,
    };
  });
}

const fixed = (value: number | null, digits = 2) => value === null ? 'n/a' : value.toFixed(digits);

export function formatDraftChoiceSummary(label: string, summary: DraftChoiceSummary): string {
  return `${label}: ${summary.cases} cases, ${summary.photos} photos. Photos improved ${summary.photosImproved}, worse `
    + `${summary.photosWorse} against the recorded main choice (sign test p${summary.signTestP < 0.001 ? '<0.001' : `=${fixed(summary.signTestP, 3)}`}); cases improved `
    + `${summary.casesImproved}, worse ${summary.casesWorse}, worst single case +${fixed(summary.worstCaseLoss)}, newly visible ${summary.newlyVisible}. Mean regret `
    + `${fixed(summary.meanRegret)} (max ${fixed(summary.maxRegret)}, per photo ${fixed(summary.photoMeanRegret)}); mean loss ${fixed(summary.meanLoss)} against main `
    + `${fixed(summary.meanMainLoss)} and best ${fixed(summary.meanBestLoss)}; route-oracle gain captured `
    + `${summary.gainCaptured === null ? 'n/a' : `${Math.round(100 * summary.gainCaptured)}%`}.`;
}

export function formatDraftChoiceReport(name: string, report: DraftChoiceReport): string {
  return [
    `## ${name}`,
    formatDraftChoiceSummary('All', report.all),
    formatDraftChoiceSummary('Tune', report.tune),
    formatDraftChoiceSummary('Check (totals only)', report.check),
    formatDraftChoiceSummary('Selectable, all', report.selectable.all),
    formatDraftChoiceSummary('Selectable, tune', report.selectable.tune),
    formatDraftChoiceSummary('Selectable, check (totals only)', report.selectable.check),
    `Tune photo groups (${report.tunePhotoGroups.length}): `
      + report.tunePhotoGroups.map(group => `${group.baseCases.join('+')} ${group.cases} cases (${group.variants} variants) `
        + `regret ${fixed(group.meanRegret)} max ${fixed(group.maxRegret)}`).join('; '),
  ].join('\n');
}

async function main() {
  const { values } = parseArgs({ options: {
    dump: { type: 'string' }, 'budget-csv': { type: 'string' }, study: { type: 'string' },
    seed: { type: 'string', default: '1' }, rows: { type: 'boolean' }, json: { type: 'boolean' },
    // Scores the cases a dump holds so far (a subset run, or a full run still in progress).
    'allow-incomplete': { type: 'boolean' },
    // A second --finalist-path dump of the same bank: pairs its production finalist losses against --dump's.
    'compare-dump': { type: 'string' },
  } });
  const started = performance.now();
  const table = values['budget-csv']
    ? draftChoiceCasesFromBudgetCsv(await readFile(await developmentPath(values['budget-csv']), 'utf8')) : null;
  const reports: Record<string, DraftChoiceReport> = {};
  const notes: string[] = [];
  if (values.dump) {
    const { manifest, cases } = await loadDraftChoiceDump(values.dump, { allowIncomplete: values['allow-incomplete'] });
    if (manifest.skipped?.length) {
      notes.push(`${manifest.skipped.length} cases skipped by the dump (no drafts, left out): `
        + manifest.skipped.map(item => `${item.id} (${item.reason.slice(0, 60)})`).join(', ') + '.');
    }
    const variants = cases.filter(item => baseCaseId(item.truth.id) !== item.truth.id).length;
    if (variants) notes.push(`${variants} of ${cases.length} cases are seeded plant variants; splits and photo groups follow the source photo.`);
    if (!manifest.complete) notes.push(`INCOMPLETE dump: ${cases.length} cases only. These numbers do not describe the 80-case bank.`);
    notes.push(`Dump: ${cases.length} cases, ${cases.reduce((sum, item) => sum + item.truth.candidates.length, 0)} drafts, `
      + `revision ${manifest.revision}, worker ${manifest.image}, ${manifest.memory}.`);
    if (values.study) {
      type StudyCase = { id: string; arms?: { main: { candidates: { id: string }[] } } };
      const study = JSON.parse(await readFile(await developmentPath(values.study), 'utf8')) as { cases: StudyCase[] };
      const expected = new Map(study.cases.flatMap(row => row.arms ? [row as Required<StudyCase>] : []).map(row => [row.id,
        row.arms.main.candidates.map(candidate => candidate.id).filter(id => !id.endsWith('/before-refine'))]));
      const wrong = cases.filter(item => JSON.stringify(expected.get(item.truth.id))
        !== JSON.stringify(item.truth.candidates.map(candidate => candidate.id)));
      if (wrong.length || expected.size !== cases.length) {
        throw new Error(`The dump and the study disagree on the drafts of ${wrong.length} cases (${wrong.slice(0, 5).map(item => item.truth.id).join(', ')}).`);
      }
      notes.push(`Draft ids match the study receipt on ${cases.length} of ${cases.length} cases.`);
    }
    if (table) {
      const committed = new Map(table.map(item => [item.truth.id, evaluateDraftChoice([item], truthBestChooser).all]));
      const same = cases.filter(item => {
        const row = committed.get(item.truth.id);
        const now = evaluateDraftChoice([item], truthBestChooser).all;
        return row && Math.abs(row.meanBestLoss - now.meanBestLoss) < 1e-6 && Math.abs(row.meanMainLoss - now.meanMainLoss) < 1e-6;
      }).length;
      notes.push(`Main and best losses equal the committed table on ${same} of ${cases.length} cases `
        + '(a dump from a later engine revision or worker is expected to differ).');
    }
    const scorable = cases.filter(item => item.view);
    if (scorable.length !== cases.length) {
      notes.push(`${cases.length - scorable.length} cases ran more than one competition and are left out of the signal tournament.`);
    }
    reports['truth-best (route oracle)'] = evaluateDraftChoice(cases, truthBestChooser);
    reports['recorded main choice'] = evaluateDraftChoice(cases, recordedMainChooser);
    reports[`random draft (seed ${values.seed})`] = evaluateDraftChoice(cases, randomChooser(Number(values.seed)));
    reports[`signal tournament (compareRemovalDrafts), ${scorable.length} cases`]
      = evaluateDraftChoice(scorable, selectorChooser(signalTournamentSelector));
    const replays = new Map(cases.map(item => [item.truth.id, replayFinalistChoice(item)]));
    reports[`live finalist replay (a signal tie keeps the leader), ${cases.length} cases`]
      = evaluateDraftChoice(cases, item => replays.get(item.truth.id)!.choice);
    notes.push(`Live finalist replay, ${formatFinalistReplayTable(cases, replays)}`);
    reports['match-ring choice yields to a passing lama draft (route prior, unconfirmed lead)']
      = evaluateDraftChoice(cases, matchRingYieldsToLamaChooser);
    const production = evaluateProductionFinalist(cases);
    if (production) {
      notes.push(`Production finalist (--finalist-path) on ${production.cases} of ${cases.length} cases: `
        + `${production.signalChallenger} signal-challenger, ${production.leaderKept} leader-kept, `
        + `${production.ranker} ranker (signal tie; the row keeps the leader, no ranker called), `
        + `${production.rerunDiffers} rerun-differs (the arm rendered a different pool).`);
      reports[`${PRODUCTION_FINALIST_ROW}, ${production.cases} cases`] = production.report;
    }
    if (values['compare-dump']) {
      const other = await loadDraftChoiceDump(values['compare-dump'], { allowIncomplete: values['allow-incomplete'] });
      const paired = compareProductionFinalists(cases, other.cases);
      notes.push(`Paired production finalist, --dump (revision ${manifest.revision}) against --compare-dump (revision `
        + `${other.manifest.revision}): ${paired.cases} cases, ${paired.photos} photos, choice changed on ${paired.choiceChanged}. `
        + `Mean loss ${fixed(paired.meanLoss)} -> ${fixed(paired.meanOtherLoss)}; cases improved ${paired.casesImproved}, worse `
        + `${paired.casesWorse}, worst single case +${fixed(paired.worstCaseLoss)}; photos improved ${paired.photosImproved}, worse `
        + `${paired.photosWorse} (sign test p${paired.signTestP < 0.001 ? '<0.001' : `=${fixed(paired.signTestP, 3)}`}).`);
    }
  } else if (table) {
    notes.push('Committed per-case table only: two drafts per case (main and route oracle), no rasters.');
    reports['truth-best (route oracle), committed table'] = evaluateDraftChoice(table, truthBestChooser);
  } else {
    throw new Error('Supply --dump <private directory> and/or --budget-csv <per-case table>.');
  }
  const seconds = (performance.now() - started) / 1000;
  if (values.json) {
    process.stdout.write(JSON.stringify({ notes, seconds, reports: Object.fromEntries(Object.entries(reports).map(
      ([name, report]) => [name, values.rows ? report : { ...report, tuneRows: undefined }])) }, null, 2) + '\n');
    return;
  }
  process.stdout.write(notes.join('\n') + '\n\n');
  for (const [name, report] of Object.entries(reports)) {
    process.stdout.write(formatDraftChoiceReport(name, report) + '\n');
    if (values.rows) {
      for (const row of report.tuneRows) {
        process.stdout.write(`  ${row.id} choice=${row.choice ?? 'no-draft'} loss=${fixed(row.loss)} main=${fixed(row.mainLoss)} best=${fixed(row.bestLoss)}\n`);
      }
    }
    process.stdout.write('\n');
  }
  process.stdout.write(`Scored in ${seconds.toFixed(1)} s without Docker.\n`);
}

if (isEntryModule(import.meta.url)) await main();
