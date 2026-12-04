import { parseReleaseArgs, RELEASE_USAGE, runCatalogueRelease } from './release';
import { message } from './storage';

try {
  const args = process.argv.slice(2).filter(arg => arg !== '--');
  if (args.length === 1 && args[0] === '--help') console.log(RELEASE_USAGE);
  else {
    const result = await runCatalogueRelease(parseReleaseArgs(args));
    console.log(JSON.stringify(result));
    process.exitCode = result.exitCode;
  }
} catch (error) {
  console.error('Catalogue release refused: ' + message(error));
  process.exitCode = 1;
}
