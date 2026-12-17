/**
 * Gap profiler: names the host work behind the idle gaps of a live image task (time with no model, tool, SAM,
 * provider or Docker event in `timeline.json`), at $0.
 *
 * The frozen solver cannot see these gaps: it replays only the program executor (a 17 s-gap task replays in 0.2 s).
 * So `replay` runs the whole live loop again (`scripts/generalImageWorker/liveTask.ts`, worker in-process) with a fake
 * `agy` ACP executable that answers each planner and critic turn with the reply the live run recorded
 * (`model-outputs.json`, in order). Request assembly, previews, SAM, LaMa and the sandbox are today's real code; only
 * model latency is gone. The node process runs under `--cpu-prof`, and an `--import` anchor records one
 * (Date.now, hrtime) pair so profile samples line up with the replay's own timeline.
 *
 *   npx vite-node scripts/engine-eval/gapProfile.ts -- replay --capture-run <live receipt dir> --out <private dir> \
 *     --port <free port> [<extra liveTask flags: --toolkit-image, --sam31-*, --lama-*>]
 *   npx vite-node scripts/engine-eval/gapProfile.ts -- analyze <replay dir> [...]   (re-analyse saved profiles)
 *   npx vite-node scripts/engine-eval/gapProfile.ts -- table --out <private dir> <replay dir> [<replay dir> ...]
 *
 * `replay` writes `<out>/run/` (the liveTask receipt), `<out>/prof/` (profiles) and `<out>/gap-analysis.json`.
 * `table` ranks functions over several replays and writes `gap-table.md` and `gap-table.json`.
 * Every gap longer than `--threshold-ms` (250) is attributed sample by sample to the innermost named project function
 * (src/ or scripts/, not node_modules) on the stack; idle, GC and (program) samples get their own rows and never count
 * as covered. No paid call is possible: the run gets no image provider and the planner is the fake.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntryModule } from '../lib/isEntryModule';

// ── Types ────────────────────────────────────────────────────────────────────
export interface CpuProfileCallFrame {
  readonly functionName: string;
  readonly url: string;
  readonly lineNumber: number;
  readonly columnNumber: number;
}
export interface CpuProfileNode {
  readonly id: number;
  readonly callFrame: CpuProfileCallFrame;
  readonly children?: readonly number[];
}
export interface CpuProfile {
  readonly nodes: readonly CpuProfileNode[];
  readonly startTime: number;
  readonly endTime: number;
  readonly samples: readonly number[];
  readonly timeDeltas: readonly number[];
}
/** One (wall clock, monotonic clock) pair taken in the profiled process. */
export interface ProfileAnchor {
  readonly dateMs: number;
  readonly hrUs: number;
}
export interface TimelineGap {
  readonly startMs: number;
  readonly ms: number;
}
/** A sample's owner: a named project function, or one of the V8 pseudo rows. */
export interface SampleOwner {
  readonly key: string;
  readonly functionName: string;
  readonly file: string | null;
  readonly transformedLine: number | null;
  readonly kind: 'project' | 'idle' | 'gc' | 'program' | 'external';
}
export interface GapAttribution {
  readonly startMs: number;
  readonly ms: number;
  readonly sampledMs: number;
  readonly projectMs: number;
  readonly idleMs: number;
  readonly gcMs: number;
  readonly programMs: number;
  readonly externalMs: number;
  readonly byOwner: Readonly<Record<string, number>>;
  /** Per owner: milliseconds by caller chain (up to three named project frames in other files, innermost first). */
  readonly byCaller: Readonly<Record<string, Readonly<Record<string, number>>>>;
}
export interface TaskGapAnalysis {
  readonly task: string;
  readonly thresholdMs: number;
  readonly wallMs: number;
  readonly gapMs: number;
  readonly projectMs: number;
  readonly coverage: number;
  readonly gaps: readonly GapAttribution[];
  readonly owners: Readonly<Record<string, SampleOwner>>;
  readonly fidelity?: ReplayFidelity;
  /**
   * The whole task as one window: every main-thread sample from start to end, gap or not. With model latency gone, host
   * work that was a gap live can overlap a still-running named step (a SAM prewarm) in the replay, so the gap window
   * alone undercounts it; this view does not.
   */
  readonly wholeTask?: GapAttribution;
}
export interface ReplayFidelity {
  readonly recordedTurns: number;
  readonly servedTurns: number;
  readonly recordedDecisions: readonly string[];
  readonly replayDecisions: readonly string[];
  readonly matches: boolean;
  readonly liveGapMs: number;
  readonly liveWallMs: number;
}
export interface RankedFunction {
  readonly key: string;
  readonly functionName: string;
  readonly fileLine: string;
  readonly totalMs: number;
  readonly secondsPerTask: number;
  readonly shareOfGaps: number;
  readonly tasks: readonly string[];
  readonly kind: SampleOwner['kind'];
  readonly callers: readonly { readonly chain: string; readonly ms: number }[];
  /** Seconds per task this function ran anywhere in the task (gap or not), from `wholeTask`. */
  readonly busySecondsPerTask: number;
}

