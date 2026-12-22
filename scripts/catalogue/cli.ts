import { parseArgs, parseRoleCatalogueArgs, USAGE } from './args';
import { message } from './storage';

const args = process.argv.slice(2);
if (args[0] !== 'audit-set' && args.some(arg => arg === '--help' || arg === '-h')) console.log(USAGE);
else {
  try {
    if (args[0] === 'audit-set') {
      const { runAuditSetCommand } = await import('./auditSet');
      await runAuditSetCommand(args.slice(1));
    } else if (args.includes('--program')) {
      const options = parseRoleCatalogueArgs(args);
      const { runCatalogue } = await import('./run');
      const result = await runCatalogue(options);
      if (options.onError !== 'report-and-continue' && result && (result.failedInputs.length || result.outliers.length || result.photos.some(photo => photo.verdict.state !== 'clean'))) process.exitCode = 2;
      else if (result?.failedInputs.length) process.exitCode = 1;
    } else {
      const options = parseArgs(args);
      const { runCatalogue } = await import('./run');
      const result = await runCatalogue(options);
      if (options.onError === 'fail' && result?.rows.some(row => row.status !== 'prepared')) process.exitCode = 2;
      else if (result?.rows.some(row => row.status === 'error')) process.exitCode = 1;
    }
  }
  catch (error) { console.error('Catalogue preparation refused: ' + message(error)); process.exitCode = 2; }
}
