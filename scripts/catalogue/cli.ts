import { parseArgs, USAGE } from './args';
import { runCatalogue } from './run';
import { message } from './storage';

if (process.argv.slice(2).length === 1 && process.argv[2] === '--help') console.log(USAGE);
else {
  try { await runCatalogue(parseArgs(process.argv.slice(2))); }
  catch (error) { console.error('Catalogue preparation refused: ' + message(error)); process.exitCode = 2; }
}
