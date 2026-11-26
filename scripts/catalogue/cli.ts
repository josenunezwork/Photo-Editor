import { parseArgs, parseRoleCatalogueArgs, USAGE } from './args';
import { runCatalogue } from './run';
import { message } from './storage';

if (process.argv.slice(2).length === 1 && process.argv[2] === '--help') console.log(USAGE);
else {
  try {
    const args = process.argv.slice(2);
    if (args.includes('--program')) {
      const result = await runCatalogue(parseRoleCatalogueArgs(args));
      if (result && (result.failedInputs.length || result.outliers.length || result.photos.some(photo => photo.verdict.state !== 'clean'))) process.exitCode = 2;
    } else {
      await runCatalogue(parseArgs(args));
    }
  }
  catch (error) { console.error('Catalogue preparation refused: ' + message(error)); process.exitCode = 2; }
}
