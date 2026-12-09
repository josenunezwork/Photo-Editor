import { exitIfStillHeld } from './cliExit';
import { RELEASE_USAGE } from './releaseUsage';

const args = process.argv.slice(2).filter(arg => arg !== '--');
if (args.includes('--help')) console.log(RELEASE_USAGE);
else {
  const { parseReleaseArgs, planCatalogueRelease, RELEASE_TREE_REPORT, releaseSummaryText, releaseTreeSummaryText, runCatalogueRelease } = await import('./release');
  const { join } = await import('node:path');
  const { message } = await import('./storage');
  try {
    const options = parseReleaseArgs(args);
    if (options.dryRun) console.log(JSON.stringify(await planCatalogueRelease(options)));
    else {
      if (options.recursive) {
        const result = await runCatalogueRelease({ ...options, recursive: true });
        console.log(JSON.stringify(result));
        console.error(releaseTreeSummaryText(result, join(options.out, RELEASE_TREE_REPORT)));
        process.exitCode = result.exitCode;
      } else {
        const result = await runCatalogueRelease({ ...options, recursive: false });
        console.log(JSON.stringify(result));
        console.error(releaseSummaryText(result, join(options.out, 'report.json')));
        process.exitCode = result.exitCode;
      }
    }
  } catch (error) {
    console.error('Catalogue release refused: ' + message(error));
    process.exitCode = 1;
  }
  // On Linux CI a resumed release wrote its report and then never exited; end it there and say what held it.
  exitIfStillHeld('Catalogue release');
}
