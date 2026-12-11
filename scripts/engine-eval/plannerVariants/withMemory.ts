/**
 * plannerReplay variant `withMemory`: arm B carries retrieved program memory. Each capture gets, leave-one-out, the
 * planner program of ANOTHER capture of the same task family as its `startingProgram`, with the `startingProgramInfo`
 * production sends for a remembered edit. Eval only: no product code changes.
 *
 *   WITH_MEMORY_BANK=<bank> npx vite-node scripts/engine-eval/plannerReplay.ts -- --bank <bank> ... \
 *     --variant scripts/engine-eval/plannerVariants/withMemory.ts
 *   npx vite-node scripts/engine-eval/plannerVariants/withMemory.ts -- --bank <bank> --run <replay out dir>
 *
 * Production shape (`generalImageProgramTask.ts`, near-match loop): a remembered program is bound with
 * `projectRememberedLayerProgram` (remembered-layer/part ids, find nouns must occur in the goal, generative and asset
 * patches refused); an entry that does not bind is skipped and the next near match is tried. This variant walks the
 * family in a fixed rotation after the capture itself and takes the first donor that binds; a capture with no
 * bindable donor is sent unchanged (no memory), as production would. Simplifications, all stated: the donor is the
 * capture's planner program (its reply file, else its applied program) rather than a role-program memory entry; the
 * role compile's only addition, the `person` auto-people query, is added the same way; `matchScore` is a constant
 * and `matchedRoles` is empty.
 *
 * The second form (CLI) reads a finished replay's `private-replies.jsonl` and reports, per arm: reply kinds, op and
 * source kind counts, admission, agreement of the effective program (a diff applied to its starting program) with
 * the donor, and a paired sign test on donor agreement. Counts only; it writes `memory-analysis.json` beside the run.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { projectRememberedLayerProgram } from '@/automationRuntime/generalImage/generalImageRememberedProgram';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as LAYER_PROGRAM_COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import {
  parseGeneralImageLayerProgramReply, parseLayerProgram,
  type GeneralImageLayerProgramContext, type LayerProgramStartingProgramInfo,
} from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { applyLayerProgramDiff } from '@/lib/automation/generalImage/layerProgramRepair';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { isEntryModule } from '../../lib/isEntryModule';
import {
  PLANNER_MODEL, PLANNER_PROVIDER, assertPrivateOutDir, readManifest, runPlannerReplay, serializePrivateAttempts,
  type PlannerBackend,
} from '../plannerReplay';
import { AGY_CLI_PLANNER_ADAPTER_REVISION } from '../../generalImageWorker/agyCliProvider';
import { createClaudeCliGeneralImageProviderBackend } from '../../generalImageWorker/claudeCliProvider';
import { installedPlannerProfile } from '../../generalImageWorker/engineSettings';
import { CLAUDE_CLI_NOMINAL_CEILING_MICROS } from '../../generalImageWorker/claudeCliProvider';
import { exactSignTest, replySignature, type SignTest } from '../plannerReplayScore';

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => !!value && typeof value === 'object' && !Array.isArray(value);
const HELD_OUT = /held-?out|hold-?out/i;
const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/;
export const MEMORY_MATCH_SCORE = 0.9;
const TASK_PREFIX = 'planner-replay-';

/** Task family: removals by their exact (normalised) goal, other goals by edit kind. */
export function taskFamily(goal: string): string {
  const text = goal.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  if (/^remove\b/.test(text)) return `remove:${text}`;
  const kinds: readonly (readonly [string, RegExp])[] = [
    ['crop-square', /\bsquare\b/], ['reframe', /\breframe\b|\bmargin\b|\bcrop tighter\b/],
    ['backdrop', /\bbackdrop\b|\bbackground\b/], ['colour-cast', /\bcolou?r cast\b|\bneutrali[sz]e\b/],
    ['brighten', /\bbrighten\b/], ['warm', /\bwarm\b/],
  ];
  for (const [kind, test] of kinds) if (test.test(text)) return kind;
  return `other:${text}`;
}

