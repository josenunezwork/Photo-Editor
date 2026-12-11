/**
 * Post-draft waste over saved live receipts: what the clean-draft rule in layerProgramFlow (measuredFlatAdvisory) would
 * have short-circuited, what it would have cost, and what it would have saved.
 *
 * Reads `<root>/**\/receipt.json` with its `timeline.json` and `model-outputs.json` (agy-cli planner only). Refuses any
 * path naming a held-out or holdout set, and never opens images.
 *
 *   npx vite-node scripts/engine-eval/postDraftWaste.ts -- --root ~/.gimpshop-tools/paid-receipts [--json out.json]
 *
 * Rule levels, narrowest last (the last one is the shipped rule):
 * - `clean`: every pass-1 witness on the first draft reads clean and the first review failed at least one finding, all on
 *   witnessed layers.
 * - `covered`: `clean`, and every failed finding's box lies wholly inside its layer's witnessed matte (FINDING_MARGIN slack).
 * - `flat`: `covered`, and every witness read measures the matte featureless against its surround (FLAT_SCORE_KEYS ~ 0,
 *   retained contour exactly 0).
 *
 * Per level: (a) tasks it fires on; (b) of those, tasks where a later rung was `applied` or a candidate other than the
 * first draft was delivered (the cost of the rule: each is listed); (c) seconds, model turns and paid micros after the
 * first review on the (a) tasks that are not (b).
 */
import { isRecord } from '@/lib/guards';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/** Witness scores that must all read ~0 for the measured-flat rule (mirrors MEASURED_FLAT_SCORE_KEYS in layerProgramFlow). */
export const FLAT_SCORE_KEYS = [
  'haloFraction', 'seamStep', 'surroundStep', 'interiorHighPassStd', 'surroundHighPassStd', 'interiorDeparture',
  'interiorBlotchShare', 'tonalRingFraction', 'labSeamStep', 'chromaSeamStep', 'coherentSeamStep', 'chromaHaloFraction',
] as const;
const FLAT_EPSILON = 1e-6;

export type RuleLevel = 'clean' | 'covered' | 'flat';
export const RULE_LEVELS: readonly RuleLevel[] = ['clean', 'covered', 'flat'];

interface Box { left: number; top: number; right: number; bottom: number }
interface WitnessRead { matte?: { box?: Box | null } | null; scores?: Record<string, unknown> }
interface TraceEvent { route?: string; stage?: string; layerId?: string; witness?: string; reads?: WitnessRead[] }
interface Finding { layerId?: string; result?: string; box?: Box | null }

export interface TaskRow {
  readonly path: string;
  readonly levels: readonly RuleLevel[];
  /** The first review's failed findings could not be read (no saved critic text). */
  readonly unevaluable: boolean;
  readonly changedDelivery: boolean;
  readonly appliedRungs: readonly string[];
  readonly delivered: string | null;
  readonly secondsAfterReview: number;
  readonly turnsAfterReview: number;
  readonly paidMicros: number;
  readonly paidCallsAfterReview: number;
}

export function refuseHeldOut(path: string): void {
  if (/held-?out|hold-?out/iu.test(path)) throw new Error(`Refusing a held-out path: ${path}`);
}

function readJson(path: string): unknown {
  refuseHeldOut(path);
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

/** Every directory under root holding a receipt.json; held-out names are skipped, never entered. */
export function receiptDirs(root: string): string[] {
  refuseHeldOut(root);
  const out: string[] = [];
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some(entry => entry.isFile() && entry.name === 'receipt.json')) out.push(dir);
    for (const entry of entries) {
      if (!entry.isDirectory() || /held-?out|hold-?out/iu.test(entry.name)) continue;
      walk(join(dir, entry.name));
    }
  };
  walk(root);
  return out.sort();
}

/** The first pass-1 witness batch: one event per layer, ending at the first repeated layer or non-witness event. */
export function firstWitnessBatch(trace: readonly TraceEvent[]): Map<string, TraceEvent> {
  const batch = new Map<string, TraceEvent>();
  for (const event of trace) {
    if (event.route === 'witness' && event.stage === 'pass-1' && typeof event.layerId === 'string') {
      if (batch.has(event.layerId)) break;
      batch.set(event.layerId, event);
    } else if (batch.size) {
      break;
    }
  }
  return batch;
}

