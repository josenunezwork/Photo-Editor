/**
 * Scores shadow notes against the person's later decisions, from a local JSON dump of the app's localStorage
 * (key -> value). Reads only the notes and group-decision keys; prints counts only, never stored values.
 * Usage: vite-node scripts/context/scoreShadowNotes.ts <dump.json> [--json <out.json>]
 */
import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readContextNotes } from '@/lib/automation/project/context/contextNotesStore';
import { scoreShadowNotes, type ScoredDecisionInput, type ScoredNoteInput, type ShadowScore } from '@/lib/automation/project/context/shadowNoteScore';
import { createProjectMethodGroupDecisions } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';

const NOTES_PREFIX = 'gimpshop.projectContextNotes.v1:';
const DECISIONS_PREFIX = 'gimpshop.projectMethodGroupDecisions:';
const FORBIDDEN_PATH = /hold-?out|held-?out/i;

export function refuseHeldOutPath(path: string): void {
  if (FORBIDDEN_PATH.test(path)) throw new Error(`Refused path containing a held-out marker: ${path}`);
}

type Shim = Pick<Storage, 'getItem' | 'setItem' | 'key' | 'length'>;
const shim = (entries: ReadonlyMap<string, string>): Shim => {
  const keys = [...entries.keys()];
  return {
    getItem: k => entries.get(k) ?? null,
    setItem: () => { throw new Error('read-only'); },
    key: i => keys[i] ?? null,
    get length() { return keys.length; },
  };
};

export interface ScoreReport {
  readonly message: string;
  readonly score: ShadowScore;
  readonly notes: number;
  readonly decisions: number;
  readonly overrides: string;
}

const EMPTY = scoreShadowNotes([], []);

/** Pure over the parsed dump. A malformed or empty dump gives zeros and a plain message. */
export function scoreDump(dump: unknown): ScoreReport {
  const none = (message: string): ScoreReport => ({ message, score: EMPTY, notes: 0, decisions: 0, overrides: 'overrides: not in this dump' });
  if (!dump || typeof dump !== 'object' || Array.isArray(dump)) return none('The dump is not a key-to-value object; nothing scored.');
  const entries = new Map<string, string>();
  for (const [k, v] of Object.entries(dump as Record<string, unknown>)) {
    if ((k.startsWith(NOTES_PREFIX) || k.startsWith(DECISIONS_PREFIX)) && typeof v === 'string') entries.set(k, v);
  }
  const storage = shim(entries);
  const notes: ScoredNoteInput[] = [];
  const projects = new Set<string>();
  for (const k of entries.keys()) {
    if (!k.startsWith(NOTES_PREFIX)) continue;
    try {
      const parsed: unknown = JSON.parse(k.slice(NOTES_PREFIX.length));
      if (Array.isArray(parsed) && typeof parsed[0] === 'string') projects.add(parsed[0]);
    } catch { /* an unreadable key names no project */ }
  }
  for (const projectId of projects) {
    // A job's updatedAt is its newest write, so an earlier note in it is dated late: that only ever drops a decision.
    for (const job of readContextNotes(projectId, () => storage).jobs) {
      for (const note of job.notes) notes.push({ ...note, recordedAt: job.updatedAt });
    }
  }
  const decisions: ScoredDecisionInput[] = [];
  for (const k of entries.keys()) {
    if (!k.startsWith(DECISIONS_PREFIX)) continue;
    try {
      const parsed: unknown = JSON.parse(k.slice(DECISIONS_PREFIX.length));
      if (!Array.isArray(parsed) || typeof parsed[0] !== 'string') continue;
      const store = createProjectMethodGroupDecisions({ id: parsed[0], createdAt: parsed[1] as number }, () => storage as Storage);
      const history = store.loadProjectHistory();
      if (!history.ok) continue;
      for (const r of history.records) decisions.push({ jobId: r.jobId, ordinal: r.ordinal, outcome: r.kind, at: r.decidedAt, documentRefId: r.documentRefId });
    } catch { /* an unreadable key contributes no decisions */ }
  }
  const score = scoreShadowNotes(notes, decisions);
  const message = notes.length === 0 ? 'No shadow notes found in this dump.' : `${notes.length} notes, ${decisions.length} group decisions.`;
  return { message, score, notes: notes.length, decisions: decisions.length, overrides: 'overrides: not in this dump' };
}

const pct = (p: number | null) => (p === null ? '-' : `${(p * 100).toFixed(0)}%`);
export function formatTable(report: ScoreReport): string {
  const rows = (title: string, rec: ShadowScore['byHoldReason']) => [
    title,
    ...Object.entries(rec).map(([k, c]) => `  ${k.padEnd(38)} notes ${c.notes} fired ${c.fired} agreed ${c.agreed} contrary ${c.contrary} undecided ${c.undecided} missed ${c.missed} precision ${pct(c.precision)}`),
  ];
  return [report.message, ...rows('by hold reason', report.score.byHoldReason), ...rows('by would-apply', report.score.byWouldApply),
    `total: fired ${report.score.total.fired}/${report.score.total.notes}, precision ${pct(report.score.total.precision)}, ambiguous ${report.score.ambiguous}`,
    report.overrides].join('\n');
}

export function run(argv: readonly string[], out: (line: string) => void = console.log): number {
  const path = argv[0];
  if (!path) { out('Usage: scoreShadowNotes.ts <dump.json> [--json <out.json>]'); return 2; }
  const jsonAt = argv.indexOf('--json');
  const jsonPath = jsonAt >= 0 ? argv[jsonAt + 1] : undefined;
  try {
    refuseHeldOutPath(path);
    if (jsonPath) refuseHeldOutPath(jsonPath);
  } catch (e) { out((e as Error).message); return 2; }
  if (jsonPath) {
    const real = (p: string) => { try { return realpathSync(p); } catch { return resolve(p); } };
    const sameInode = () => { try { const a = statSync(jsonPath); const b = statSync(path); return a.ino === b.ino && a.dev === b.dev; } catch { return false; } };
    if (real(jsonPath) === real(path) || sameInode()) { out('Refusing to overwrite the source dump: --json must name a different file.'); return 2; }
  }
  let dump: unknown = null;
  try { dump = JSON.parse(readFileSync(path, 'utf8')); } catch { /* scored as malformed below */ }
  const report = scoreDump(dump);
  out(formatTable(report));
  if (jsonPath) writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  return 0;
}

if (process.argv[1]?.endsWith('scoreShadowNotes.ts')) process.exitCode = run(process.argv.slice(2));