export interface DonorCapture {
  readonly captureId: string;
  readonly goal: string;
  readonly family: string;
  readonly sourceSha256: string;
  /** The capture's plan-turn planner program (reply file, else applied program). */
  readonly program: unknown;
}

export interface MemoryInjection {
  readonly donorId: string;
  readonly startingProgram: LayerProgram;
  readonly startingProgramInfo: LayerProgramStartingProgramInfo;
}

const refuse = (text: string) => { if (HELD_OUT.test(text)) throw new Error('withMemory: refuses a held-out path or id.'); };

/** Reads every development capture of a bank: goal, family and its plan-turn program. */
export async function loadDonorBank(bank: string): Promise<readonly DonorCapture[]> {
  refuse(bank);
  const root = resolve(bank);
  const out: DonorCapture[] = [];
  for (const { captureId } of await readManifest(root)) {
    if (!SAFE_ID.test(captureId)) continue;
    refuse(captureId);
    const record = JSON.parse(await readFile(join(root, 'runs', `${captureId}.json`), 'utf8')) as unknown;
    if (!isRec(record) || typeof record.prompt !== 'string') continue;
    if (HELD_OUT.test(String(record.split ?? '')) || (isRec(record.bank) && HELD_OUT.test(String(record.bank.split ?? '')))) continue;
    const replay = isRec(record.capturedReplay) ? record.capturedReplay : null;
    const plans = (Array.isArray(replay?.programs) ? replay.programs.filter(isRec) : [])
      .filter(entry => entry.mode === 'plan' && typeof entry.file === 'string')
      .sort((a, b) => Number(a.turnIndex) - Number(b.turnIndex));
    const plan = plans[0];
    const prefix = `runs/${captureId}/`;
    const file = typeof plan?.replyFile === 'string' && plan.replyFile.startsWith(prefix) ? plan.replyFile
      : typeof plan?.file === 'string' && plan.file.startsWith(prefix) ? plan.file : null;
    if (!file || file.includes('..')) continue;
    refuse(file);
    const goal = record.prompt.trim();
    out.push({
      captureId, goal, family: taskFamily(goal), sourceSha256: typeof record.sourceSha256 === 'string' ? record.sourceSha256 : '',
      program: JSON.parse(await readFile(join(root, file), 'utf8')) as unknown,
    });
  }
  return out.sort((a, b) => a.captureId.localeCompare(b.captureId));
}

/** Binds a donor program to this request as production binds a remembered near match; null when it does not bind. */
export function bindDonor(donor: DonorCapture, taskId: string, goal: string, sourceSha256: string): LayerProgram | null {
  if (!isRec(donor.program)) return null;
  const layers = [...(Array.isArray(donor.program.pre) ? donor.program.pre : []), ...(Array.isArray(donor.program.post) ? donor.program.post : [])];
  const queries = Array.isArray(donor.program.queries) ? donor.program.queries : [];
  // The role compile adds the auto-people query whenever the program has layers.
  const withPerson = layers.length && !queries.some(entry => isRec(entry) && entry.id === 'person')
    ? [{ id: 'person', query: { kind: 'auto-people' } }, ...queries] : queries;
  const compiled = parseLayerProgram({ ...donor.program, queries: withPerson, programId: taskId, sourceSha256, steerEpoch: 0, attempts: [] });
  return compiled ? projectRememberedLayerProgram(compiled, taskId, goal) : null;
}

/** Leave-one-out: the first other capture of the same family, in id rotation after this one, that binds. */
export function pickInjection(
  bank: readonly DonorCapture[], captureId: string, taskId: string, goal: string, sourceSha256: string,
): MemoryInjection | null {
  const family = taskFamily(goal);
  const members = bank.filter(entry => entry.family === family).sort((a, b) => a.captureId.localeCompare(b.captureId));
  const at = members.findIndex(entry => entry.captureId === captureId);
  const rotation = [...members.slice(at + 1), ...members.slice(0, Math.max(0, at))].filter(entry => entry.captureId !== captureId);
  for (const donor of rotation) {
    const startingProgram = bindDonor(donor, taskId, goal, sourceSha256);
    if (!startingProgram) continue;
    return Object.freeze({
      donorId: donor.captureId,
      startingProgram,
      startingProgramInfo: Object.freeze({
        templateId: 'remembered-edit',
        name: LAYER_PROGRAM_COPY.rememberedEdit,
        summary: LAYER_PROGRAM_COPY.rememberedStepsSummary,
        matchScore: MEMORY_MATCH_SCORE,
        matchedRoles: Object.freeze([]),
      }),
    });
  }
  return null;
}

