/**
 * Prints the selective-accept table for a rows JSON: either the file `witnessCalibration.ts --rows` writes
 * (WitnessRow: group, family, bad, scores{...}) or a generic array of { group, score, bad, family? }.
 *
 *   vite-node scripts/engine-eval/selectiveAcceptCli.ts <rows.json> --alpha 0.1 [--score-key <name>] [--lower-is-better] [--min-bad 10]
 *
 * For witness rows a score is read from scores[--score-key] (default: the largest numeric score per row), and
 * --lower-is-better (default for witness rows) negates it so a higher value means more likely good.
 */
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { isEntryModule } from '../lib/isEntryModule';
import { calibratePerFamily, leaveOneGroupOut, riskCoverageCurve, type AcceptRow } from './selectiveAccept';

const FORBIDDEN = /hold-?out|held-?out/i;

interface RawRow { group?: unknown; score?: unknown; bad?: unknown; family?: unknown; scores?: Record<string, unknown> }

export function toAcceptRows(raw: readonly RawRow[], scoreKey: string | undefined, lowerIsBetter: boolean): AcceptRow[] {
  return raw.map((row, i) => {
    let score = typeof row.score === 'number' ? row.score : null as number | null;
    if (score === null && row.scores) {
      const values = scoreKey
        ? [row.scores[scoreKey]]
        : Object.values(row.scores);
      const numbers = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      if (numbers.length > 0) score = Math.max(...numbers);
    }
    if (score === null || !Number.isFinite(score)) throw new Error(`Row ${i} has no numeric score${scoreKey ? ` for key ${scoreKey}` : ''}.`);
    return {
      group: String(row.group ?? `row${i}`), score: lowerIsBetter ? -score : score, bad: Boolean(row.bad),
      ...(typeof row.family === 'string' ? { family: row.family } : {}),
    };
  });
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function formatTable(rows: readonly AcceptRow[], alpha: number, minBad: number): string {
  const curve = riskCoverageCurve(rows);
  const per = calibratePerFamily(rows, alpha, minBad);
  const logo = leaveOneGroupOut(rows, alpha);
  const lines = [
    `rows ${rows.length}, photos ${new Set(rows.map(r => r.group)).size}, bad ${rows.filter(r => r.bad).length}, alpha ${alpha}`,
    `pooled threshold ${per.pooled.threshold} (${per.pooled.acceptNone ? 'accept none' : per.pooled.acceptAll ? 'accept all' : 'accept score >= threshold'}), bound ${per.pooled.bound.toFixed(3)}`,
    `leave-one-photo-out: accepted ${logo.pooled.accepted}/${logo.pooled.total} (coverage ${pct(logo.pooled.coverage)}), bad among accepted ${pct(logo.pooled.risk)}`,
    'family        rows  bad  threshold  used',
    ...per.families.map(f => `${f.family.padEnd(12)} ${String(f.rows).padStart(5)} ${String(f.badRows).padStart(4)}  ${String(f.threshold).padStart(9)}  ${f.used}`),
    'threshold  coverage  bad-among-accepted',
  ];
  const step = Math.max(1, Math.ceil(curve.length / 12));
  curve.forEach((p, i) => { if (i % step === 0 || i === curve.length - 1) lines.push(`${p.threshold.toFixed(4).padStart(9)}  ${pct(p.coverage).padStart(8)}  ${pct(p.risk).padStart(8)} (${p.acceptedBad}/${p.accepted})`); });
  return `${lines.join('\n')}\n`;
}

async function main(args: readonly string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args], allowPositionals: true,
    options: { alpha: { type: 'string', default: '0.1' }, 'score-key': { type: 'string' }, 'lower-is-better': { type: 'boolean' }, 'min-bad': { type: 'string', default: '10' } },
  });
  const path = positionals[0];
  if (!path) throw new Error('Usage: selectiveAcceptCli.ts <rows.json> --alpha 0.1');
  if (FORBIDDEN.test(path)) throw new Error(`Refusing a held-out path: ${path}`);
  const raw = JSON.parse(await readFile(path, 'utf8')) as RawRow[];
  const witness = raw.some(r => r.scores && typeof r.score !== 'number');
  const alpha = Number(values.alpha);
  if (!(alpha > 0 && alpha < 1)) throw new Error('--alpha is between 0 and 1.');
  const rows = toAcceptRows(raw, values['score-key'], values['lower-is-better'] ?? witness);
  process.stdout.write(formatTable(rows, alpha, Number(values['min-bad'])));
  return 0;
}

if (isEntryModule(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
