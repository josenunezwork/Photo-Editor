import { readFile } from 'node:fs/promises';
import { sep } from 'node:path';
import { hasNoDuplicateJsonKeys } from '@/lib/automation/core/canonicalJson';
import {
  GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET,
  GENERAL_IMAGE_METHOD_PORTABLE_FILE_MAX_BYTES,
} from '@/lib/automation/generalImage/methodJsonBudgets';
import type { LocalMethodParameters } from '@/lib/automation/generalImage/methodInvocation';
import { isSmallPhotosAnswer, SMALL_PHOTOS_ANSWERS, SMALL_PHOTOS_WORDS } from '@/lib/automation/generalImage/methodRunAnswers';
import { editableBeside, readRegularMethodFile } from './catalogue/methodFileIO';
import { message as formatErrorMessage } from './catalogue/storage';
import type { MethodRunOptions, MethodRunRow } from './catalogue/methodRun';
import { REVIEW_PACK_USAGE, reviewStep } from './catalogue/reviewPack/command';
import { SHOW_USAGE } from './catalogue/showProduct/command';
import { EXIT_CODES_HELP, exitCodes } from './run/exitCodes';

const review = reviewStep(process.argv.slice(2), process.argv.slice(2).find(arg => arg !== '--') === 'run');
const exit = exitCodes(review.rest);