export function readIsFlat(read: WitnessRead): boolean {
  const scores = read.scores ?? {};
  if (scores.retainedContour !== 0) return false;
  return FLAT_SCORE_KEYS.every(key => {
    const value = scores[key];
    // A key an older receipt did not record is not read against the rule; a recorded null (not measured) fails it.
    return value === undefined || (typeof value === 'number' && Math.abs(value) <= FLAT_EPSILON);
  });
}

/** Grid slack past the matte box (mirrors MEASURED_FLAT_FINDING_MARGIN in layerProgramFlow). */
export const FINDING_MARGIN = 250;

/** Whether a finding box lies wholly inside the matte box widened by FINDING_MARGIN (mirrors findingBoxWithinWitnessedMatte). */
export function boxWithinMatte(box: Box | null | undefined, matte: Box | null | undefined): boolean {
  if (!box || !matte) return false;
  const m = FINDING_MARGIN;
  return box.left >= matte.left - m && box.top >= matte.top - m && box.right <= matte.right + m && box.bottom <= matte.bottom + m;
}

/** Rule levels the first draft meets, or null when the first review's findings are unreadable. */
export function ruleLevels(batch: ReadonlyMap<string, TraceEvent>, findings: readonly Finding[] | null): RuleLevel[] | null {
  if (!batch.size || ![...batch.values()].every(event => event.witness === 'clean')) return [];
  if (findings === null) return null;
  const failed = findings.filter(finding => finding.result !== 'pass');
  if (!failed.length || !failed.every(finding => typeof finding.layerId === 'string' && batch.has(finding.layerId))) return [];
  const levels: RuleLevel[] = ['clean'];
  const readsFor = (finding: Finding) => batch.get(finding.layerId!)?.reads ?? [];
  if (!failed.every(finding => readsFor(finding).some(read => boxWithinMatte(finding.box, read.matte?.box)))) return levels;
  levels.push('covered');
  const reads = [...batch.values()].flatMap(event => event.reads ?? []);
  if (reads.length && reads.every(readIsFlat)) levels.push('flat');
  return levels;
}

function firstReviewFindings(outputs: unknown): Finding[] | null {
  if (!Array.isArray(outputs)) return null;
  const critic = outputs.find(entry => isRecord(entry) && entry.role === 'critic');
  if (!isRecord(critic) || typeof critic.text !== 'string') return null;
  try {
    const reply = JSON.parse(critic.text) as unknown;
    return isRecord(reply) && Array.isArray(reply.findings) ? reply.findings.filter(isRecord) as Finding[] : null;
  } catch {
    return null;
  }
}

export function analyseTask(dir: string, root: string): TaskRow | null {
  const receipt = readJson(join(dir, 'receipt.json'));
  if (!isRecord(receipt) || receipt.plannerProvider !== 'agy-cli') return null;
  const diagnostics = isRecord(receipt.diagnostics) ? receipt.diagnostics : {};
  const trace = Array.isArray(diagnostics.regionalRepairTrace) ? diagnostics.regionalRepairTrace.filter(isRecord) as TraceEvent[] : [];
  const attempts = Array.isArray(diagnostics.programAttempts) ? diagnostics.programAttempts.filter(isRecord) : [];
  const delivered = isRecord(receipt.delivered) && typeof receipt.delivered.candidateId === 'string' ? receipt.delivered.candidateId : null;
  const appliedRungs = attempts.filter(attempt => attempt.outcome === 'applied').map(attempt => String(attempt.rung));
  const levels = ruleLevels(firstWitnessBatch(trace), firstReviewFindings(existsSync(join(dir, 'model-outputs.json'))
    ? readJson(join(dir, 'model-outputs.json')) : null));

  const timeline = existsSync(join(dir, 'timeline.json')) ? readJson(join(dir, 'timeline.json')) : null;
  const events = isRecord(timeline) && Array.isArray(timeline.events) ? timeline.events.filter(isRecord) : [];
  const wallMs = isRecord(timeline) && typeof timeline.wallMs === 'number' ? timeline.wallMs : 0;
  const firstReview = events.find(event => event.kind === 'model-turn' && event.role === 'critic');
  const reviewEnd = typeof firstReview?.endMs === 'number' ? firstReview.endMs : wallMs;
  const after = events.filter(event => typeof event.startMs === 'number' && event.startMs >= reviewEnd);
  const paidAfter = after.filter(event => event.kind === 'provider' && typeof event.model === 'string');
  const paidBefore = events.filter(event => event.kind === 'provider' && typeof event.model === 'string'
    && typeof event.startMs === 'number' && event.startMs < reviewEnd);
  return {
    path: relative(root, dir),
    levels: levels ?? [],
    unevaluable: levels === null,
    changedDelivery: appliedRungs.length > 0 || (delivered !== null && delivered !== 'candidate-1'),
    appliedRungs,
    delivered,
    secondsAfterReview: Math.max(0, wallMs - reviewEnd) / 1000,
    turnsAfterReview: after.filter(event => event.kind === 'model-turn').length,
    // Paid spend is charged to the post-review ladder only when no paid call ran before the first review.
    paidMicros: paidBefore.length === 0 && typeof receipt.imageCostMicros === 'number' ? receipt.imageCostMicros : 0,
    paidCallsAfterReview: paidAfter.length,
  };
}

