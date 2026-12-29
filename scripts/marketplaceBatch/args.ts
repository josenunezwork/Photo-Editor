// Command-line parsing for `npm run marketplace:batch` (MKT1 lane C). Unknown flags, missing
// values and inconsistent SAM flag groups are usage errors (exit 2) before any file is touched.

import { EXIT_CODES_HELP } from '../run/exitCodes';
import { parseSize } from './outputSize';

export const USAGE = `Usage: npm run marketplace:batch -- --in <dir> --out <dir> --profile amazon-main[,shopify,ebay,walmart,<custom.json>]
  [--shadow none|contact-soft|contact-firm|drop-soft] [--format png|jpeg] [--walmart-min N] [--mask-dir <dir>]
  [--sam none|sam31] [--sam31-python P --sam31-checkpoint C --sam31-code-root R] [--text-prompt "product"] [--prompt-map stems.json]
  [--subject-policy auto|opaque|thin|transparent|reflective] [--hole-policy background|preserve]
  [--size N|WxH] [--no-upscale|--upscale] [--mask-feather PX] [--keep-tone]
  [--concurrency 2] [--limit N] [--include-webp] [--resume | --fresh] [--on-error report-and-continue|fail] [--json] [-h]
Cuts a product out of a plain backdrop only. For photos taken in a room run catalogue:release first, and give this command its finished pictures.
Takes the JPEG and PNG photos of the folder itself, and WebP with --include-webp. Anything else in it is named under "Left out".
Running the same command again continues the run in --out: finished photos are kept, the others are made.
--resume also continues with changed settings; --fresh makes every photo again and deletes nothing.
--mask-dir takes your own cut-out masks: gray PNGs, white = product, at the photo's size, named <photo name>.png or <SHA-256>.png.
  The mask is used as it is. --mask-feather softens its edge by 1-10 source pixels (default 0).
  Nothing is enlarged unless you ask. A failed check holds the photo; its picture stays in images/.
--subject-policy thin, transparent or reflective holds a photo of a wire, a glass or a mirror instead of cutting it out badly,
  unless you give a mask for it.
--hole-policy background (the default) clears a part inside the outline that has the backdrop's color, like the gap in a handle;
  preserve leaves it, for products with a white label.
--size sets the output size; a small photo is enlarged to reach it. With --no-upscale it is the largest size allowed.
--upscale enlarges to the profile's own size, as runs without --mask-dir do.
--keep-tone states that light and color must not change. This command never changes them; the report records the request.
Every photo ends as pass, look or held with a reason (verdict and reason in report.json, photoVerdict and photoReason in report.csv).
A photo whose product cannot be cut out is held and gets no picture. A cutout that lost, whitened or tore a part, or kept
patches of the old backdrop, is held and its picture is written under held/ instead of images/, for inspection.
A cutout passes when two cutters agree on it, its outline follows the photo's own edges and nothing is left inside or outside
it; doubtful ones, and any that touch the edge of the photo, are look.
With --on-error fail, errors, failed checks and held photos exit 2. Otherwise a finished run exits 0, and an error exits 2.
${EXIT_CODES_HELP}`;

export class UsageError extends Error {
  constructor(message: string) { super(message); this.name = 'UsageError'; }
}

export interface SamRuntimeArgs { readonly python: string; readonly checkpoint: string; readonly codeRoot: string }

export interface BatchArgs {
  readonly subjectPolicy?: 'auto' | 'opaque' | 'thin' | 'transparent' | 'reflective';
  readonly holePolicy?: 'background' | 'preserve';
  readonly inDir: string;
  readonly outDir: string;
  /** Profile ids, or paths ending in `.json` for custom profiles, in the order given. */
  readonly profiles: readonly string[];
  readonly shadow: string;
  /** null = each profile's own export format. */
  readonly format: 'png' | 'jpeg' | null;
  readonly walmartMin: number | null;
  readonly maskDir: string | null;
  readonly sam: 'none' | 'sam31';
  readonly sam31: SamRuntimeArgs | null;
  readonly textPrompt: string;
  /** JSON file mapping input stems to extra SAM 3.1 nouns; null when not given. */
  readonly promptMap: string | null;
  readonly concurrency: number;
  readonly limit: number | null;
  readonly includeWebp?: boolean;
  readonly resume?: boolean;
  readonly fresh?: boolean;
  readonly onError?: 'report-and-continue' | 'fail';
  readonly json?: boolean;
  /** The caller's output size, in place of the profile's. */
  readonly size?: Readonly<{ width: number; height: number }>;
  /** Set only when --upscale or --no-upscale was given; see `upscaleAllowed` for the default. */
  readonly upscale?: boolean;
  /** Softening of a supplied mask's edge, source pixels. */
  readonly maskFeather?: number;
  readonly keepTone?: boolean;
}