/** The arm-B request: the plan context gains the starting program exactly where the flow puts it. */
export function withInjection(request: GeneralImageModelRequest, injection: MemoryInjection | null): GeneralImageModelRequest {
  const lp = request.layerProgram;
  if (!injection || !lp) return request;
  const layerProgram: GeneralImageLayerProgramContext = Object.freeze({
    ...lp, startingProgram: injection.startingProgram, startingProgramInfo: injection.startingProgramInfo,
  });
  return { ...request, layerProgram };
}

export const counters = { requests: 0, injected: 0, noDonor: 0 };
let bankPromise = null as Promise<readonly DonorCapture[]> | null;

function bankPath(): string {
  const fromEnv = process.env.WITH_MEMORY_BANK;
  if (fromEnv) return fromEnv;
  const at = process.argv.indexOf('--bank');
  const value = at >= 0 ? process.argv[at + 1] : undefined;
  if (!value) throw new Error('withMemory: set WITH_MEMORY_BANK or pass --bank.');
  return value;
}

export function captureIdOf(request: GeneralImageModelRequest): string {
  if (!request.taskId?.startsWith(TASK_PREFIX)) throw new Error('withMemory: not a planner-replay request.');
  return request.taskId.slice(TASK_PREFIX.length);
}

export default async function variant(request: GeneralImageModelRequest): Promise<GeneralImageModelRequest> {
  bankPromise ??= loadDonorBank(bankPath());
  const bank = await bankPromise;
  const captureId = captureIdOf(request);
  const self = bank.find(entry => entry.captureId === captureId);
  counters.requests += 1;
  const injection = self ? pickInjection(bank, captureId, request.taskId!, request.goal, self.sourceSha256) : null;
  if (injection) counters.injected += 1; else counters.noDonor += 1;
  return withInjection(request, injection);
}

// ---------------------------------------------------------------- analysis of a finished replay

const key = (values: readonly string[]) => JSON.stringify([...values].sort());

/** The program a reply leaves: a diff applied to its starting program, a plan as is; null otherwise. */
export function effectiveOpKinds(reply: unknown, startingProgram: LayerProgram | null): readonly string[] | null {
  const parsed = parseGeneralImageLayerProgramReply(reply);
  if (parsed?.kind === 'layer-program-diff' && startingProgram) {
    return replySignature(applyLayerProgramDiff(startingProgram, parsed, 1))?.opKinds ?? null;
  }
  return replySignature(reply)?.opKinds ?? null;
}

interface AttemptLine { captureId: string; arm: 'A' | 'B'; repeat: number; outcome: string; reply: unknown; signature: { kind: string; opKinds: string[]; sourceKinds: string[] } | null }

export interface ArmReport {
  attempts: number;
  outcomes: Record<string, number>;
  replyKinds: Record<string, number>;
  opKinds: Record<string, number>;
  sourceKinds: Record<string, number>;
  donorAgreement: number | null;
}

export interface MemoryAnalysis {
  captures: number;
  injected: number;
  noDonor: number;
  arms: Record<'A' | 'B', ArmReport>;
  /** Per-capture share of attempts whose effective op kinds equal the donor's (captures with a donor only). */
  donorSign: SignTest;
  perCapture: { captureId: string; family: string; donorId: string | null; donorOps: readonly string[]; a: number | null; b: number | null }[];
}