export const GAP_THRESHOLD_MS = 250;
const PSEUDO: Readonly<Record<string, SampleOwner['kind']>> = { '(idle)': 'idle', '(garbage collector)': 'gc', '(program)': 'program' };

// ── Safety ───────────────────────────────────────────────────────────────────
/** Every path this tool touches passes here: held-out material is never read or written. */
export function assertNotHeldOut(path: string): string {
  if (/holdout|heldout|held-out|hold-out/i.test(path)) throw new Error(`Refusing a held-out path: ${path}`);
  return path;
}

// ── Profile reading ──────────────────────────────────────────────────────────
function projectRelative(url: string, repoRoot: string): string | null {
  if (!url) return null;
  let path = url;
  if (path.startsWith('file://')) {
    try { path = fileURLToPath(path); } catch { return null; }
  }
  if (!isAbsolute(path)) return null;
  const rel = relative(repoRoot, path);
  if (rel.startsWith('..') || isAbsolute(rel) || rel.includes('node_modules')) return null;
  return rel.startsWith('src/') || rel.startsWith('scripts/') ? rel : null;
}

/** The caller chain of a sample: up to three named project frames above the owner, each in a file of its own. */
export const CALLER_DEPTH = 3;

/**
 * Returns a function giving each profile node its owner (the innermost named project frame on its stack) and the
 * owner's caller chain, so a shared helper (a PNG encoder) can be split by who asked for it.
 */
export function sampleOwners(profile: CpuProfile, repoRoot: string): (nodeId: number) => { readonly owner: SampleOwner; readonly caller: string } {
  const byId = new Map<number, CpuProfileNode>(), parent = new Map<number, number>();
  for (const node of profile.nodes) {
    byId.set(node.id, node);
    for (const child of node.children ?? []) parent.set(child, node.id);
  }
  const cache = new Map<number, { owner: SampleOwner; caller: string }>();
  return (nodeId: number) => {
    const cached = cache.get(nodeId);
    if (cached) return cached;
    const leaf = byId.get(nodeId);
    let owner: SampleOwner, foundAt = null as number | null;
    const pseudo = leaf ? PSEUDO[leaf.callFrame.functionName] : undefined;
    if (!leaf) owner = { key: '(unknown node)', functionName: '(unknown node)', file: null, transformedLine: null, kind: 'external' };
    else if (pseudo) owner = { key: leaf.callFrame.functionName, functionName: leaf.callFrame.functionName, file: null, transformedLine: null, kind: pseudo };
    else {
      let found = null as SampleOwner | null;
      for (let id: number | undefined = nodeId; id !== undefined; id = parent.get(id)) {
        const frame = byId.get(id)?.callFrame;
        if (!frame) break;
        const file = projectRelative(frame.url, repoRoot);
        if (file && frame.functionName) {
          found = { key: `${frame.functionName} @ ${file}`, functionName: frame.functionName, file, transformedLine: frame.lineNumber + 1, kind: 'project' };
          foundAt = id;
          break;
        }
      }
      const frame = leaf.callFrame;
      owner = found ?? {
        key: `[external] ${frame.functionName || '(anonymous)'} ${frame.url ? frame.url.replace(/^.*node_modules\//, 'node_modules/') : '(native)'}`,
        functionName: frame.functionName || '(anonymous)', file: null, transformedLine: null, kind: 'external',
      };
    }
    const chain: string[] = [];
    let lastFile = owner.file;
    for (let id = foundAt === null ? undefined : parent.get(foundAt); id !== undefined && chain.length < CALLER_DEPTH; id = parent.get(id)) {
      const frame = byId.get(id)?.callFrame;
      if (!frame) break;
      const file = projectRelative(frame.url, repoRoot);
      if (!file || !frame.functionName || file === lastFile) continue;
      chain.push(`${frame.functionName} @ ${file}`);
      lastFile = file;
    }
    const value = { owner, caller: chain.join(' <- ') || '-' };
    cache.set(nodeId, value);
    return value;
  };
}

