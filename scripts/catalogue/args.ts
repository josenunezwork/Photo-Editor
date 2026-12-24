import { availableParallelism, freemem } from 'node:os';
import { resolve } from 'node:path';
import { CatalogueUsageError } from './spec';
import type { Selection } from './identity';
import type { ToneScope } from './toneMatch';

export type BatchErrorPolicy = 'report-and-continue' | 'fail';

export interface Options extends Selection { concurrency?: number; onError?: BatchErrorPolicy; listings: string; assets: string; spec?: string; hero?: string; out: string; resume: boolean; fresh?: true; dryRun: boolean; toneScope?: ToneScope; hardwareTone?: true; comparableViewsPath?: string }
export const USAGE = `npm run catalogue:prepare -- --listings FILE --assets DIR [--spec FILE] [--hero FILE] --out DIR
  --local-only --on-error report-and-continue|fail [--shard i/n] [--resume | --fresh] [--only ID …] [--dry-run]
  [--tone-scope=whole-set | --tone-anchors=hardware] [--comparable-views FILE] [--concurrency 1–8]
npm run catalogue:prepare -- --program FILE --assets DIR --out NEW_DIR --local-only
  [--photo FILENAME …] [--concurrency 1–32 | --jobs 1–32] [--dry-run] [--resume | --fresh] [--on-error report-and-continue|fail]
npm run catalogue:prepare -- audit-set --in DIR [--out DIR] [--limit N]   (audit a folder first; audit-set --help)
Supply a spec, a hero photo, or both. Explicit spec fields win.
Without --concurrency (or GIMPSHOP_PREPARE_CONCURRENCY), listing/spec preparation runs up to 4 editor sessions:
  one per spare CPU and per 4 GiB of available memory, at least 1.
Run the same command again to continue an interrupted run: finished photos are kept, unfinished, failed and changed
  photos are prepared. --resume also continues with changed settings; --fresh prepares every photo again.
A photo whose worker dies is retried twice on a fresh worker, then reported as failed.
Local candidate preparation. Photos held for review exit 0; a failed photo exits 1. Usage/environment errors exit 2.
  --on-error fail exits 2 for any photo not prepared.`;
const RESUME_OR_FRESH = '--resume keeps finished photos and --fresh prepares them again; choose one';
export function parseArgs(argv: string[]): Options {
  const values = new Map<string, string>(), flags = new Set<string>(), only: string[] = [];
  let toneAnchors: 'off' | 'hardware' | undefined;
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]!;
    if (key === '--') continue;
    if (key.startsWith('--tone-anchors=')) {
      const mode = key.slice('--tone-anchors='.length);
      if (toneAnchors || (mode !== 'off' && mode !== 'hardware')) throw new CatalogueUsageError('Invalid or repeated --tone-anchors');
      toneAnchors = mode;
      continue;
    }
    if (key === '--tone-scope=whole-set') {
      if (flags.has(key)) throw new CatalogueUsageError(key + ': repeated');
      flags.add(key);
      continue;
    }
    if (['--local-only', '--resume', '--fresh', '--dry-run'].includes(key)) {
      if (flags.has(key)) throw new CatalogueUsageError(key + ': repeated');
      flags.add(key); continue;
    }
    if (key === '--only') {
      const start = only.length;
      while (argv[i + 1] && !argv[i + 1]!.startsWith('--')) only.push(argv[++i]!);
      if (only.length === start) throw new CatalogueUsageError('--only: at least one listing id required');
      continue;
    }
    if (!['--listings', '--assets', '--spec', '--hero', '--out', '--on-error', '--shard', '--comparable-views', '--concurrency'].includes(key) || values.has(key) || !argv[i + 1] || argv[i + 1]!.startsWith('--')) throw new CatalogueUsageError('Unknown, repeated or missing argument: ' + key);
    values.set(key, argv[++i]!);
  }
  if (toneAnchors === 'hardware' && flags.has('--tone-scope=whole-set')) throw new CatalogueUsageError('Hardware anchors cannot be combined with whole-set tone');
  if (values.has('--comparable-views') && flags.has('--tone-scope=whole-set')) throw new CatalogueUsageError('Comparable views cannot be combined with whole-set tone');
  for (const flag of ['--listings', '--assets', '--out']) if (!values.has(flag)) throw new CatalogueUsageError(flag + ': required');
  if (!values.has('--spec') && !values.has('--hero')) throw new CatalogueUsageError('--spec or --hero is required');
  if (!flags.has('--local-only')) throw new CatalogueUsageError('--local-only is required; this command has no provider route');
  if (flags.has('--resume') && flags.has('--fresh')) throw new CatalogueUsageError(RESUME_OR_FRESH);
  const onError = values.get('--on-error');
  if (onError !== 'report-and-continue' && onError !== 'fail') throw new CatalogueUsageError('--on-error report-and-continue or fail is required');
  const match = values.has('--shard') ? /^([1-9][0-9]*)\/([1-9][0-9]*)$/u.exec(values.get('--shard')!) : null;
  if (values.has('--shard') && (!match || Number(match[1]) > Number(match[2]) || Number(match[2]) > 10000)) throw new CatalogueUsageError('--shard: expected i/n with 1 <= i <= n <= 10000');
  const concurrency = values.get('--concurrency');
  if (concurrency !== undefined && !/^[1-8]$/u.test(concurrency)) throw new CatalogueUsageError('--concurrency: expected an integer from 1 to 8');
  return { ...(concurrency === undefined ? {} : { concurrency: Number(concurrency) }), listings: resolve(values.get('--listings')!), assets: resolve(values.get('--assets')!), out: resolve(values.get('--out')!),
    ...(values.has('--spec') ? { spec: resolve(values.get('--spec')!) } : {}),
    ...(values.has('--hero') ? { hero: resolve(values.get('--hero')!) } : {}),
    ...(onError === 'fail' ? { onError } : {}),
    resume: flags.has('--resume'), ...(flags.has('--fresh') ? { fresh: true } : {}), dryRun: flags.has('--dry-run'), toneScope: flags.has('--tone-scope=whole-set') ? 'whole-set' : 'product-groups',
    ...(toneAnchors === 'hardware' ? { hardwareTone: true } : {}),
    ...(values.has('--comparable-views') ? { comparableViewsPath: resolve(values.get('--comparable-views')!) } : {}),
    only: [...new Set(only)], shard: match ? { index: Number(match[1]), count: Number(match[2]) } : null };
}