export function analyse(bank: readonly DonorCapture[], lines: readonly AttemptLine[]): MemoryAnalysis {
  const ids = [...new Set(lines.map(line => line.captureId))].sort();
  const injections = new Map(ids.map(id => {
    const self = bank.find(entry => entry.captureId === id);
    return [id, self ? pickInjection(bank, id, `${TASK_PREFIX}${id}`, self.goal, self.sourceSha256) : null] as const;
  }));
  const bump = (map: Record<string, number>, k: string) => { map[k] = (map[k] ?? 0) + 1; };
  const arm = (which: 'A' | 'B'): ArmReport => {
    const mine = lines.filter(line => line.arm === which);
    const report: ArmReport = { attempts: mine.length, outcomes: {}, replyKinds: {}, opKinds: {}, sourceKinds: {}, donorAgreement: null };
    let hits = 0, total = 0;
    for (const line of mine) {
      bump(report.outcomes, line.outcome);
      bump(report.replyKinds, line.signature?.kind ?? 'none');
      const injection = injections.get(line.captureId) ?? null;
      const ops = effectiveOpKinds(line.reply, which === 'B' ? injection?.startingProgram ?? null : null);
      for (const op of ops ?? []) bump(report.opKinds, op);
      for (const source of line.signature?.sourceKinds ?? []) bump(report.sourceKinds, source);
      if (injection) {
        total += 1;
        if (ops && key(ops) === key(replySignature(injection.startingProgram)?.opKinds ?? [])) hits += 1;
      }
    }
    report.donorAgreement = total ? hits / total : null;
    return report;
  };
  const perCapture = ids.map(id => {
    const injection = injections.get(id) ?? null;
    const donorOps = injection ? replySignature(injection.startingProgram)?.opKinds ?? [] : [];
    const share = (which: 'A' | 'B') => {
      const mine = lines.filter(line => line.captureId === id && line.arm === which);
      if (!injection || mine.length === 0) return null;
      return mine.filter(line => {
        const ops = effectiveOpKinds(line.reply, which === 'B' ? injection.startingProgram : null);
        return ops !== null && key(ops) === key(donorOps);
      }).length / mine.length;
    };
    return { captureId: id, family: taskFamily(bank.find(entry => entry.captureId === id)?.goal ?? ''), donorId: injection?.donorId ?? null, donorOps, a: share('A'), b: share('B') };
  });
  return {
    captures: ids.length,
    injected: perCapture.filter(row => row.donorId).length,
    noDonor: perCapture.filter(row => !row.donorId).length,
    arms: { A: arm('A'), B: arm('B') },
    donorSign: exactSignTest(perCapture.flatMap(row => row.a === null || row.b === null ? [] : [{ a: row.a, b: row.b }])),
    perCapture,
  };
}

// ---------------------------------------------------------------- study-only replay on the claude CLI planner

/**
 * Presents a non-agy planner backend under the replay's planner identity so `runPlannerReplay` accepts it. STUDY ONLY:
 * the engine planner is agy Hydrogen; this exists so a mechanism read can run while agy's quota is exhausted. The
 * written summary is relabelled with the real provider and model (`relabelSummary`), so no output claims Hydrogen.
 */
export function asReplayPlanner(backend: PlannerBackend): PlannerBackend {
  return {
    ...backend,
    async status(signal) {
      const status = await backend.status(signal);
      const routing = status.modelRouting;
      return {
        ...status, provider: PLANNER_PROVIDER, model: PLANNER_MODEL,
        modelRouting: {
          ...routing, plannerProvider: PLANNER_PROVIDER, plannerAdapterRevision: AGY_CLI_PLANNER_ADAPTER_REVISION,
          routine: { ...routing.routine, provider: PLANNER_PROVIDER, adapterRevision: AGY_CLI_PLANNER_ADAPTER_REVISION, model: PLANNER_MODEL },
        } as typeof routing,
      };
    },
  };
}

export function relabelSummary<T extends object>(summary: T, provider: string, model: string): T & { provider: string; model: string; studyPlanner: string } {
  return { ...summary, provider, model, studyPlanner: `${provider}/${model} (study only; not the production agy Hydrogen planner)` };
}