/** Sample timestamps (µs, profile clock) with the time each sample stands for. */
export function profileSamples(profile: CpuProfile): { readonly atUs: Float64Array; readonly durUs: Float64Array } {
  const n = profile.samples.length, atUs = new Float64Array(n), durUs = new Float64Array(n);
  let t = profile.startTime;
  for (let i = 0; i < n; i++) { t += profile.timeDeltas[i] ?? 0; atUs[i] = t; }
  for (let i = 0; i < n; i++) durUs[i] = Math.max(0, (i + 1 < n ? atUs[i + 1]! : profile.endTime) - atUs[i]!);
  return { atUs, durUs };
}

/**
 * Attributes each gap of at least `thresholdMs` to sample owners. `timelineStartDateMs` is the replay task's
 * `started` (Date.now clock); the anchor maps it onto the profile clock.
 */
export function attributeGaps(input: {
  readonly profile: CpuProfile;
  readonly anchor: ProfileAnchor;
  readonly timelineStartDateMs: number;
  readonly gaps: readonly TimelineGap[];
  readonly thresholdMs: number;
  readonly repoRoot: string;
}): { readonly gaps: GapAttribution[]; readonly owners: Record<string, SampleOwner> } {
  const ownerOf = sampleOwners(input.profile, input.repoRoot);
  const { atUs, durUs } = profileSamples(input.profile);
  const owners: Record<string, SampleOwner> = {};
  const result: GapAttribution[] = [];
  const toUs = (timelineMs: number): number => input.anchor.hrUs + (input.timelineStartDateMs + timelineMs - input.anchor.dateMs) * 1000;
  for (const gap of [...input.gaps].filter(item => item.ms >= input.thresholdMs).sort((a, b) => a.startMs - b.startMs)) {
    const from = toUs(gap.startMs), to = toUs(gap.startMs + gap.ms);
    const byOwner: Record<string, number> = {}, byCaller: Record<string, Record<string, number>> = {};
    let sampled = 0, project = 0, idle = 0, gc = 0, program = 0, external = 0;
    for (let i = 0; i < atUs.length; i++) {
      const start = atUs[i]!, end = start + durUs[i]!;
      if (end <= from || start >= to) continue;
      const ms = (Math.min(end, to) - Math.max(start, from)) / 1000;
      const { owner, caller } = ownerOf(input.profile.samples[i]!);
      owners[owner.key] = owner;
      byOwner[owner.key] = (byOwner[owner.key] ?? 0) + ms;
      const callers = byCaller[owner.key] ??= {};
      callers[caller] = (callers[caller] ?? 0) + ms;
      sampled += ms;
      if (owner.kind === 'project') project += ms;
      else if (owner.kind === 'idle') idle += ms;
      else if (owner.kind === 'gc') gc += ms;
      else if (owner.kind === 'program') program += ms;
      else external += ms;
    }
    result.push({ startMs: gap.startMs, ms: gap.ms, sampledMs: sampled, projectMs: project, idleMs: idle, gcMs: gc, programMs: program, externalMs: external, byOwner, byCaller });
  }
  return { gaps: result, owners };
}

