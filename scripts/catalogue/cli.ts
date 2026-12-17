import { parseArgs, parseRoleCatalogueArgs, USAGE } from './args';
import { message } from './storage';

if (process.argv.slice(2).length === 1 && process.argv[2] === '--help') console.log(USAGE);
else {
  try {
    const args = process.argv.slice(2);
    if (args[0] === 'audit-set') {
      const { runAuditSetCommand } = await import('./auditSet');
      await runAuditSetCommand(args.slice(1));
    } else if (args.includes('--program')) {
      const options = parseRoleCatalogueArgs(args);
      const { runCatalogue } = await import('./run');
      const result = await runCatalogue(options);
      if (options.onError !== 'report-and-continue' && result && (result.failedInputs.length || result.outliers.length || result.photos.some(photo => photo.verdict.state !== 'clean'))) process.exitCode = 2;
    } else {
      const options = parseArgs(args);
      const { runCatalogue } = await import('./run');
      const result = await runCatalogue(options);
      if (options.onError === 'fail' && result?.rows.some(row => row.status !== 'prepared')) process.exitCode = 2;
    }
  }
  catch (error) { console.error('Catalogue preparation refused: ' + message(error)); process.exitCode = 2; }
}
