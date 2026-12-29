import { QUALITY_CHOICE_ON } from '@/lib/run/quality/choice';
import { EXIT_CODES_HELP, exitCodes } from '../run/exitCodes';
import { batchWrite } from './batchJournal';
import { classCascadeSending, classCascadeSpendCap } from './classCascadePaid';
import { CatalogueUsageError } from './spec';
import { heroSpecWarnings, mergeHeroSpec, readHeroSpec } from './heroSpec';
import {
  dryRunFixCatalogue,
  dryRunReportCatalogue,
  fixCatalogue,
  reportCatalogue,
  worker,
  type ConsistencyInputFormats,
} from './consistencyIO';

export const CONSISTENCY_USAGE = `npm run catalogue:consistency -- --input DIR --out NEW_DIR [--hero FILE] [--width 1200 --height 1200 --margin 0.075] [--tone-scope=whole-set | --tone-anchors=hardware] [--keep-tone] [--comparable-views FILE] [--include-webp | --formats png-jpeg|webp|all] [--concurrency N] [--dry-run]
npm run catalogue:fix -- --report REPORT_DIR/report.json --out NEW_DIR [--keep-tone] [--concurrency N] [--dry-run]
npm run catalogue:fix -- --input DIR --out NEW_DIR --remove-shared-overlay
npm run catalogue:fix -- --input DIR --out NEW_DIR --remove-shared-overlay --text-census FILE --text-artwork LABELS --cohort-mask-engine IMAGE --class-cascade [--spend-cap USD | --no-paid] [--paid-batch [--batch-wait-minutes N]] [--clean-plate-envelope]
npm run catalogue:fix -- --input DIR --out EXISTING_CASCADE_DIR --collect-batch JOB_NAME|all-pending
npm run catalogue:fix -- --generated-clean-plate=preflight|pilot|continue --input MAILBOXES --batch MASK_BANK --local-replay LOCAL_PAIRS --out REVIEW_DIR
npm run catalogue:fix -- --generated-clean-plate=keep --out REVIEW_DIR --case CASE_ID
With --hero, explicit width, height and margin win. The report includes a reusable PresentationSpec.
Groups use product subfolders or filenames such as SKU_1.jpg and SKU_2.jpg; PNG/JPEG by default, no symlinks.
Files with such related names are matched in brightness. --keep-tone never changes light or color, whatever the names:
no exposure, white balance or contrast change to the product. Give it to the report or to --report fix.
Pass --include-webp to include WebP originals, or --formats all for PNG, JPEG, WebP, HEIC/HEIF, and DNG.
Pass --dry-run on report or --report fix to list matched and skipped files without decoding or creating output.
Comparable views use a JSON array of { "path": "SKU_1.jpg", "view": "front", "finish": "matte" } rows with paths relative to DIR.
Report: measured JSON, HTML contact sheet, per-image time and peak RSS.
Fix: bounded local corrections, new PNG files, exact manifest, before/after sheet.
Fix compares every corrected photo with its source and ends each as pass, look or held with a reason (verdict, reason and
damage in manifest.json). Held: a part is gone, old backdrop is left, a pale part turned white, or lettering got ragged; its
file is kept for inspection only. Held counts as review for the exit code.
--concurrency N uses 1–16 local workers for report and fix (default: sized from the idle cores and free memory).
Shared overlay removal takes PNG/JPEG files directly in DIR. It uses repeated bottom-right artwork,
writes native-size PNGs for removals and copies abstentions byte-for-byte into images/.
For cohort-mask removal, --ghost-suppression requires --rail-extrusion and six distinct aligned scenes.
It removes residual registered ink, blends seams, and checks the hardware before writing a result.
Registered cohort removal supports --tone-harmonisation with --cohort-mask-engine IMAGE.
Hardware mode corrects tone on the source grid and preserves source framing and dimensions.
Destinations must be separate from originals. Running the same command again continues the run in --out:
finished photos are kept, the others are made. --resume also continues with changed settings; --fresh makes every photo
again. A picture that another one takes the place of, or whose photo is no longer in the folder, is moved to
.replaced-outputs/ in --out, never deleted (report and
--report fix).
Use --on-error report-and-continue to treat review, skipped and clean-source rows as success for report and fix.
Class cascade processes exactly the census files and tries registered siblings before local removal.
${QUALITY_CHOICE_ON ? `--class-cascade sends clean plates to Gemini only from a folder a person chose Best quality for, within that limit and at most $3.
--paid or --spend-cap USD (default and maximum $3) counts for one run where nobody has chosen, and can lower a saved limit. --no-paid keeps
it local. --quality ask|mac: choose again, or send nothing in this run. --paid-batch is not available with the choice.`
  : '--class-cascade contacts Gemini for clean plates by default within --spend-cap USD (default and maximum $3); --no-paid keeps it local.'}
Each clean plate sends Google (gemini-nano-banana-3) one crop of the photo around the artwork at the photo's own resolution,
at least 512 px a side and at most one megapixel, with a black and white mask of the same size and a fixed instruction.
A photo that cannot take that crop is sent the earlier way (gemini-nano-banana-2.1): the artwork's box with its margin,
resampled to at most 1024 px, a mask, and for repeating hardware one clean crop of at most 256 px from the same photo.
The crop is never more than half of the photo. --clean-plate-envelope sends every clean plate the earlier way. One clean
plate holds its quote of the cap while it runs (about $0.12 for the crop, up to $0.14 the earlier way) and settles at the
cost of the usage Google reports (about $0.04 to $0.05). The crop's quote is not a ceiling: Nano Banana 3 takes no output
limit, so a reply that costs more is charged at its real cost and stops further paid work. --paid-batch holds and settles
the same amounts with no batch discount assumed; a batch job is sent whole, so replies that cost more than their quotes
can end the run above the cap by that excess.
Generated clean-plate pilot and continuation also contact Gemini and require --spend-cap USD (maximum $3).
The default review set is the fixed 48. --review-set FILE may select other registered photos graded shopReady: false.
Continuation requires --review FILE with eight { id, sha256, shopReady, note } verdicts. Keep writes a separate native PNG.
Report and fix exit 0 when no rows need attention, 2 for skipped, review or clean-source rows, and 1 for usage or fatal errors.
${EXIT_CODES_HELP}
Only report and --report fix write that folder; the other modes keep their own reports.`;
const exit = exitCodes(process.argv.slice(2));
async function main() {
  const { argv } = exit;
  if (argv.includes('--help')) { process.stdout.write(CONSISTENCY_USAGE + '\n'); return; }
  if (argv.some(arg => arg === '--generated-clean-plate' || arg.startsWith('--generated-clean-plate='))) {
    exit.accepted();
    const { runGeneratedCleanPlate } = await import('./generatedCleanPlateCli');
    process.stdout.write(JSON.stringify(await runGeneratedCleanPlate(argv)) + '\n');
    return;
  }
  if (argv[0] === '--worker') {
    let input = ''; for await (const chunk of process.stdin) input += String(chunk);
    const work = JSON.parse(input) as Parameters<typeof worker>[0];
    const { result, files } = await worker(work);
    for (const { path, bytes } of files) await batchWrite(work.out, path, bytes);
    process.stdout.write(JSON.stringify(result)); return;
  }
  const options = new Map<string, string>();
  let resume = false;
  let fresh = false;
  let dryRun = false;
  let includeWebp = false;
  let keepTone = false;
  let formats: ConsistencyInputFormats | undefined;
  let onError: 'report-and-continue' | 'fail' | undefined;
  let wholeSet = false;
  let removeSharedOverlay = false;
  let railExtrusion = false;
  let ghostSuppression = false;
  let toneHarmonisation = false;
  let classCascade = false;
  let paid = false;
  let noPaid = false;
  let paidBatch = false;
  let quality: 'ask' | 'mac' | undefined;
  let cleanPlateEnvelope = false;
  let toneAnchors: 'off' | 'hardware' | undefined;
  const setFormats = (raw: string | undefined) => {
    if (formats !== undefined) throw new Error('Repeated --formats');
    if (raw !== 'png-jpeg' && raw !== 'webp' && raw !== 'all') throw new Error('--formats must be png-jpeg, webp, or all');
    formats = raw;
  };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]!;
    if (key === '--on-error') {
      const policy = argv[++i];
      if (onError || (policy !== 'report-and-continue' && policy !== 'fail')) throw new Error('Unknown or repeated --on-error policy');
      onError = policy;
      continue;
    }
    if (key === '--resume' && !resume) { resume = true; continue; }
    if (key === '--fresh' && !fresh) { fresh = true; continue; }
    if (key === '--dry-run' && !dryRun) { dryRun = true; continue; }
    if (key === '--keep-tone' && !keepTone) { keepTone = true; continue; }
    if (key === '--include-webp' && !includeWebp) { includeWebp = true; continue; }
    if (key === '--formats') { setFormats(argv[++i]); continue; }
    if (key.startsWith('--formats=')) { setFormats(key.slice('--formats='.length)); continue; }
    if (key === '--remove-shared-overlay' && !removeSharedOverlay) { removeSharedOverlay = true; continue; }
    if (key === '--rail-extrusion' && !railExtrusion) { railExtrusion = true; continue; }
    if (key === '--ghost-suppression' && !ghostSuppression) { ghostSuppression = true; continue; }
    if (key === '--tone-harmonisation' && !toneHarmonisation) { toneHarmonisation = true; continue; }
    if (key === '--class-cascade' && !classCascade) { classCascade = true; continue; }
    if (key === '--paid' && !paid) { paid = true; continue; }
    if (key === '--no-paid' && !noPaid) { noPaid = true; continue; }
    if (QUALITY_CHOICE_ON && key === '--quality' && !quality && (argv[i + 1] === 'ask' || argv[i + 1] === 'mac')) { quality = argv[++i] as 'ask' | 'mac'; continue; }
    if (key === '--paid-batch' && !paidBatch) { paidBatch = true; continue; }
    if (key === '--clean-plate-envelope' && !cleanPlateEnvelope) { cleanPlateEnvelope = true; continue; }
    if (key === '--tone-scope=whole-set' && !wholeSet) { wholeSet = true; continue; }
    if (key.startsWith('--tone-anchors=')) {
      const mode = key.slice('--tone-anchors='.length);
      if (toneAnchors || (mode !== 'off' && mode !== 'hardware')) throw new Error('Invalid or repeated --tone-anchors');
      toneAnchors = mode;
      continue;
    }
    const value = argv[++i];
    if (!['--input', '--report', '--out', '--width', '--height', '--margin', '--hero', '--comparable-views', '--text-census', '--text-artwork', '--cohort-mask-engine', '--spend-cap', '--concurrency', '--collect-batch', '--batch-wait-minutes'].includes(key) || options.has(key) || !value || value.startsWith('--')) throw new Error('Unknown, repeated or missing argument: ' + key);
    options.set(key, value);
  }
  if (resume && fresh) throw new Error('--resume keeps finished photos and --fresh makes them again; choose one');
  if (fresh && (options.has('--collect-batch') || removeSharedOverlay || options.has('--text-census') || options.has('--cohort-mask-engine'))) {
    throw new Error('--fresh is supported only for consistency report and --report fix');
  }
  if (includeWebp && formats !== undefined) throw new Error('Cannot combine --include-webp with --formats');
  const inputFormats: ConsistencyInputFormats = formats ?? (includeWebp ? 'webp' : 'png-jpeg');
  if (wholeSet && toneAnchors === 'hardware') throw new Error('Hardware anchors cannot be combined with whole-set tone');
  if (wholeSet && options.has('--comparable-views')) throw new Error('Comparable views cannot be combined with whole-set tone');
  const out = options.get('--out');
  if (!out) throw new Error('--out required');
  const collectBatch = options.get('--collect-batch');
  if (keepTone && (collectBatch !== undefined || removeSharedOverlay)) throw new Error('--keep-tone applies only to the consistency report and --report fix');
  if (dryRun && (collectBatch !== undefined || options.has('--cohort-mask-engine') || options.has('--text-census') || options.has('--text-artwork') || removeSharedOverlay)) {
    throw new Error('--dry-run is supported only for consistency report and --report fix');
  }
  if ((includeWebp || formats !== undefined) && (options.has('--report') || collectBatch !== undefined || options.has('--cohort-mask-engine') || options.has('--text-census') || options.has('--text-artwork') || removeSharedOverlay)) {
    throw new Error('--include-webp and --formats apply only to consistency report');
  }
  if (collectBatch !== undefined) {
    const input = options.get('--input');
    if (!input || options.size !== 3 || classCascade || paid || noPaid || paidBatch) throw new Error('--collect-batch takes only --input, --out and its value');
    exit.accepted();
    const { collectCatalogueBatch } = await import('./catalogueRemovalCascade');
    process.stdout.write(JSON.stringify(await collectCatalogueBatch(input, out, collectBatch)) + '\n');
    return;
  }
  const waitMinutes = options.get('--batch-wait-minutes');
  options.delete('--batch-wait-minutes');
  if (waitMinutes !== undefined && (!paidBatch || !/^\d+(\.\d+)?$/u.test(waitMinutes) || Number(waitMinutes) <= 0)) {
    throw new Error('--batch-wait-minutes needs --paid-batch and a positive number');
  }
  const textCensus = options.get('--text-census'), textArtwork = options.get('--text-artwork');
  const cohortMaskEngine = options.get('--cohort-mask-engine');
  const explicitSpendCap = options.get('--spend-cap');
  if (classCascade && !cohortMaskEngine) throw new Error('--class-cascade requires --cohort-mask-engine');
  if (paidBatch && !classCascade) throw new Error('--paid-batch requires --class-cascade');
  if (paidBatch && noPaid) throw new Error('--paid-batch cannot be combined with --no-paid');
  if (cleanPlateEnvelope && (!classCascade || noPaid)) throw new Error('--clean-plate-envelope requires --class-cascade with paid clean plates');
  const paidFlags = { classCascade, paid: paid || paidBatch, noPaid, spendCap: explicitSpendCap };
  classCascadeSpendCap(paidFlags);
  if (quality && (!classCascade || paid || noPaid || explicitSpendCap !== undefined)) throw new Error('--quality requires --class-cascade and cannot be combined with --paid, --no-paid or --spend-cap');
  if (classCascade && (resume || railExtrusion || ghostSuppression || toneHarmonisation)) {
    throw new Error('--class-cascade runs all local refinements and requires a fresh output');
  }
  if (ghostSuppression && !railExtrusion) throw new Error('--ghost-suppression requires --rail-extrusion');
  if (railExtrusion && !cohortMaskEngine) throw new Error('--rail-extrusion requires --cohort-mask-engine');
  if (toneHarmonisation && !cohortMaskEngine) throw new Error('--tone-harmonisation requires --cohort-mask-engine');
  if (cohortMaskEngine) {
    const input = options.get('--input');
    if (!removeSharedOverlay || !input || !textCensus || !textArtwork || options.size !== (explicitSpendCap !== undefined ? 6 : 5) || wholeSet || toneAnchors) {
      throw new Error('Cohort mask removal requires --remove-shared-overlay, --input, --out, --text-census, --text-artwork and a local worker image.');
    }
    if (classCascade) {
      const { spendCap, ...sending } = await classCascadeSending(input, { ...paidFlags, paidBatch, ...(quality ? { quality } : {}) });
      exit.accepted();
      const { removeCatalogueClassCascade } = await import('./catalogueRemovalCascade');
      const summary = await removeCatalogueClassCascade(input, out, textCensus, textArtwork, cohortMaskEngine, spendCap, { paidBatch, ...sending,
        ...(cleanPlateEnvelope ? { cleanPlateRoute: 'envelope' as const } : {}),
        ...(waitMinutes === undefined ? {} : { batchWaitMs: Math.round(Number(waitMinutes) * 60_000) }) });
      process.stdout.write(JSON.stringify(summary) + '\n');
      if (sending.door && 'quality' in summary && summary.quality) process.stderr.write((await import('../quality/cropDoor')).cropLines(summary.quality).join('\n') + '\n');
      if ('pendingBatchJob' in summary) {
        process.stderr.write(`Batch job ${summary.pendingBatchJob} is still pending (reservation held). On-device results were written. `
          + `Collect with: npm run catalogue:fix -- --input ${input} --out ${out} --collect-batch ${summary.pendingBatchJob}\n`);
      }
      if (onError !== 'report-and-continue' && (summary.held || summary.needsCleanSource)) process.exitCode = 2;
      return;
    }
    exit.accepted();
    const { runCatalogue } = await import('./run');
    process.stdout.write(await runCatalogue({ cohort: { input, out, census: textCensus, artwork: textArtwork,
      workerImage: cohortMaskEngine, railExtrusion, ghostSuppression, toneHarmonisation } }));
    return;
  }
  if (textCensus || textArtwork) {
    const input = options.get('--input');
    if (!removeSharedOverlay || !input || !textCensus || !textArtwork || options.size !== 4 || wholeSet || toneAnchors) {
      throw new Error('Shared text removal requires --remove-shared-overlay, --input, --out, --text-census and --text-artwork');
    }
    exit.accepted();
    const { removeSharedCatalogueText } = await import('./cohortTextIO');
    process.stdout.write(await removeSharedCatalogueText(input, out, textCensus, textArtwork));
    return;
  }
  if (removeSharedOverlay) {
    const input = options.get('--input');
    if (!input || options.size !== 2 || wholeSet || toneAnchors) throw new Error('Shared overlay removal accepts only --input and --out');
    exit.accepted();
    const { removeSharedCatalogueOverlays } = await import('./sharedOverlayIO');
    const result = await removeSharedCatalogueOverlays(input, out, true);
    process.stdout.write(JSON.stringify(result) + '\n');
    if (onError === 'fail' && (result.failed || result.abstained)) process.exitCode = 2;
    return;
  }
  if (options.has('--report')) {
    if (options.size !== (options.has('--concurrency') ? 3 : 2) || wholeSet || toneAnchors) throw new Error('Fix accepts --report, --out and optional --concurrency; target policy comes from report');
    if (dryRun) {
      concurrencyFrom(options);
      const plan = await dryRunFixCatalogue(options.get('--report')!, out);
      process.stdout.write(JSON.stringify(plan) + '\n');
      return;
    }
    const concurrency = concurrencyFrom(options);
    exit.accepted();
    const result = await fixCatalogue(options.get('--report')!, out, resume, concurrency, { fresh }, keepTone);
    process.stdout.write(JSON.stringify(result) + '\n');
    if (onError !== 'report-and-continue' && (result.skipped || result.needsReview || result.needsCleanSource)) process.exitCode = 2;
  } else {
    if (!options.has('--input')) throw new Error('--input required');
    const heroPath = options.get('--hero');
    const hero = heroPath ? await readHeroSpec(heroPath) : null;
    const size = hero?.spec.sizes[0];
    const policy = {
      width: Number(options.get('--width') ?? size?.width ?? 1200),
      height: Number(options.get('--height') ?? size?.height ?? 1200),
      margin: Number(options.get('--margin') ?? hero?.spec.framing.margin ?? 0.075),
    };
    const spec = hero ? mergeHeroSpec(hero.spec, {
      sizes: [{ ...size, width: policy.width, height: policy.height }],
      framing: { margin: policy.margin },
    }) : null;
    const presentation = hero && spec ? {
      source: hero.source, spec,
      evidence: { sourceSha256: hero.sourceSha256, facts: hero.facts, derivedSpec: hero.spec, warnings: heroSpecWarnings(spec, hero.facts) },
    } : undefined;
    if (dryRun) {
      concurrencyFrom(options);
      const plan = await dryRunReportCatalogue(
        options.get('--input')!, out, policy, wholeSet ? 'whole-set' : 'product-groups',
        toneAnchors === 'hardware', options.get('--comparable-views'), presentation, inputFormats,
      );
      process.stdout.write(JSON.stringify(plan) + '\n');
      return;
    }
    const concurrency = concurrencyFrom(options);
    exit.accepted();
    const result = await reportCatalogue(options.get('--input')!, out, policy, wholeSet ? 'whole-set' : 'product-groups',
      toneAnchors === 'hardware', resume, options.get('--comparable-views'), presentation, concurrency, inputFormats, { fresh }, keepTone);
    process.stdout.write(JSON.stringify(result) + '\n');
    if (onError !== 'report-and-continue' && (result.errors || result.unverifiedViews)) process.exitCode = 2;
  }
}
function concurrencyFrom(options: ReadonlyMap<string, string>): number | undefined {
  const value = options.get('--concurrency');
  if (value === undefined) return undefined;
  const count = Number(value);
  if (!/^\d+$/u.test(value) || count < 1 || count > 16) throw new Error('--concurrency must be an integer from 1 to 16');
  return count;
}
main().catch(error => { exit.threw(error); process.stderr.write((error instanceof CatalogueUsageError ? error.message : String(error)) + '\n'); process.exitCode = 1; });