export function summarizeTask(task: string, wallMs: number, thresholdMs: number, attributed: ReturnType<typeof attributeGaps>, fidelity?: ReplayFidelity): TaskGapAnalysis {
  const gapMs = attributed.gaps.reduce((sum, gap) => sum + gap.ms, 0);
  const projectMs = attributed.gaps.reduce((sum, gap) => sum + gap.projectMs, 0);
  return { task, thresholdMs, wallMs, gapMs, projectMs, coverage: gapMs > 0 ? projectMs / gapMs : 1, gaps: attributed.gaps, owners: attributed.owners, ...(fidelity ? { fidelity } : {}) };
}

// ── Source lines ─────────────────────────────────────────────────────────────
/** vite-node runs transformed code, so profile lines are not source lines: find the declaration in the source file. */
export function declarationLine(source: string, functionName: string): number | null {
  const name = functionName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = [
    new RegExp(`\\bfunction\\*?\\s+${name}\\s*[<(]`),
    new RegExp(`\\b(?:const|let|var)\\s+${name}\\s*(?::[^=]+)?=\\s*(?:async\\s*)?(?:function\\b|\\(|[A-Za-z_$][\\w$]*\\s*=>)`),
    new RegExp(`^\\s*(?:(?:public|private|protected|static|async|readonly|override)\\s+)*\\*?${name}\\s*(?:<[^>]*>)?\\(`),
    new RegExp(`\\b${name}\\s*:\\s*(?:async\\s*)?(?:function\\b|\\([^)]*\\)\\s*=>)`),
  ];
  const lines = source.split('\n');
  for (const pattern of patterns) {
    for (let i = 0; i < lines.length; i++) if (pattern.test(lines[i]!)) return i + 1;
  }
  return null;
}

// ── Ranking ──────────────────────────────────────────────────────────────────
export function rankFunctions(analyses: readonly TaskGapAnalysis[], lineOf: (owner: SampleOwner) => string): { readonly rows: RankedFunction[]; readonly gapMs: number; readonly projectMs: number; readonly coverage: number } {
  const totals = new Map<string, { owner: SampleOwner; ms: number; tasks: Set<string>; callers: Map<string, number> }>();
  let gapMs = 0, projectMs = 0;
  for (const analysis of analyses) {
    gapMs += analysis.gapMs;
    projectMs += analysis.projectMs;
    for (const gap of analysis.gaps) {
      for (const [key, ms] of Object.entries(gap.byOwner)) {
        const owner = analysis.owners[key];
        if (!owner) continue;
        const entry = totals.get(key) ?? { owner, ms: 0, tasks: new Set<string>(), callers: new Map<string, number>() };
        entry.ms += ms;
        entry.tasks.add(analysis.task);
        for (const [chain, chainMs] of Object.entries(gap.byCaller[key] ?? {})) entry.callers.set(chain, (entry.callers.get(chain) ?? 0) + chainMs);
        totals.set(key, entry);
      }
    }
  }
  const count = Math.max(1, analyses.length);
  const busy = new Map<string, number>();
  for (const analysis of analyses) for (const [key, ms] of Object.entries(analysis.wholeTask?.byOwner ?? {})) busy.set(key, (busy.get(key) ?? 0) + ms);
  const rows = [...totals.values()].sort((a, b) => b.ms - a.ms).map(({ owner, ms, tasks, callers }) => ({
    key: owner.key, functionName: owner.functionName, fileLine: lineOf(owner), totalMs: ms, secondsPerTask: ms / 1000 / count,
    shareOfGaps: gapMs > 0 ? ms / gapMs : 0, tasks: [...tasks].sort(), kind: owner.kind,
    callers: [...callers.entries()].sort((a, b) => b[1] - a[1]).map(([chain, chainMs]) => ({ chain, ms: chainMs })),
    busySecondsPerTask: (busy.get(owner.key) ?? 0) / 1000 / count,
  }));
  return { rows, gapMs, projectMs, coverage: gapMs > 0 ? projectMs / gapMs : 1 };
}