const usage = [
  'npm --silent run method -- create --file FILE.look.json --name NAME --size WIDTHxHEIGHT [options]',
  'npm --silent run method -- upgrade --in OLD.look.json --out NEW.look.json --sample PHOTO_DIR',
  'npm --silent run method -- margin-marks --in DIR --out FILE.json --contact-sheet FILE.html [--approve-ids ID,ID] [--brand-marks FILE]',
  'npm --silent run method -- run --method FILE --in DIR --out DIR [options]',
  'npm --silent run method -- package --in DIR (--out RUN_DIR | --runs FILE) --file CATALOGUE.zip --sku-map FILE [--require-target-size WIDTHxHEIGHT]',
  'npm --silent run method -- review-project --in DIR (--out RUN_DIR | --runs FILE) --file PROJECT.gatesproject --name NAME',
  'npm --silent run method -- show --out RUN_DIR [--photo PATH --pictures DIR …]',
  'npm --silent run method -- audit-set --in DIR [--out DIR] [--limit N] [--recursive] [--write-look FILE.look.json]',
  'npm --silent run method -- proof-sheet --method FILE --in DIR --out DIR --file FILE [--photos written|all] [--pairs-per-page 6|12]',
  '',
  'Apply a saved .look.json locally to PNG, JPEG, WebP, HEIC/HEIF and DNG files in nested folders. No photos are uploaded.',
  '',
  'Create options',
  '  --margin FRACTION      Margin on each side of the limiting axis (0.05–0.45, default 0.075).',
  '  --background #RRGGBB  Background color (default #ffffff).',
  '  --shadow keep|remove|add  Contact shadow policy (default keep).',
  '  --reference-photo FILE  Match exposure and white balance to this photo of the same product or colorway; different colorways change product color.',
  '  --max-enlargement N   Maximum product scale (1–1.5, default 1.25).',
  '  --when-too-small needs-check|keep-size  Hold or keep native product scale if the Look would enlarge it too much.',
  '  --keep-size-min-fill FRACTION  Minimum share of the margin-allotted span (0.1–1, 0.9 for a new keep-size Look).',
  '  --anchor-clipped      Anchor a product cut off by the photo edge flush against that edge (transparent background).',
  '  --leave-out-margin-marks FILE  Use only marks approved with method margin-marks.',
  '  --replace-logo PNG    Replace learned marks with a still sRGB PNG (at most 1024 px per edge).',
  '  --remove-logo         Remove learned marks without adding a replacement.',
  '  --logo-corner CORNER  top-left, top-right, bottom-left or bottom-right (default bottom-right).',
  '  --logo-placement legacy|canvas-anchor|surface-quad  How the replacement is placed. A PNG with transparent pixels',
  '                         defaults to canvas-anchor; a fully opaque PNG stays on legacy so a filled badge keeps its fill.',
  '                         surface-quad follows the verified old mark and holds the photo when there is none.',
  '  --logo-width FRACTION Replacement width (0.05–0.35): of the canvas width under legacy, or of the shorter edge',
  '                         applied to the trimmed ink under canvas-anchor.',
  '  --logo-inset FRACTION Distance from both edges (0–0.15, default 0.02).',
  '',
  'Run options',
  '  --layer-program        Apply a v6 look or a saved .role-method.json to one folder.',
  '  --catalogue-release    Retry unsafe logo removal with a native kept logo.',
  '                         A role method streams local PNGs, supports --resume, and uses --jobs 1.',
  '                         Its --proof-sheet writes HTML and --escalate records a local review queue.',
  '  --keep-captions        Keep recurring margin captions held during method run.',
  '  --json                 Write one summary JSON object to stdout. Progress goes to stderr.',
  '  --dry-run              List inputs and validate settings without decoding photos or writing files. Prints JSON.',
  '                         Running the same command again continues the run: finished photos whose original, settings and',
  '                         outputs are unchanged are kept. A photo whose worker process dies is tried once more.',
  '                         Ctrl+C lets the photos in hand finish and stops; a second one ends at once.',
  '  --resume               Continue although the look or a setting changed. Every photo is made again with the new settings.',
  '  --fresh                Make every photo again. A file that comes out different replaces the old one, which is kept in',
  '                         .replaced-outputs inside --out. After Ctrl+C, leave it out to go on with the photos that are left.',
  '  --small-photos ANSWER  One answer for every photo held only because its product is too small for the Look:',
  ...SMALL_PHOTOS_ANSWERS.map(answer => `                         ${answer.padEnd(15)} ${SMALL_PHOTOS_WORDS[answer]}`),
  '                         Without an answer the product is enlarged as far as any Look may and the photo is finished at the size',
  '                         it can have. Such a photo is listed apart, as one to look at. With --baseline, --allow-smaller or',
  '                         --catalogue-release, and in a folder begun before this, it is held.',
  '  [--allow-smaller]      After an enlargement-only hold, try a smaller frame or keep the product at native scale.',
  '                         Unlike --small-photos, the picture can come out smaller than the size asked for.',
  '  --sources PATH,PATH|@FILE.json  Run only these exact paths relative to --in. JSON lists are limited to 1 MB.',
  '  --witness-sources PATH,PATH|@FILE.json  Learn set marks and captions from these paths (including every --sources path).',
  '  --parameters JSON      Override the look’s bounded scalar parameters.',
  '  --jobs N               Limit worker slots (1–32), for the set scans and for photo work alike. Default: the smaller of the',
  '                         CPU count, 32 and free memory (minus 1 GiB) over each worker\'s share. A finished run resumes with no workers.',
  '  --mattes DIR           Use local mattes named <sha256 of source bytes>.png.',
  '  --subject-map FILE     Map input paths or SHA-256 hashes to product nouns. Hash matches take priority.',
  '  --baseline FRACTION   Align a comparable role and view in --in at this fraction of output height (0 < fraction <= 1).',
  '  [--brand-marks auto|off|FILE] Learn shared corner marks from at least three different photos (default auto),',
  '                         skip them (off), or use a set saved by --save-brand-marks for a folder too small to learn from.',
  '                         Every photo is still matched against the set; a photo with a different mark needs a check.',
  '  --save-brand-marks FILE  After the run, save the marks learned here to a new file (never overwritten).',
  '  --proof-sheet FILE     Write a before/after sheet as PDF, PNG or JPEG.',
  '  --escalate --image-cost-micros N [--yes]',
  '                         Plan engine requests for eligible text overlays at the given per-photo cap in micro-dollars.',
  '                         --yes writes engine-queue.json. These options send nothing.',
  ...REVIEW_PACK_USAGE.split('\n').map(line => '  ' + line),
  ...SHOW_USAGE.split('\n').map(line => '  ' + line),
  '  -h, --help             Show this help.',
  '',
  'Dry run requires a fresh output path and cannot be combined with resume, fresh, proof-sheet output or escalation.',
  'The run writes PNGs, editable .gates files, rows.ndjson, receipt.json and exceptions.json.',
  'Each photo gets a verdict (pass, look or held) and a reason in receipt.json and in the summary.',
  'Without --json, stdout streams JSON lines for photo progress and totals.',
  'Exit 0 for all written or planned, 2 for photos that need a check, and 1 for invalid or fatal runs.',
  EXIT_CODES_HELP,
  'Package takes a JSON object from exact receipt source paths to unique SKUs. It includes written PNGs only.',
  'Package reports a dimension histogram. --require-target-size refuses the ZIP if any written PNG differs.',
  'A package with held photos exits 2 and still writes the verified ZIP. Zero written photos produce no ZIP.',
  'Review-project packages editable results, held drafts, and originals for held photos without drafts.',
  'For separate looks, --runs maps direct child photo folders to completed run directories.',
].join('\n');