export interface LevelSummary {
  readonly level: RuleLevel;
  readonly fires: number;
  readonly cost: readonly TaskRow[];
  readonly savedSeconds: number;
  readonly savedTurns: number;
  readonly savedPaidCalls: number;
  readonly savedPaidMicros: number;
}

export function summarise(rows: readonly TaskRow[]): LevelSummary[] {
  return RULE_LEVELS.map(level => {
    const fired = rows.filter(row => row.levels.includes(level));
    const cost = fired.filter(row => row.changedDelivery);
    const saved = fired.filter(row => !row.changedDelivery);
    return {
      level, fires: fired.length, cost,
      savedSeconds: Math.round(saved.reduce((sum, row) => sum + row.secondsAfterReview, 0) * 10) / 10,
      savedTurns: saved.reduce((sum, row) => sum + row.turnsAfterReview, 0),
      savedPaidCalls: saved.reduce((sum, row) => sum + row.paidCallsAfterReview, 0),
      savedPaidMicros: saved.reduce((sum, row) => sum + row.paidMicros, 0),
    };
  });
}

export function formatTable(rows: readonly TaskRow[]): string {
  const firstDraft = rows.filter(row => !row.changedDelivery);
  const lines = [
    `agy-cli tasks: ${rows.length}; delivered the first draft with no applied rung: ${firstDraft.length}; `
      + `first review unreadable on a clean-witness draft: ${rows.filter(row => row.unevaluable).length}`,
    '| rule | (a) fires | (b) changed delivery | (c) saved s | turns | paid calls | paid $ |',
    '|---|---|---|---|---|---|---|',
    ...summarise(rows).map(item => `| ${item.level} | ${item.fires} | ${item.cost.length} | ${item.savedSeconds} | ${item.savedTurns} `
      + `| ${item.savedPaidCalls} | ${(item.savedPaidMicros / 1e6).toFixed(3)} |`),
  ];
  for (const item of summarise(rows)) {
    for (const row of item.cost) lines.push(`(b) ${item.level}: ${row.path} delivered ${row.delivered}; applied ${row.appliedRungs.join(', ') || 'none'}`);
  }
  for (const row of rows.filter(item => item.levels.includes('flat'))) lines.push(`(a) flat: ${row.path}`);
  return lines.join('\n');
}

function main(argv: readonly string[]): void {
  const arg = (name: string) => {
    const at = argv.indexOf(name);
    return at >= 0 ? argv[at + 1] : undefined;
  };
  const root = arg('--root');
  if (!root) throw new Error('Usage: postDraftWaste.ts --root <paid-receipts dir> [--json <out>]');
  const rows = receiptDirs(root).map(dir => analyseTask(dir, root)).filter((row): row is TaskRow => row !== null);
  console.log(formatTable(rows));
  const out = arg('--json');
  if (out) {
    refuseHeldOut(out);
    // Numbers and receipt-relative paths only.
    writeFileSync(out, `${JSON.stringify({ summary: summarise(rows), rows }, null, 2)}\n`);
  }
}

// vite-node puts its own binary in argv[1]; under vitest the module is imported for its functions only.
if (!process.env.VITEST) main(process.argv.slice(2));