export function renderTable(ranked: ReturnType<typeof rankFunctions>, analyses: readonly TaskGapAnalysis[], limit = 30): string {
  const pct = (value: number): string => `${(value * 100).toFixed(1)}%`;
  const lines = [
    `Gap seconds over ${String(analyses.length)} replayed task(s): ${(ranked.gapMs / 1000).toFixed(2)} s; attributed to named project functions: ${(ranked.projectMs / 1000).toFixed(2)} s (coverage ${pct(ranked.coverage)}).`,
    '',
    '| task | wall s | gaps > threshold s | project s | coverage | turns served/recorded | decisions match | live gaps s |',
    '|---|---|---|---|---|---|---|---|',
    ...analyses.map(item => `| ${item.task} | ${(item.wallMs / 1000).toFixed(1)} | ${(item.gapMs / 1000).toFixed(2)} | ${(item.projectMs / 1000).toFixed(2)} | ${pct(item.coverage)} | ${item.fidelity ? `${String(item.fidelity.servedTurns)}/${String(item.fidelity.recordedTurns)}` : '-'} | ${item.fidelity ? (item.fidelity.matches ? 'yes' : 'no') : '-'} | ${item.fidelity ? (item.fidelity.liveGapMs / 1000).toFixed(2) : '-'} |`),
    '',
    '| rank | function | file:line | kind | gap s per task | share of gaps | whole-task busy s per task | tasks | top callers (share of row) |',
    '|---|---|---|---|---|---|---|---|---|',
    ...ranked.rows.slice(0, limit).map((row, index) => `| ${String(index + 1)} | \`${row.functionName}\` | ${row.fileLine} | ${row.kind} | ${row.secondsPerTask.toFixed(3)} | ${pct(row.shareOfGaps)} | ${row.busySecondsPerTask.toFixed(3)} | ${row.tasks.join(', ')} | ${row.callers.slice(0, 2).map(item => `${item.chain.split(' <- ')[0]!} ${pct(row.totalMs > 0 ? item.ms / row.totalMs : 0)}`).join('; ')} |`),
  ];
  return lines.join('\n') + '\n';
}

// ── Fake agy ─────────────────────────────────────────────────────────────────
export interface RecordedTurn {
  readonly role: string;
  readonly kind: string;
  readonly text: string;
}

/** Reads the recorded turns of a live receipt, in the order they were asked. */
export function recordedTurns(modelOutputs: unknown): RecordedTurn[] {
  if (!Array.isArray(modelOutputs)) throw new Error('model-outputs.json is not a list.');
  return modelOutputs
    .filter((item): item is { startMs: number; role: string; kind: string; text: string } =>
      typeof item === 'object' && item !== null && typeof (item as { text?: unknown }).text === 'string' && typeof (item as { role?: unknown }).role === 'string')
    .sort((a, b) => a.startMs - b.startMs)
    .map(item => ({ role: item.role, kind: typeof item.kind === 'string' ? item.kind : '', text: item.text }));
}

export const FAKE_AGY_VERSION = '0.0.0-gapprofile';

/**
 * A minimal `agy acp --stdio` stand-in: each `session/prompt` gets the next recorded reply from `repliesPath`, counted
 * in `counterPath` (one process may serve one turn or many). Out of replies, it fails the turn and says so.
 */
export function fakeAgyScript(nodePath: string, repliesPath: string, counterPath: string): string {
  return `#!${nodePath}
const fs = require('node:fs');
const log = text => { try { fs.appendFileSync(${JSON.stringify(counterPath)} + '.log', String(process.pid) + ' ' + text + '\\n'); } catch {} };
log('argv ' + process.argv.slice(2).join(' '));
if (process.argv.includes('--version')) { process.stdout.write(${JSON.stringify(FAKE_AGY_VERSION)} + '\\n'); process.exit(0); }
const replies = JSON.parse(fs.readFileSync(${JSON.stringify(repliesPath)}, 'utf8'));
const counter = ${JSON.stringify(counterPath)};
const next = () => { let n = 0; try { n = Number(fs.readFileSync(counter, 'utf8')) || 0; } catch {} fs.writeFileSync(counter, String(n + 1)); return n; };
const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
let sessions = 0;
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  log('<- ' + String(msg.method) + ' ' + String(msg.id));
  if (msg.id === undefined) return;
  if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
  else if (msg.method === 'session/new') send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'gap-' + String(++sessions), configOptions: [
    { id: 'mode', currentValue: 'default', options: [{ value: 'default' }] },
    { id: 'thought_level', currentValue: 'low', options: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }] } ] } });
  else if (msg.method === 'session/set_config_option') send({ jsonrpc: '2.0', id: msg.id, result: { configOptions: [] } });
  else if (msg.method === 'session/prompt') {
    const n = next(), reply = replies[n];
    if (!reply) { send({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'gapProfile fake agy: no recorded reply ' + String(n) } }); return; }
    const sessionId = msg.params && msg.params.sessionId;
    // The live reply arrived as {"proposal": ...}; the receipt keeps the inner proposal, so it is wrapped again here.
    const text = '{"proposal":' + reply.text + '}';
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', usage: { inputTokens: 0, outputTokens: 0, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 0 } } });
  } else send({ jsonrpc: '2.0', id: msg.id, result: {} });
});
`;
}

