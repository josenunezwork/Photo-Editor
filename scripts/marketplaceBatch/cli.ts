// Entry logic for scripts/marketplace-batch.ts, importable by tests (exit codes 0 / 2).
import { isHelpRequest, parseBatchArgs, USAGE, UsageError } from './args';
import { runMarketplaceBatch } from './pipeline';
import { exitCodes } from '../run/exitCodes';
import { CatalogueUsageError } from '../catalogue/spec';

export async function main(given: readonly string[]): Promise<number> {
  const exit = exitCodes(given), { argv } = exit;
  if (isHelpRequest(argv)) {
    process.stdout.write(USAGE + '\n');
    return 0;
  }
  let args;
  try {
    args = parseBatchArgs(argv);
  } catch (error) {
    exit.threw(error);
    if (error instanceof UsageError) { process.stderr.write(error.message + '\n' + USAGE + '\n'); return 2; }
    throw error;
  }
  exit.accepted();
  try {
    const log = args.json
      ? (line: string) => { process.stderr.write(line + '\n'); }
      : (line: string) => { process.stdout.write(line + '\n'); };
    const result = await runMarketplaceBatch(args, { log });
    const exitCode = args.onError === 'fail' && (result.report.summary.errors || result.report.summary.failed || result.verdicts?.held) ? 2 : 0;
    if (args.json) {
      process.stdout.write(JSON.stringify({
        schema: result.report.schema,
        reportPath: result.reportPath,
        summary: result.report.summary,
        verdicts: result.verdicts,
        summaryLine: result.summaryLine,
        contactSheets: result.contactSheets,
        ...(result.verdicts ? { verdicts: result.verdicts } : {}),
        exitCode,
      }) + '\n');
    } else {
      process.stdout.write('marketplace:batch wrote ' + result.reportPath + ' (' + result.summaryLine + ')\n'
        + (result.verdicts ? 'photos: ' + result.verdicts.pass + ' pass, ' + result.verdicts.look + ' look, ' + result.verdicts.held + ' held\n' : ''));
    }
    return exitCode;
  } catch (error) {
    exit.threw(error);
    process.stderr.write('marketplace:batch ' + (error instanceof CatalogueUsageError ? 'refused: ' : 'failed: ') + (error instanceof Error ? error.message : String(error)) + '\n');
    return 2;
  }
}
