import { resolve } from 'node:path';
import { CatalogueUsageError } from './spec';
import type { Selection } from './identity';
import type { ToneScope } from './toneMatch';

export interface Options extends Selection { listings: string; assets: string; spec: string; out: string; resume: boolean; dryRun: boolean; toneScope?: ToneScope }
export const USAGE = `npm run catalogue:prepare -- --listings FILE --assets DIR --spec FILE --out DIR
  --local-only --on-error report-and-continue [--shard i/n] [--resume] [--only ID …] [--dry-run]
  [--tone-scope=whole-set]
Local candidate preparation; exceptions are reported with exit 0. Usage/environment errors exit 2.`;
export function parseArgs(argv: string[]): Options {
  const values = new Map<string, string>(), flags = new Set<string>(), only: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]!;
    if (key === '--') continue;
    if (key === '--tone-scope=whole-set') {
      if (flags.has(key)) throw new CatalogueUsageError(key + ': repeated');
      flags.add(key);
      continue;
    }
    if (['--local-only', '--resume', '--dry-run'].includes(key)) {
      if (flags.has(key)) throw new CatalogueUsageError(key + ': repeated');
      flags.add(key); continue;
    }
    if (key === '--only') {
      const start = only.length;
      while (argv[i + 1] && !argv[i + 1]!.startsWith('--')) only.push(argv[++i]!);
      if (only.length === start) throw new CatalogueUsageError('--only: at least one listing id required');
      continue;
    }
    if (!['--listings', '--assets', '--spec', '--out', '--on-error', '--shard'].includes(key) || values.has(key) || !argv[i + 1] || argv[i + 1]!.startsWith('--')) throw new CatalogueUsageError('Unknown, repeated or missing argument: ' + key);
    values.set(key, argv[++i]!);
  }
  for (const flag of ['--listings', '--assets', '--spec', '--out']) if (!values.has(flag)) throw new CatalogueUsageError(flag + ': required');
  if (!flags.has('--local-only')) throw new CatalogueUsageError('--local-only is required; this command has no provider route');
  if (values.get('--on-error') !== 'report-and-continue') throw new CatalogueUsageError('--on-error report-and-continue is required');
  const match = values.has('--shard') ? /^([1-9][0-9]*)\/([1-9][0-9]*)$/u.exec(values.get('--shard')!) : null;
  if (values.has('--shard') && (!match || Number(match[1]) > Number(match[2]) || Number(match[2]) > 10000)) throw new CatalogueUsageError('--shard: expected i/n with 1 <= i <= n <= 10000');
  return { listings: resolve(values.get('--listings')!), assets: resolve(values.get('--assets')!), spec: resolve(values.get('--spec')!), out: resolve(values.get('--out')!),
    resume: flags.has('--resume'), dryRun: flags.has('--dry-run'), toneScope: flags.has('--tone-scope=whole-set') ? 'whole-set' : 'product-groups',
    only: [...new Set(only)], shard: match ? { index: Number(match[1]), count: Number(match[2]) } : null };
}

export function parseMethodRunArgs(args: readonly string[], usage: string): Map<string, string> {
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const key = args[i]!;
    if (flags.has(key)) throw new Error(usage);
    if (['--resume', '--allow-smaller', '--escalate', '--yes'].includes(key)) {
      flags.set(key, 'true');
      continue;
    }
    const value = args[++i];
    if (!['--method', '--in', '--out', '--parameters', '--jobs', '--mattes', '--subject-map', '--brand-marks', '--proof-sheet', '--image-cost-micros'].includes(key)
      || !value || value.startsWith('--')) throw new Error(usage);
    flags.set(key, value);
  }
  if (!flags.has('--method') || !flags.has('--in') || !flags.has('--out')) throw new Error(usage);
  return flags;
}
