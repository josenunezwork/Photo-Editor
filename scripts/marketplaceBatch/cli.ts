// Entry logic for scripts/marketplace-batch.ts, importable by tests (exit codes 0 / 2).
import { parseBatchArgs, USAGE, UsageError } from './args';
import { runMarketplaceBatch } from './pipeline';

export async function main(argv: readonly string[]): Promise<number> {
  let args;
  try {
    args = parseBatchArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) { process.stderr.write(error.message + '\n' + USAGE + '\n'); return 2; }
    throw error;
  }
  try {
    const result = await runMarketplaceBatch(args, { log: line => process.stdout.write(line + '\n') });
    process.stdout.write('marketplace:batch wrote ' + result.reportPath + ' (' + result.summaryLine + ')\n');
    return args.onError === 'fail' && (result.report.summary.errors || result.report.summary.failed) ? 2 : 0;
  } catch (error) {
    process.stderr.write('marketplace:batch failed: ' + (error instanceof Error ? error.message : String(error)) + '\n');
    return 2;
  }
}
