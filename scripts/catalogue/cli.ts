import { parseArgs, parseRoleCatalogueArgs, USAGE } from './args';
import { runCatalogue } from './run';
import { message } from './storage';

if (process.argv.slice(2).length === 1 && process.argv[2] === '--help') console.log(USAGE);
else {
  try {
    const args = process.argv.slice(2);
    if (args[0] === 'audit-set') {
      const { auditCatalogueSet, formatAuditTable, parseAuditSetArgs } = await import('./auditSet');
      const audit = await auditCatalogueSet(parseAuditSetArgs(args.slice(1)));
      console.error(formatAuditTable(audit));
      console.log(JSON.stringify(audit, null, 2));
    } else if (args.includes('--program')) {
      const options = parseRoleCatalogueArgs(args);
      const result = await runCatalogue(options);
      if (options.onError !== 'report-and-continue' && result && (result.failedInputs.length || result.outliers.length || result.photos.some(photo => photo.verdict.state !== 'clean'))) process.exitCode = 2;
    } else {
      const options = parseArgs(args);
      const result = await runCatalogue(options);
      if (options.onError === 'fail' && result?.rows.some(row => row.status !== 'prepared')) process.exitCode = 2;
    }
  }
  catch (error) { console.error('Catalogue preparation refused: ' + message(error)); process.exitCode = 2; }
}