const VALUE_FLAGS = new Set(['--in', '--out', '--profile', '--shadow', '--format', '--walmart-min', '--mask-dir', '--sam', '--sam31-python', '--sam31-checkpoint', '--sam31-code-root', '--text-prompt', '--prompt-map', '--concurrency', '--limit', '--subject-policy', '--hole-policy', '--on-error', '--size', '--mask-feather']);

/** True when `-h` appears as a flag (not as a value to a value-taking flag). `--help` stays a usage error (exit 2). */
export function isHelpRequest(argv: readonly string[]): boolean {
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]!;
    if (token === '--') continue;
    if (token === '-h') return true;
    if (VALUE_FLAGS.has(token)) {
      const next = argv[index + 1];
      if (next !== undefined && !(next.startsWith('--') && VALUE_FLAGS.has(next))) index += 1;
    }
  }
  return false;
}

function positiveInteger(flag: string, value: string, maximum: number): number {
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < 1 || number > maximum) throw new UsageError(flag + ' must be an integer from 1 to ' + maximum + '.');
  return number;
}

/** SAM 2.1 was removed (ADR 0098); its flags get a usage error that names the replacement. */
const REMOVED_SAM2_FLAGS = new Set(['--sam-python', '--sam-checkpoint', '--sam-code-root']);

function samGroup(values: Map<string, string>, prefix: '--sam31', label: string): SamRuntimeArgs | null {
  const python = values.get(prefix + '-python'); const checkpoint = values.get(prefix + '-checkpoint'); const codeRoot = values.get(prefix + '-code-root');
  if (python === undefined && checkpoint === undefined && codeRoot === undefined) return null;
  if (!(python && checkpoint && codeRoot)) throw new UsageError(label + ' requires ' + prefix + '-python, ' + prefix + '-checkpoint, and ' + prefix + '-code-root together.');
  return { python, checkpoint, codeRoot };
}