function usageError(message: string) {
  return new Error(message + ' See npm --silent run method -- --help.');
}

function parseFlags(args: readonly string[], valueFlags: readonly string[], switches: readonly string[] = []) {
  const flags = new Map<string, string>();
  for (let index = 0; index < args.length; index++) {
    const key = args[index]!;
    if (!switches.includes(key) && !valueFlags.includes(key)) throw usageError('Unknown option ' + key + '.');
    if (flags.has(key)) throw usageError('Duplicate option ' + key + '.');
    const value = switches.includes(key) ? 'true' : args[++index];
    if (!value || value.startsWith('--')) throw usageError('Missing value for ' + key + '.');
    flags.set(key, value);
  }
  return flags;
}

function requiredFlag(flags: ReadonlyMap<string, string>, name: string) {
  const value = flags.get(name);
  if (value === undefined) throw usageError('Missing required option ' + name + '.');
  return value;
}

// Must match METHOD_BUDGET.maxUtf8Bytes in projectMethodSynthesis.
const ROLE_METHOD_FILE_MAX_BYTES = 250_000;

async function readPortableMethod(path: string): Promise<unknown> {
  const methodBytes = await readFile(path);
  if (methodBytes.length > ROLE_METHOD_FILE_MAX_BYTES) throw new Error('Method file exceeds the size limit.');
  const text = methodBytes.toString('utf8');
  if (!hasNoDuplicateJsonKeys(text, GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET.maxDepth)) {
    throw new Error('Method file contains invalid JSON or duplicate keys.');
  }
  const method: unknown = JSON.parse(text);
  const schema = typeof method === 'object' && method !== null && 'schema' in method ? method.schema : undefined;
  if (methodBytes.length > GENERAL_IMAGE_METHOD_PORTABLE_FILE_MAX_BYTES && schema !== 'project-role-method-v1') {
    throw new Error('Method file exceeds the size limit.');
  }
  return method;
}

function rejectUnrunnableMethodSchema(method: unknown): void {
  const schema = typeof method === 'object' && method !== null && 'schema' in method ? method.schema : undefined;
  if (typeof schema !== 'string') return;
  if (/^general-image-method-v[1-5]$/.test(schema)) {
    throw new Error(`This is an older look (${schema}). Older looks are read-only: recreate it as a current look (general-image-method-v6) in the app or with the create command.`);
  }
  if (schema === 'recorded-automation-v1') {
    throw new Error('This is a recorded automation file, not a look. Run it with npm run automation:run -- --automation FILE --in DIR --out DIR.');
  }
}

async function readSources(value: string, flag = '--sources'): Promise<readonly string[]> {
  if (!value.startsWith('@')) return value.split(',');
  const bytes = await readRegularMethodFile(value.slice(1), 1024 * 1024).catch(() => {
    throw usageError(`${flag} @FILE requires a regular JSON file of at most 1 MB.`);
  });
  const sources: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (!Array.isArray(sources) || !sources.every(source => typeof source === 'string')) {
    throw usageError(`${flag} @FILE requires a JSON array of paths.`);
  }
  return sources;
}

function parsePackageSize(value: string | undefined) {
  if (value === undefined) return undefined;
  const match = /^(\d+)x(\d+)$/u.exec(value);
  const width = Number(match?.[1]);
  const height = Number(match?.[2]);
  if (![width, height].every(edge => Number.isSafeInteger(edge) && edge > 0 && edge <= 16384)) {
    throw usageError('--require-target-size needs WIDTHxHEIGHT with edges from 1 to 16384 pixels.');
  }
  return { width, height };
}

