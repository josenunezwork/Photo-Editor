// Entry logic for scripts/marketplace-batch.ts, importable by tests (exit codes 0 / 2).
import { dirname, join } from 'node:path';

import { isHelpRequest, parseBatchArgs, USAGE, UsageError } from './args';
import { runMarketplaceBatch, type BatchResult, type LeftOutFile } from './pipeline';
import { exitCodes } from '../run/exitCodes';
import { CatalogueUsageError } from '../catalogue/spec';
import { message } from '../catalogue/storage';

const NAMES_SHOWN = 5;
const isDiskFull = (error: unknown): boolean => (error as NodeJS.ErrnoException | null)?.code === 'ENOSPC';

function leftOutText(leftOut: readonly LeftOutFile[]): string {
  const part = (why: LeftOutFile['why'], one: string, many: string) => {
    const names = leftOut.filter(item => item.why === why).map(item => item.path);
    if (!names.length) return [];
    const more = names.length - NAMES_SHOWN;
    return [`${names.length} ${names.length === 1 ? one : many} (${names.slice(0, NAMES_SHOWN).join(', ')}${more > 0 ? ` and ${more} more` : ''})`];
  };
  const parts = [...part('unsupported-format', 'photo in a format this command does not take', 'photos in formats this command does not take'),
    ...part('subfolder-not-read', 'subfolder', 'subfolders'), ...part('not-an-image', 'other file', 'other files')];
  return parts.length ? 'Left out: ' + parts.join('; ') + '\n' : '';
}

/** The last line is what a person reads the next morning: how many photos need them, where those are, and where the pictures are. */
function closingText({ reportPath, verdicts, leftOut }: Pick<BatchResult, 'reportPath' | 'verdicts' | 'leftOut'>): string {
  const out = dirname(reportPath), { pass, look, held } = verdicts ?? { pass: 0, look: 0, held: 0 };
  const open = look + held + leftOut.filter(item => item.why === 'unsupported-format').length;
  return 'marketplace:batch wrote ' + reportPath + '\n' + leftOutText(leftOut) + `photos: ${pass} pass, ${look} look, ${held} held.`
    + (open ? ` ${open} need${open === 1 ? 's' : ''} you: open ${join(out, 'triage.html')}.` : '')
    + (pass + look ? ` The pictures are in ${join(out, 'images')}${look ? `; look at those of ${look} photo${look === 1 ? '' : 's'} before you use them` : ''}.` : ' No picture is ready to use.') + '\n';
}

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
        ...(result.leftOut.length ? { leftOut: result.leftOut } : {}),
        exitCode,
      }) + '\n');
    } else {
      process.stdout.write(closingText(result));
    }
    return exitCode;
  } catch (error) {
    exit.threw(error);
    process.stderr.write('marketplace:batch ' + (error instanceof CatalogueUsageError ? 'refused: ' : 'failed: ') + (isDiskFull(error) && !args.fresh
      ? 'Not enough disk space. Finished photos are saved: free some space, then run the same command again to go on.' : message(error)) + '\n');
    return 2;
  }
}