export function parseBatchArgs(argv: readonly string[]): BatchArgs {
  const values = new Map<string, string>();
  let resume = false, fresh = false, includeWebp = false, json = false, keepTone = false;
  let upscale: boolean | undefined;
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index]!;
    if (flag === '--') continue;
    if (flag === '--include-webp') {
      if (includeWebp) throw new UsageError('--include-webp was given twice.');
      includeWebp = true;
      continue;
    }
    if (flag === '--resume') {
      if (resume) throw new UsageError('--resume was given twice.');
      resume = true;
      continue;
    }
    if (flag === '--fresh') {
      if (fresh) throw new UsageError('--fresh was given twice.');
      fresh = true;
      continue;
    }
    if (flag === '--json') {
      if (json) throw new UsageError('--json was given twice.');
      json = true;
      continue;
    }
    if (flag === '--keep-tone') {
      if (keepTone) throw new UsageError('--keep-tone was given twice.');
      keepTone = true;
      continue;
    }
    if (flag === '--upscale' || flag === '--no-upscale') {
      if (upscale !== undefined) throw new UsageError('Give --upscale or --no-upscale once, not both.');
      upscale = flag === '--upscale';
      continue;
    }
    if (REMOVED_SAM2_FLAGS.has(flag)) throw new UsageError('SAM 2.1 was removed; use --sam sam31 with --sam31-python, --sam31-checkpoint and --sam31-code-root.');
    if (!VALUE_FLAGS.has(flag)) throw new UsageError('Unknown argument ' + JSON.stringify(flag) + '.');
    const value = argv[index + 1];
    if (value === undefined || (value.startsWith('--') && VALUE_FLAGS.has(value))) throw new UsageError(flag + ' needs a value.');
    if (values.has(flag)) throw new UsageError(flag + ' was given twice.');
    values.set(flag, value);
    index += 1;
  }
  if (resume && fresh) throw new UsageError('--resume keeps finished photos and --fresh makes them again; choose one.');
  const inDir = values.get('--in'); const outDir = values.get('--out'); const profileList = values.get('--profile');
  if (!inDir) throw new UsageError('--in is required.');
  if (!outDir) throw new UsageError('--out is required.');
  if (!profileList) throw new UsageError('--profile is required.');
  const profiles = profileList.split(',').map(entry => entry.trim()).filter(Boolean);
  if (profiles.length === 0) throw new UsageError('--profile needs at least one profile.');
  if (new Set(profiles).size !== profiles.length) throw new UsageError('--profile lists a profile twice.');
  const format = values.get('--format') ?? null;
  if (format !== null && format !== 'png' && format !== 'jpeg') throw new UsageError('--format must be png or jpeg.');
  const walmartMinText = values.get('--walmart-min');
  const walmartMin = walmartMinText === undefined ? null : positiveInteger('--walmart-min', walmartMinText, 10000);
  if (profiles.includes('walmart') && walmartMin === null) throw new UsageError('The walmart profile needs --walmart-min: published minimum sizes disagree, so there is no default.');
  const sam = values.get('--sam') ?? 'none';
  if (sam === 'sam2') throw new UsageError('SAM 2.1 was removed; use --sam sam31 with --sam31-python, --sam31-checkpoint and --sam31-code-root.');
  if (sam !== 'none' && sam !== 'sam31') throw new UsageError('--sam must be none or sam31.');
  const sam31 = samGroup(values, '--sam31', 'SAM 3.1');
  if (sam === 'sam31' && !sam31) throw new UsageError('--sam sam31 requires --sam31-python, --sam31-checkpoint, and --sam31-code-root.');
  const textPrompt = values.get('--text-prompt') ?? 'product';
  if (textPrompt.length > 120) throw new UsageError('--text-prompt is limited to 120 characters.');
  const subjectPolicy = values.get('--subject-policy') ?? 'auto';
  if (subjectPolicy !== 'auto' && subjectPolicy !== 'opaque' && subjectPolicy !== 'thin' && subjectPolicy !== 'transparent' && subjectPolicy !== 'reflective') throw new UsageError('--subject-policy must be auto, opaque, thin, transparent or reflective.');
  const holePolicy = values.get('--hole-policy') ?? 'background';
  if (holePolicy !== 'background' && holePolicy !== 'preserve') throw new UsageError('--hole-policy must be background or preserve.');
  const onError = values.get('--on-error') ?? 'report-and-continue';
  if (onError !== 'report-and-continue' && onError !== 'fail') throw new UsageError('Unknown --on-error policy.');
  const sizeText = values.get('--size');
  const size = sizeText === undefined ? null : parseSize(sizeText);
  if (sizeText !== undefined && !size) throw new UsageError('--size must be one number or WIDTHxHEIGHT, 64 to 10000 px a side and at most 64 MP.');
  const featherText = values.get('--mask-feather');
  const maskFeather = featherText === undefined || featherText === '0' ? 0 : positiveInteger('--mask-feather', featherText, 10);
  if (maskFeather && !values.has('--mask-dir')) throw new UsageError('--mask-feather needs --mask-dir.');
  return {
    ...(size ? { size } : {}),
    ...(upscale === undefined ? {} : { upscale }),
    ...(maskFeather ? { maskFeather } : {}),
    ...(keepTone ? { keepTone } : {}),
    ...(resume ? { resume } : {}),
    ...(fresh ? { fresh } : {}),
    ...(includeWebp ? { includeWebp } : {}),
    ...(json ? { json } : {}),
    ...(values.has('--on-error') ? { onError } : {}),
    subjectPolicy, holePolicy,
    inDir, outDir, profiles,
    shadow: values.get('--shadow') ?? 'none',
    format,
    walmartMin,
    maskDir: values.get('--mask-dir') ?? null,
    sam,
    sam31,
    textPrompt,
    promptMap: values.get('--prompt-map') ?? null,
    concurrency: positiveInteger('--concurrency', values.get('--concurrency') ?? '2', 16),
    limit: values.has('--limit') ? positiveInteger('--limit', values.get('--limit')!, 1_000_000) : null,
  };
}