export const ANCHOR_SCRIPT = (dir: string): string =>
  `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(dir)} + '/anchor-' + process.pid + '.json', JSON.stringify({ dateMs: Date.now(), hrUs: Number(process.hrtime.bigint() / 1000n) }));\n`;

async function writeFakeAgy(dir: string, turns: readonly RecordedTurn[]): Promise<{ executable: string; profile: string; counter: string }> {
  const replies = join(dir, 'replies.json'), counter = join(dir, 'served'), executable = join(dir, 'agy.cjs'); // .cjs: the repository's package.json makes extensionless files ES modules
  await writeFile(replies, JSON.stringify(turns));
  await writeFile(counter, '0');
  const script = fakeAgyScript(process.execPath, replies, counter);
  await writeFile(executable, script);
  await chmod(executable, 0o755);
  const sha = createHash('sha256').update(script).digest('hex');
  return { executable, profile: `${String(Buffer.byteLength(script))}:${sha}:${FAKE_AGY_VERSION}`, counter };
}

// ── CLI ──────────────────────────────────────────────────────────────────────
const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

function readJson(path: string): Promise<unknown> {
  return readFile(assertNotHeldOut(path), 'utf8').then(text => JSON.parse(text) as unknown);
}

function flag(args: readonly string[], name: string): string | null {
  const at = args.indexOf(name);
  if (at < 0) return null;
  const value = args[at + 1];
  if (!value || value.startsWith('--')) throw new Error(`Invalid ${name} value.`);
  return value;
}

interface TimelineFile { readonly wallMs: number; readonly gaps: readonly TimelineGap[]; readonly events?: readonly { kind?: string; decision?: string }[] }

/** Analyses one finished replay directory: profiles in `prof/`, liveTask output in `run/`. */
export async function analyzeReplay(dir: string, task: string, thresholdMs: number, fidelityBase?: Omit<ReplayFidelity, 'replayDecisions' | 'matches'>): Promise<TaskGapAnalysis> {
  const runDir = join(dir, 'run'), profDir = join(dir, 'prof');
  const timeline = await readJson(join(runDir, 'timeline.json')) as TimelineFile;
  // liveTask computes wallMs, then writes model-outputs.json and timeline.json: the earlier mtime minus wallMs is `started`.
  const mtimes = await Promise.all(['model-outputs.json', 'timeline.json'].map(async name => (await stat(join(runDir, name))).mtimeMs));
  const timelineStartDateMs = Math.min(...mtimes) - timeline.wallMs;
  const files = await readdir(profDir);
  // The task's process is the one whose profile holds liveTask.ts frames; wrappers (npx) are skipped.
  let best = null as { profile: CpuProfile; anchor: ProfileAnchor; frames: number } | null;
  for (const file of files.filter(name => name.endsWith('.cpuprofile'))) {
    const pid = /\.(\d+)\.\d+\.\d+\.cpuprofile$/.exec(file)?.[1];
    const anchorFile = files.find(name => name === `anchor-${pid ?? ''}.json`);
    if (!anchorFile) continue;
    const profile = await readJson(join(profDir, file)) as CpuProfile;
    const frames = profile.nodes.filter(node => node.callFrame.url.includes('generalImageWorker/liveTask.ts')).length;
    if (frames > (best?.frames ?? 0)) best = { profile, anchor: await readJson(join(profDir, anchorFile)) as ProfileAnchor, frames };
  }
  if (!best) throw new Error(`No profile with liveTask frames and an anchor under ${profDir}.`);
  const attributed = attributeGaps({ profile: best.profile, anchor: best.anchor, timelineStartDateMs, gaps: timeline.gaps, thresholdMs, repoRoot: REPO_ROOT });
  const whole = attributeGaps({ profile: best.profile, anchor: best.anchor, timelineStartDateMs, gaps: [{ startMs: 0, ms: timeline.wallMs }], thresholdMs: 0, repoRoot: REPO_ROOT });
  Object.assign(attributed.owners, whole.owners);
  const replayDecisions = (timeline.events ?? []).filter(event => event.kind === 'model-turn').map(event => event.decision ?? 'error');
  const fidelity = fidelityBase
    ? { ...fidelityBase, replayDecisions, matches: replayDecisions.join(',') === fidelityBase.recordedDecisions.join(',') }
    : undefined;
  return { ...summarizeTask(task, timeline.wallMs, thresholdMs, attributed, fidelity), wholeTask: whole.gaps[0]! };
}

