import { QUALITY_CHOICE_ON } from '@/lib/run/quality/choice';
import { exitIfStillHeld, exitLoudlyIfUnsettled, trackStderrStage } from './cliExit';
import { RELEASE_USAGE } from './releaseUsage';
import { REVIEW_PACK_USAGE, reviewStep } from './reviewPack/command';

const review = reviewStep(process.argv.slice(2).filter(arg => arg !== '--')), args = review.rest;
if (args.includes('--help') || args.includes('-h')) console.log(RELEASE_USAGE + '\n' + REVIEW_PACK_USAGE);
else {
  // The release's own progress lines name its stage; anything printed before the first named stage is Prepare's.
  const lastStage = trackStderrStage(line => /^Method\b/u.test(line) ? 'Method'
    : /^Person check\b/u.test(line) ? 'Person check'
      : /^(?:Paid outline|Google:)/u.test(line) ? 'Paid outline'
        : /^Second outline\b/u.test(line) ? 'Second outline'
          : undefined, 'Prepare');
  const main = async () => {
    const { parseReleaseArgs, planCatalogueRelease, RELEASE_TREE_REPORT, releaseSummaryText, releaseTreeSummaryText, runCatalogueRelease } = await import('./release');
    const { join } = await import('node:path');
    const { message } = await import('./storage');
    try {
      const options = parseReleaseArgs(args);
      const quality = QUALITY_CHOICE_ON ? await import('./releaseQuality') : null;
      if (quality && options.dryRun) options.plannedQuality = await quality.plannedReleaseQuality(options);
      else if (quality) options.quality = await quality.chooseReleaseQuality(options);
      if (options.dryRun) {
        const plan = await planCatalogueRelease(options);
        console.log(JSON.stringify(plan));
        const folders = 'folders' in plan ? ` in ${plan.folders.length} folder(s)` : '';
        const skipped = plan.skippedPhotos ? `, ${plan.skippedPhotos} not read (the real run exits 2 for these)` : '';
        const baseline = plan.look.baseline !== undefined ? `, baseline ${plan.look.baseline}` : '';
        console.error(`Dry run: ${plan.count} photos${folders}, frame ${plan.frame.width}x${plan.frame.height}, background ${plan.look.background}, margin ${plan.look.margin}, shadow ${plan.look.shadow}${baseline}${plan.look.allowSmaller ? '' : ', smaller frames off'}${skipped}.`);
      } else {
        if (options.recursive) {
          const result = await review.release(options.out, await runCatalogueRelease({ ...options, recursive: true }), RELEASE_TREE_REPORT);
          console.log(JSON.stringify(result));
          console.error(releaseTreeSummaryText(result, join(options.out, RELEASE_TREE_REPORT)));
          process.exitCode = result.exitCode;
        } else {
          const result = await review.release(options.out, await runCatalogueRelease({ ...options, recursive: false }), 'report.json');
          console.log(JSON.stringify(result));
          console.error(releaseSummaryText(result, join(options.out, 'report.json')));
          if (result.held) console.error((await import('./heldWords')).heldPhotosText(result.rows));
          if (options.quality?.sending && result.paidOutline) for (const line of quality!.releaseQualityLines(result.paidOutline, result.rows, result.quality)) console.error(line);
          process.exitCode = result.exitCode;
        }
      }
    } catch (error) {
      console.error('Catalogue release refused: ' + message(error));
      process.exitCode = 1;
    }
  };
  // A promise inside the run that never settles lets the loop drain and Node exit 0 with no report; say so, exit 1.
  await exitLoudlyIfUnsettled('Catalogue release', review.run(main).catch((error: Error) => { console.error('Catalogue release refused: ' + error.message); process.exitCode = 1; }), lastStage);
  // On Linux CI a resumed release wrote its report and then never exited; end it there and say what held it.
  exitIfStillHeld('Catalogue release');
}