/** Pins the automatic Prepare session count (1–8) for a caller that must stay inside its own budget. */
export const PREPARE_CONCURRENCY_ENV = 'GIMPSHOP_PREPARE_CONCURRENCY';
/** Memory each editor session is sized at: measured about 3.5 GiB per extra session on 142 shop photos, plus headroom. */
export const PREPARE_SESSION_BYTES = 4 * 1024 ** 3;
/**
 * More sessions do not finish sooner: 8 took as long as 4 on an idle 30-core Mac Studio (48 synthetic photos, 21 s each) and
 * on a busy 18-core MacBook (96 shop photos, 63 and 92 s against 74 s), and held up to 31 GiB against 19 GiB (2026-12-23).
 */
const PREPARE_AUTO_MAX = 4;

/** What the automatic count reads; absent fields mean this machine now. Readers are called only on the automatic route. */
export interface PrepareMachine {
  readonly parallelism?: () => number;
  readonly availableBytes?: () => number;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

function sessionCount(name: string, value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > 8) throw new CatalogueUsageError(name + ': expected an integer from 1 to 8');
  return value;
}

/**
 * An explicit `--concurrency` wins, then the env pin, then the machine: one session per spare CPU and per
 * `PREPARE_SESSION_BYTES` of available memory, at most 4 and at least 1. Available memory is what the OS can hand
 * back (macOS `os.freemem()` leaves out reclaimable cache and reads a fraction of it), as the release sizing reads it.
 */
export function prepareConcurrency(requested?: number, machine: PrepareMachine = {}): number {
  if (requested !== undefined) return sessionCount('--concurrency', requested);
  const pinned = (machine.env ?? process.env)[PREPARE_CONCURRENCY_ENV];
  if (pinned !== undefined && pinned !== '') {
    if (!/^[1-8]$/u.test(pinned)) throw new CatalogueUsageError(PREPARE_CONCURRENCY_ENV + ': expected an integer from 1 to 8');
    return Number(pinned);
  }
  const cpus = (machine.parallelism ?? availableParallelism)();
  const bytes = (machine.availableBytes ?? (() => process.availableMemory?.() ?? freemem()))();
  return Math.max(1, Math.min(PREPARE_AUTO_MAX, cpus - 1, Math.floor(bytes / PREPARE_SESSION_BYTES)));
}

export interface RoleCatalogueOptions {
  readonly program: string;
  readonly assets: string;
  readonly out: string;
  readonly photos: readonly string[];
  readonly dryRun: boolean;
  readonly resume?: boolean;
  readonly fresh?: true;
  readonly onError?: BatchErrorPolicy;
  readonly concurrency?: number;
}

export function parseRoleCatalogueArgs(argv: readonly string[]): RoleCatalogueOptions {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  const photos: string[] = [];
  let concurrency: number | undefined;
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index]!;
    if (key === '--') continue;
    if (key === '--local-only' || key === '--dry-run' || key === '--resume' || key === '--fresh') {
      if (flags.has(key)) throw new CatalogueUsageError('Repeated argument ' + key);
      flags.add(key);
      continue;
    }
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) throw new CatalogueUsageError('Missing value for ' + key);
    index++;
    if (key === '--photo') {
      photos.push(value);
    } else if (key === '--concurrency' || key === '--jobs') {
      if (concurrency !== undefined) throw new CatalogueUsageError('Repeated argument ' + key);
      if (!/^[1-9][0-9]*$/u.test(value) || Number(value) > 32) {
        throw new CatalogueUsageError(key + ': expected an integer from 1 to 32');
      }
      concurrency = Number(value);
    } else {
      if (!['--program', '--assets', '--out', '--on-error'].includes(key) || values.has(key)) throw new CatalogueUsageError('Unknown or repeated argument ' + key);
      values.set(key, value);
    }
  }
  if (!flags.has('--local-only')) throw new CatalogueUsageError('--local-only is required; this command has no provider route');
  if (flags.has('--resume') && flags.has('--fresh')) throw new CatalogueUsageError(RESUME_OR_FRESH);
  for (const flag of ['--program', '--assets', '--out']) {
    if (!values.has(flag)) throw new CatalogueUsageError(flag + ': required');
  }
  const onError = values.get('--on-error');
  if (onError !== undefined && onError !== 'fail' && onError !== 'report-and-continue') throw new CatalogueUsageError('Unknown --on-error policy');
  return {
    ...(onError ? { onError } : {}),
    ...(flags.has('--resume') ? { resume: true } : {}),
    ...(flags.has('--fresh') ? { fresh: true } : {}),
    ...(concurrency !== undefined ? { concurrency } : {}),
    program: resolve(values.get('--program')!), assets: resolve(values.get('--assets')!), out: resolve(values.get('--out')!), photos, dryRun: flags.has('--dry-run'),
  };
}