async function sourceLineOf(owner: SampleOwner): Promise<string> {
  if (!owner.file) return '-';
  try {
    const line = declarationLine(await readFile(join(REPO_ROOT, owner.file), 'utf8'), owner.functionName);
    if (line !== null) return `${owner.file}:${String(line)}`;
  } catch { /* fall through */ }
  return `${owner.file}:${String(owner.transformedLine ?? 0)} (transformed line)`;
}

const REPLAY_FLAGS = ['--capture-run', '--out', '--port', '--threshold-ms', '--task'] as const;

/** The replay's own flags (each with a value); everything else is passed to liveTask. vite-node drops a second `--`. */
export function splitReplayArgs(args: readonly string[]): { readonly own: string[]; readonly extra: string[] } {
  const own: string[] = [], extra: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') continue;
    if ((REPLAY_FLAGS as readonly string[]).includes(arg)) { own.push(arg, args[i + 1] ?? ''); i++; }
    else extra.push(arg);
  }
  return { own, extra };
}

async function runReplay(args: readonly string[]): Promise<void> {
  const { own, extra } = splitReplayArgs(args);
  const captureRun = flag(own, '--capture-run'), out = flag(own, '--out'), port = flag(own, '--port');
  if (!captureRun || !out || !port) throw new Error('replay needs --capture-run <live receipt dir> --out <dir> --port <n>.');
  for (const path of [captureRun, out, ...extra]) assertNotHeldOut(path);
  const thresholdMs = Number(flag(own, '--threshold-ms') ?? GAP_THRESHOLD_MS);
  const task = flag(own, '--task') ?? captureRun.split('/').filter(Boolean).pop()!;
  const capture = await readJson(join(captureRun, 'runs', 'live-task.json')) as { prompt: string; sourceFile: string; plannerModel: string | null };
  const turns = recordedTurns(await readJson(join(captureRun, 'model-outputs.json')));
  const live = await readJson(join(captureRun, 'timeline.json')) as TimelineFile;
  const model = capture.plannerModel ?? 'claude-sonnet-5-5-low';
  const fakeDir = join(out, 'fake'), profDir = join(out, 'prof'), runDir = join(out, 'run');
  for (const dir of [fakeDir, profDir, runDir]) await mkdir(dir, { recursive: true });
  const fake = await writeFakeAgy(fakeDir, turns);
  const anchor = join(fakeDir, 'anchor.mjs');
  await writeFile(anchor, ANCHOR_SCRIPT(profDir));
  const image = join(captureRun, capture.sourceFile);
  const liveArgs = [
    'vite-node', 'scripts/generalImageWorker/liveTask.ts', '--', '--allow-live', '--image', image, '--goal', capture.prompt, '--out', runDir, '--port', port,
    '--planner-provider', 'agy-cli', '--planner-model', model, '--critic-provider', 'agy-cli', '--critic-model', model,
    '--planner-executable', fake.executable, '--critic-executable', fake.executable,
    '--planner-executable-profile', fake.profile, '--critic-executable-profile', fake.profile, ...extra,
  ];
  const code = await new Promise<number | null>(done => {
    const child = spawn('npx', liveArgs, {
      cwd: REPO_ROOT, stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...process.env, VITE_AGENTIC_BUILD: 'true', NODE_OPTIONS: `--cpu-prof --cpu-prof-dir=${profDir} --cpu-prof-interval=1000 --import=${anchor}` },
    });
    child.once('close', done);
  });
  const served = Number(await readFile(fake.counter, 'utf8'));
  const meta: ReplayMeta = {
    task, thresholdMs, exitCode: code,
    fidelity: {
      recordedTurns: turns.length, servedTurns: served,
      recordedDecisions: turns.map(turn => turn.kind),
      liveGapMs: live.gaps.filter(gap => gap.ms >= thresholdMs).reduce((sum, gap) => sum + gap.ms, 0), liveWallMs: live.wallMs,
    },
  };
  await writeFile(join(out, 'replay-meta.json'), JSON.stringify(meta, null, 2) + '\n');
  const analysis = await analyzeReplay(out, task, thresholdMs, meta.fidelity);
  await writeFile(join(out, 'gap-analysis.json'), JSON.stringify(analysis, null, 2) + '\n');
  process.stdout.write(`[gap-profile] ${task}: exit ${String(code)}, turns ${String(served)}/${String(turns.length)}, gaps ${(analysis.gapMs / 1000).toFixed(2)} s, covered ${(analysis.coverage * 100).toFixed(1)}%\n`);
}

