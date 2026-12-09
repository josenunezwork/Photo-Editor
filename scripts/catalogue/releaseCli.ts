import { RELEASE_USAGE } from './releaseUsage';

const args = process.argv.slice(2).filter(arg => arg !== '--');
if (args.includes('--help')) console.log(RELEASE_USAGE);
else {
  const { parseReleaseArgs, planCatalogueRelease, releaseSummaryText, runCatalogueRelease } = await import('./release');
  const { join } = await import('node:path');
  const { message } = await import('./storage');
  try {
    const options = parseReleaseArgs(args);
    if (options.dryRun) console.log(JSON.stringify(await planCatalogueRelease(options)));
    else {
      const result = await runCatalogueRelease(options);
      console.log(JSON.stringify(result));
      console.error(releaseSummaryText(result, join(options.out, 'report.json')));
      process.exitCode = result.exitCode;
    }
  } catch (error) {
    console.error('Catalogue release refused: ' + message(error));
    process.exitCode = 1;
  }
}