async function claudeReplay(values: Readonly<Record<string, string | undefined>>): Promise<void> {
  if (!values.bank || !values.out || !values.model) throw new Error('--claude-replay needs --bank, --out and --model.');
  refuse(values.bank); refuse(values.out);
  process.env.WITH_MEMORY_BANK = values.bank;
  const out = await assertPrivateOutDir(values.out);
  const repeats = Number(values.repeats ?? 2), concurrency = Number(values.concurrency ?? 3);
  const executablePath = values.executable ?? join(homedir(), '.local', 'bin', 'claude');
  const [bytes, sha256] = (await installedPlannerProfile('claude-cli', executablePath, { PATH: process.env.PATH })).split(':');
  const { execFile } = await import('node:child_process');
  const versionLine = await new Promise<string>((done, fail) => execFile(executablePath, ['--version'], { timeout: 15_000 }, (error, stdout) => error ? fail(error) : done(stdout)));
  const version = versionLine.trim().split(/\s+/)[0] ?? '';
  const turnTimeoutMs = Number(values['turn-timeout-ms'] ?? 300_000);
  const backend = createClaudeCliGeneralImageProviderBackend({
    workerId: 'planner-replay-study', executablePath,
    executableProfile: { version, bytes: Number(bytes), sha256: sha256! },
    routes: { routine: { model: values.model, effort: 'low' } },
    maxConcurrentModelCalls: concurrency, turnTimeoutMs,
    // Failure stage and cause only (no reply text): a refused turn is otherwise reported as a bare provider-refused.
    onDiagnostic: value => { if (value.stage !== 'validated') process.stderr.write(`${JSON.stringify({ stage: value.stage, failure: value.failure, stream: value.stream, exit: value.process?.exitCode ?? null })}\n`); },
  });
  const entries = await readManifest(values.bank);
  const all = entries.map(entry => entry.captureId);
  const captureIds = values.limit ? all.slice(0, Number(values.limit)) : all;
  // The claude CLI is a subscription ($0 real spend) but holds a nominal ceiling per call: room for every call.
  const maxSpendMicros = CLAUDE_CLI_NOMINAL_CEILING_MICROS * captureIds.length * repeats * 2 * 2;
  const { summary, attempts } = await runPlannerReplay({
    bank: values.bank, captureIds, repeats, concurrency, backend: asReplayPlanner(backend), variant, turnTimeoutMs, maxSpendMicros,
  });
  await mkdir(out, { recursive: true, mode: 0o700 });
  const labelled = relabelSummary(summary, 'claude-cli', values.model);
  await writeFile(join(out, 'summary.json'), `${JSON.stringify(labelled, null, 2)}\n`, { mode: 0o600 });
  await writeFile(join(out, 'private-replies.jsonl'), serializePrivateAttempts(attempts), { mode: 0o600 });
  process.stdout.write(`${JSON.stringify({ planner: labelled.studyPlanner, captures: summary.captures, stoppedEarly: summary.stoppedEarly, A: summary.arms.A?.outcomes, B: summary.arms.B?.outcomes, paired: summary.paired, counters, out })}\n`);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter(arg => arg !== '--'),
    options: {
      bank: { type: 'string' }, run: { type: 'string' }, 'claude-replay': { type: 'boolean' }, out: { type: 'string' },
      model: { type: 'string' }, repeats: { type: 'string' }, concurrency: { type: 'string' }, 'turn-timeout-ms': { type: 'string' }, limit: { type: 'string' }, executable: { type: 'string' },
    },
  });
  if (values['claude-replay']) {
    const { 'claude-replay': _flag, ...rest } = values;
    return claudeReplay(rest);
  }
  if (!values.bank || !values.run) throw new Error('--bank and --run are required.');
  refuse(values.run);
  const bank = await loadDonorBank(values.bank);
  const text = await readFile(join(values.run, 'private-replies.jsonl'), 'utf8');
  const lines = text.split('\n').filter(Boolean).map(line => JSON.parse(line) as AttemptLine);
  const analysis = analyse(bank, lines);
  await writeFile(join(values.run, 'memory-analysis.json'), `${JSON.stringify(analysis, null, 2)}\n`, { mode: 0o600 });
  const { perCapture: _rows, ...head } = analysis;
  process.stdout.write(`${JSON.stringify(head)}\n`);
}

// The replay's own command line names this file after --variant, which isEntryModule reads as "this is the entry".
if (isEntryModule(import.meta.url) && !process.argv.includes('--variant')) {
  main().catch(error => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