function parseParameters(text: string): LocalMethodParameters {
  const message = 'Parameters must be a scalar JSON object.';
  if (!hasNoDuplicateJsonKeys(text, 4)) throw new Error(message);
  const parameters: unknown = JSON.parse(text);
  if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)
    || Object.values(parameters).some(value => typeof value !== 'string' && typeof value !== 'boolean'
      && (typeof value !== 'number' || !Number.isFinite(value)))) {
    throw new Error(message);
  }
  return parameters as LocalMethodParameters;
}

function photoSummary(row: MethodRunRow) {
  const png = row.outputs.find(output => output.path.endsWith('.png')
    && (row.status === 'written' || output.path.startsWith('needs-check' + sep)));
  const hasPair = png && editableBeside(png.path, row.outputs);
  return {
    source: row.source,
    status: row.status,
    reason: row.holdReason ?? row.failures[0] ?? null,
    outputPath: hasPair ? png.path : null,
    ...(row.fallback ? { fallback: row.fallback, outputWidth: row.outputWidth, outputHeight: row.outputHeight } : {}),
    ...(row.outputFill !== undefined ? { outputFill: row.outputFill } : {}),
    ...(row.keptOwnSize ? { keptOwnSize: row.keptOwnSize } : {}),
    ...(row.smallPhoto ? { smallPhoto: row.smallPhoto } : {}),
    ...(row.standsSmaller ? { standsSmaller: row.standsSmaller } : {}),
    verdict: row.verdict,
    verdictReason: row.reason ?? null,
  };
}