interface ReplayMeta {
  readonly task: string;
  readonly thresholdMs: number;
  readonly exitCode: number | null;
  readonly fidelity: Omit<ReplayFidelity, 'replayDecisions' | 'matches'>;
}

/** Re-analyses finished replay directories (profiles and timeline already on disk), e.g. after an analysis change. */
async function runAnalyze(args: readonly string[]): Promise<void> {
  for (const dir of args.filter(arg => arg !== '--')) {
    const meta = await readJson(join(assertNotHeldOut(dir), 'replay-meta.json')) as ReplayMeta;
    const analysis = await analyzeReplay(dir, meta.task, meta.thresholdMs, meta.fidelity);
    await writeFile(join(dir, 'gap-analysis.json'), JSON.stringify(analysis, null, 2) + '\n');
    process.stdout.write(`[gap-profile] ${meta.task}: gaps ${(analysis.gapMs / 1000).toFixed(2)} s, covered ${(analysis.coverage * 100).toFixed(1)}%\n`);
  }
}

async function runTable(args: readonly string[]): Promise<void> {
  const out = flag(args, '--out');
  if (!out) throw new Error('table needs --out <dir> and replay directories.');
  const dirs = args.filter((arg, index) => !arg.startsWith('--') && args[index - 1] !== '--out');
  const analyses = await Promise.all(dirs.map(async dir => await readJson(join(assertNotHeldOut(dir), 'gap-analysis.json')) as TaskGapAnalysis));
  const lineCache = new Map<string, string>();
  for (const analysis of analyses) for (const owner of Object.values(analysis.owners)) if (!lineCache.has(owner.key)) lineCache.set(owner.key, await sourceLineOf(owner));
  const ranked = rankFunctions(analyses, owner => lineCache.get(owner.key) ?? '-');
  await mkdir(assertNotHeldOut(out), { recursive: true });
  await writeFile(join(out, 'gap-table.json'), JSON.stringify({ ...ranked, tasks: analyses.map(({ owners: _owners, gaps: _gaps, ...rest }) => rest) }, null, 2) + '\n');
  const table = renderTable(ranked, analyses);
  await writeFile(join(out, 'gap-table.md'), table);
  process.stdout.write(table);
}

if (isEntryModule(import.meta.url)) {
  const args = process.argv.slice(2).filter((arg, index) => !(index === 0 && arg === '--'));
  const [command, ...rest] = args;
  if (command === 'replay') await runReplay(rest);
  else if (command === 'analyze') await runAnalyze(rest);
  else if (command === 'table') await runTable(rest);
  else throw new Error('Usage: gapProfile.ts replay|table … (see the header comment).');
}