async function main() {
  const [subcommand, ...args] = exit.argv.filter(arg => arg !== '--');
  const help = subcommand === undefined || [subcommand, ...args].some(arg => arg === '--help' || arg === '-h');
  if (exit.shared && !help && (subcommand !== 'run' || args.includes('--layer-program'))) {
    throw usageError('--exit-codes works only with run, without --layer-program: nothing else here answers photo by photo.');
  }
  if (subcommand === 'show' && !help) {
    const { runShowCommand } = await import('./catalogue/showProduct/command');
    await runShowCommand(args);
    return;
  }
  if (subcommand === 'audit-set') {
    const { runAuditSetCommand } = await import('./catalogue/auditSet');
    try { await runAuditSetCommand(args); }
    catch (error) {
      console.error('Catalogue preparation refused: ' + (error instanceof Error ? error.message : String(error)));
      process.exitCode = 2;
    }
    return;
  }
  if (help) {
    console.log(usage);
    return;
  }
  if (subcommand === 'create') {
    const flags = parseFlags(args, [
      '--file', '--name', '--size', '--margin', '--background', '--shadow', '--max-enlargement',
      '--reference-photo', '--when-too-small', '--keep-size-min-fill', '--leave-out-margin-marks',
      '--replace-logo', '--logo-corner', '--logo-width', '--logo-inset', '--logo-placement',
    ], ['--remove-logo', '--anchor-clipped']);
    const { createMethodFile } = await import('./catalogue/methodCreate');
    const result = await createMethodFile({
      file: requiredFlag(flags, '--file'),
      name: requiredFlag(flags, '--name'),
      size: requiredFlag(flags, '--size'),
      margin: flags.get('--margin'),
      background: flags.get('--background'),
      shadow: flags.get('--shadow'),
      referencePhoto: flags.get('--reference-photo'),
      leaveOutMarginMarks: flags.get('--leave-out-margin-marks'),
      maxEnlargement: flags.get('--max-enlargement'),
      whenTooSmall: flags.get('--when-too-small'),
      keepSizeMinFill: flags.get('--keep-size-min-fill'),
      ...(flags.has('--anchor-clipped') ? { anchorClipped: true } : {}),
      replacement: flags.get('--replace-logo'),
      removeLogo: flags.has('--remove-logo'),
      logoCorner: flags.get('--logo-corner'),
      logoWidth: flags.get('--logo-width'),
      logoInset: flags.get('--logo-inset'),
      logoPlacement: flags.get('--logo-placement'),
    });
    const { opaqueLogoKeptLegacy, ...created } = result;
    if (opaqueLogoKeptLegacy) {
      console.error('Note: the replacement logo has no transparent pixels, so it keeps legacy placement with its background; pass --logo-placement canvas-anchor to key out a solid background.');
    }
    if (result.referenceTone) {
      const { PROJECT_REFERENCE_MAX_EV } = await import('@/lib/automation/generalImage/methodRecipeTypes');
      console.error(`Warning: --reference-photo equalises product brightness toward the reference (up to ${PROJECT_REFERENCE_MAX_EV} EV). Use it only on photos of the same product or colourway.`);
    }
    console.log(JSON.stringify({ type: 'created-look', ...created }));
    return;
  }
  if (subcommand === 'upgrade') {
    const flags = parseFlags(args, ['--in', '--out', '--sample']);
    const { upgradeMethodFile } = await import('./catalogue/methodUpgrade');
    const result = await upgradeMethodFile({
      input: requiredFlag(flags, '--in'),
      out: requiredFlag(flags, '--out'),
      sample: flags.get('--sample'),
    });
    console.log(JSON.stringify({ type: 'upgraded-look', ...result }));
    return;
  }
  if (subcommand === 'margin-marks') {
    const flags = parseFlags(args, ['--in', '--out', '--contact-sheet', '--approve-ids', '--brand-marks']);
    const { writeMethodMarginMarks } = await import('./catalogue/methodMarginMarks');
    const { exitCode, ...result } = await writeMethodMarginMarks({
      input: requiredFlag(flags, '--in'),
      out: requiredFlag(flags, '--out'),
      contactSheet: requiredFlag(flags, '--contact-sheet'),
      approveIds: flags.get('--approve-ids')?.split(','),
      brandMarks: flags.get('--brand-marks'),
    });
    console.log(JSON.stringify({ type: 'margin-marks', ...result }));
    process.exitCode = exitCode;
    return;
  }
  if (subcommand === 'proof-sheet') {
    const flags = parseFlags(args, ['--method', '--in', '--out', '--file', '--photos', '--pairs-per-page']);
    const pairs = flags.has('--pairs-per-page') ? Number(flags.get('--pairs-per-page')) : 12;
    if (pairs !== 6 && pairs !== 12) throw usageError('--pairs-per-page accepts 6 or 12.');
    const photos = flags.get('--photos') ?? 'all';
    if (photos !== 'written' && photos !== 'all') throw usageError('--photos accepts written or all.');
    const { writeMethodProofSheet } = await import('./catalogue/proofSheet');
    const summary = await writeMethodProofSheet({
      method: await readPortableMethod(requiredFlag(flags, '--method')),
      input: requiredFlag(flags, '--in'),
      out: requiredFlag(flags, '--out'),
      file: requiredFlag(flags, '--file'),
      photos,
      pairsPerPage: pairs,
    });
    console.log(JSON.stringify({ type: 'proof-sheet', ...summary }));
    return;
  }
  if (subcommand === 'package') {
    const flags = parseFlags(args, ['--in', '--out', '--runs', '--file', '--sku-map', '--require-target-size']);
    const { packageMethodCatalogue } = await import('./catalogue/methodPackage');
    const result = await packageMethodCatalogue({
      input: requiredFlag(flags, '--in'),
      out: flags.get('--out'),
      runs: flags.get('--runs'),
      file: requiredFlag(flags, '--file'),
      skuMap: requiredFlag(flags, '--sku-map'),
      requireTargetSize: parsePackageSize(flags.get('--require-target-size')),
    });
    console.log(JSON.stringify({ type: 'catalogue-package', ...result }));
    process.exitCode = result.needsCheck ? 2 : 0;
    return;
  }
  if (subcommand === 'review-project') {
    const flags = parseFlags(args, ['--in', '--out', '--runs', '--file', '--name']);
    const { exportMethodReviewProject } = await import('./catalogue/methodReviewProject');
    const result = await exportMethodReviewProject({
      input: requiredFlag(flags, '--in'),
      out: flags.get('--out'),
      runs: flags.get('--runs'),
      file: requiredFlag(flags, '--file'),
      name: requiredFlag(flags, '--name'),
    });
    console.log(JSON.stringify({ type: 'review-project', ...result }));
    process.exitCode = result.excluded ? 2 : 0;
    return;
  }

  if (subcommand !== 'run') throw usageError('Choose create, upgrade, margin-marks, run, proof-sheet, package, review-project, show or audit-set.');
  const flags = parseFlags(args, [
    '--method', '--in', '--out', '--parameters', '--jobs', '--mattes', '--subject-map', '--brand-marks', '--baseline',
    '--proof-sheet', '--image-cost-micros', '--save-brand-marks', '--sources', '--witness-sources', '--small-photos',
  ], ['--resume', '--fresh', '--dry-run', '--json', '--allow-smaller', '--escalate', '--yes', '--layer-program', '--keep-captions', '--catalogue-release']);
  if (flags.has('--catalogue-release') && flags.has('--layer-program')) {
    throw usageError('--catalogue-release cannot be combined with --layer-program.');
  }
  for (const flag of ['--sources', '--witness-sources']) if (flags.has(flag) && flags.has('--layer-program')) {
    throw usageError(`${flag} cannot be combined with --layer-program.`);
  }
  const smallPhotos = flags.get('--small-photos');
  if (smallPhotos !== undefined && !isSmallPhotosAnswer(smallPhotos)) throw usageError(`--small-photos accepts ${SMALL_PHOTOS_ANSWERS.join(', ')}.`);
  for (const flag of ['--allow-smaller', '--layer-program']) if (smallPhotos !== undefined && flags.has(flag)) {
    throw usageError(`--small-photos cannot be combined with ${flag}.`);
  }
  const input = requiredFlag(flags, '--in');
  const out = requiredFlag(flags, '--out');
  const methodPath = requiredFlag(flags, '--method');
  const dryRun = flags.has('--dry-run');
  if (dryRun && (flags.has('--resume') || flags.has('--fresh') || flags.has('--proof-sheet') || flags.has('--escalate'))) {
    throw usageError('--dry-run cannot be combined with --resume, --fresh, --proof-sheet or --escalate.');
  }
  if (flags.has('--resume') && flags.has('--fresh')) throw usageError('Use --resume or --fresh, not both.');
  const method = await readPortableMethod(methodPath);
  rejectUnrunnableMethodSchema(method);
  if (typeof method === 'object' && method !== null && 'schema' in method && method.schema === 'project-role-method-v1') {
    if (!flags.has('--layer-program')) throw usageError('A role method needs --layer-program.');
    if (flags.has('--jobs') && flags.get('--jobs') !== '1') throw usageError('A role method runs with --jobs 1 only.');
    const unsupported = ['--fresh', '--parameters', '--mattes', '--subject-map', '--brand-marks', '--save-brand-marks', '--allow-smaller', '--baseline',
      '--yes', '--image-cost-micros', '--keep-captions'].filter(flag => flags.has(flag));
    if (unsupported.length) throw usageError(`A role method cannot be combined with ${unsupported.join(', ')}.`);
    const { readProjectRoleMethod } = await import('@/lib/automation/generalImage/projectMethodSynthesis');
    const verified = await readProjectRoleMethod(method);
    if (!verified) throw new Error('Role method could not be verified.');
    const { runProjectRoleMethodFiles } = await import('./catalogue/projectRoleMethodFiles');
    const result = await runProjectRoleMethodFiles({ method: verified, input, out,
      resume: flags.has('--resume'), dryRun, proofSheet: flags.get('--proof-sheet'), recordQueue: flags.has('--escalate') });
    console.log(JSON.stringify(result));
    process.exitCode = result.needsCheck ? 2 : 0;
    return;
  }
  // The cap is checked before any photo is processed, so a bad escalation flag never costs a full local run.
  const cap = flags.has('--image-cost-micros') ? Number(flags.get('--image-cost-micros')) : null;
  if ((flags.has('--escalate') && (cap === null || !Number.isSafeInteger(cap) || cap <= 0 || cap > 100_000_000))
    || (!flags.has('--escalate') && (flags.has('--yes') || cap !== null))) throw usageError('Check the escalation options.');
  const parameters = parseParameters(flags.get('--parameters') ?? '{}');
  const brandMarks = flags.get('--brand-marks');

  const options: MethodRunOptions = {
    method, input, out, parameters, allowSmaller: flags.has('--allow-smaller'),
    ...(smallPhotos !== undefined ? { answers: { smallPhotos } } : {}),
    keepCaptions: flags.has('--keep-captions'),
    catalogueRelease: flags.has('--catalogue-release'),
    ...(flags.has('--sources') ? { sources: await readSources(requiredFlag(flags, '--sources')) } : {}),
    ...(flags.has('--witness-sources') ? { witnessSources: await readSources(requiredFlag(flags, '--witness-sources'), '--witness-sources') } : {}),
    ...(flags.has('--jobs') ? { jobs: Number(flags.get('--jobs')) } : {}),
    ...(flags.has('--mattes') ? { mattes: flags.get('--mattes')! } : {}),
    ...(flags.has('--subject-map') ? { subjectMap: flags.get('--subject-map')! } : {}),
    ...(flags.has('--baseline') ? { baseline: Number(flags.get('--baseline')) } : {}),
    ...(brandMarks !== undefined ? { brandMarks } : {}),
    ...(flags.has('--save-brand-marks') ? { saveBrandMarks: flags.get('--save-brand-marks')! } : {}),
  };
  if (flags.has('--layer-program')) {
    if (['--resume', '--fresh', '--allow-smaller', '--subject-map', '--jobs', '--proof-sheet', '--escalate', '--baseline', '--save-brand-marks', '--keep-captions'].some(flag => flags.has(flag))) {
      throw usageError('--layer-program writes its own set summary to a new folder and cannot use those options.');
    }
    const { runRoleProgramMethodFiles } = await import('./catalogue/methodRun');
    const result = await runRoleProgramMethodFiles(options, dryRun, 'summary');
    if (result) {
      const needsCheck = result.photos.filter(photo => photo.verdict.state !== 'clean' || photo.outlier !== null).length + result.failedInputs.length;
      console.log(JSON.stringify({
        type: 'summary', programDigest: result.templateDigest, count: result.photos.length + result.failedInputs.length,
        needsCheck, providerRequests: result.providerCalls, providerSpend: result.spendMicros, tokensUsed: result.tokensUsed,
        note: 'The look was not proven with --layer-program, so look at every result.',
      }));
      process.exitCode = needsCheck ? 2 : 0;
    }
    return;
  }
  if (dryRun) {
    const { planMethodFiles } = await import('./catalogue/methodRun');
    const plan = await planMethodFiles(options);
    console.log(JSON.stringify({ type: 'dry-run', ...plan, providerRequests: 0, providerSpend: 0 }));
    process.exitCode = plan.needsCheck ? 2 : 0;
    return;
  }

  exit.accepted();
  const json = flags.has('--json');
  let resumed = 0;
  // Preload cleanup modules before installing the Ctrl+C handler: terminal Ctrl+C also kills the compiler that loads modules.
  const [{ continueMethodRun }, { noSharedLogoNote, possibleLogoWords, shadowsLeftOutNote, smallPhotosNote }, { finishesUnasked, standsSmallerNote }, { writeMethodProofSheet }, { secondOutlineForMethodRun }, escalation] = await Promise.all([
    import('./catalogue/methodContinue'), import('./catalogue/methodVerdict'), import('./catalogue/standSmaller'), import('./catalogue/proofSheet'), import('./catalogue/methodSecondOutline'),
    flags.has('--escalate') ? import('./catalogue/methodEscalate') : null, import('@/lib/automation/generalImage/roleProgram'),
  ]);
  const standSmaller = smallPhotos === undefined && !['--allow-smaller', '--catalogue-release', '--baseline'].some(flag => flags.has(flag)) && await finishesUnasked(out, flags.has('--fresh'));
  const { receipt, tally } = await continueMethodRun({
    ...options, ...(standSmaller ? { standSmaller } : {}),
    onProgress: progress => {
      if (progress.skipped) resumed++;
      if (!json) {
        console.log(JSON.stringify({ type: 'photo', ...progress }));
        return;
      }
      const photo = photoSummary(progress.row);
      const status = progress.skipped ? `resumed ${photo.status}` : photo.status;
      const said = possibleLogoWords(progress.row) ?? photo.reason, reason = said === null ? '' : ` (${JSON.stringify(said)})`;
      console.error(`[${progress.completed}/${progress.count}] ${status} ${JSON.stringify(photo.source)}${reason}`);
    },
  }, { resume: flags.has('--resume'), fresh: flags.has('--fresh') });
  const { line: secondLine, ...second } = await secondOutlineForMethodRun(options, receipt) ?? {};
  const verdicts = { pass: 0, look: 0, held: 0 };
  for (const { verdict } of receipt.rows) if (verdict) verdicts[verdict]++;
  const notes = [shadowsLeftOutNote(receipt.rows), standSmaller ? standsSmallerNote(receipt.rows) : smallPhotosNote(receipt.rows, options, { makesAgain: flags.has('--resume') || flags.has('--fresh'), savesMarks: flags.has('--save-brand-marks') }),
    noSharedLogoNote(receipt.rows, receipt.brandMarks)].filter(note => note !== null);
  const totals = { methodDigest: receipt.methodDigest, count: receipt.count, written: receipt.written,
    needsCheck: receipt.needsCheck, keptOwnSize: receipt.keptOwnSize, brandMarks: receipt.brandMarks, providerRequests: 0, providerSpend: 0,
    ...('standsSmaller' in receipt ? { standsSmaller: receipt.standsSmaller } : {}), ...(receipt.holdGroups ? { holdGroups: receipt.holdGroups } : {}), ...(notes.length ? { notes } : {}), verdicts, thisRun: tally, ...(secondLine ? { secondOutline: second } : {}) };
  if (json) console.error(`Kept at own size: ${receipt.keptOwnSize}`);
  else console.log(JSON.stringify(totals));

  const reviewed = await review.after(out);
  if (!json && Object.keys(reviewed).length) console.log(JSON.stringify({ type: 'review', ...reviewed }));
  let proofSheet;
  if (flags.has('--proof-sheet')) {
    proofSheet = { type: 'proof-sheet', ...await writeMethodProofSheet({
      method, input, out, file: flags.get('--proof-sheet')!, rows: receipt.rows,
    }) };
    if (!json) console.log(JSON.stringify(proofSheet));
  }
  let escalationPlan;
  if (escalation) {
    const { parseStoredGeneralImageMethodDefinition } = await import('@/lib/automation/generalImage/methodProtocol');
    const parsed = parseStoredGeneralImageMethodDefinition(method);
    const target = parsed?.schema === 'general-image-method-v6' ? parsed.artifact.targetProfile : undefined;
    const { plan, groups, queue, followUpHint } = await escalation.escalateMethodRun({ input, out, receipt, method: methodPath, target, perPhotoCapMicros: cap!, yes: flags.has('--yes') });
    escalationPlan = { type: 'escalation-plan', recipient: 'engine', photos: plan?.requests.length ?? 0,
      perPhotoCapMicros: cap, totalCapMicros: plan?.totalCapMicros ?? 0, requests: plan?.requests ?? [], groups, sent: 0, queue,
      ...(followUpHint ? { followUpHint } : {}),
      ...(plan && !queue ? { next: 'Add --yes to write engine-queue.json.' } : {}) };
    if (!json) console.log(JSON.stringify(escalationPlan));
  }
  if (json) {
    console.log(JSON.stringify({ type: 'summary', ...totals, resumed, photos: receipt.rows.map(photoSummary),
      ...(proofSheet ? { proofSheet } : {}), ...(escalationPlan ? { escalationPlan } : {}), ...reviewed }));
  }
  for (const note of notes) console.error(note);
  if (secondLine) console.error(secondLine);
  process.exitCode = receipt.needsCheck ? 2 : 0;
}

export const ended: Promise<void> = review.run(main).catch(error => {
  exit.threw(error);
  console.error(error instanceof Error ? formatErrorMessage(error) : 'Method run failed.');
  process.exitCode = 1;
});
