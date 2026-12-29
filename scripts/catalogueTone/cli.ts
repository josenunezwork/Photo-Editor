import { parseTonePolicy } from '@/lib/automation/agent/creativePartner/tonePolicy';
import { batchInput, batchRead } from '../catalogue/batchJournal';
import { message as formatErrorMessage } from '../catalogue/storage';
import { refuseComparableViewPath } from '../catalogue/comparableViews';
import { startRenderer } from './browser';
import { dryRunCatalogueTone, preflightCatalogueTone, runCatalogueTone } from './run';

const USAGE = `Usage: catalogue:tone --input DIR --out NEW_DIR --assume-srgb --cohere [--policy FILE] [--dry-run]
         evens out the light of a folder: a photo that is off is brought to the others, one that is right is copied as it is
       catalogue:tone --input DIR --policy FILE --out NEW_DIR --assume-srgb [--cohere --comparable-views FILE] [--dry-run]
         corrects each photo by the rules of the file`;

async function main() {
  const args = process.argv.slice(2).filter(arg => arg !== '--');
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write(USAGE + '\n');
    return;
  }
  const values = new Map<string, string>(); const flags = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--cohere' || arg === '--assume-srgb' || arg === '--dry-run') { if (flags.has(arg)) throw new Error(`Duplicate ${arg}`); flags.add(arg); }
    else if (['--input', '--out', '--policy', '--comparable-views'].includes(arg) && args[i + 1] && !args[i + 1]!.startsWith('--') && !values.has(arg)) values.set(arg, args[++i]!);
    else throw new Error(`Invalid argument ${arg}`);
  }
  const input = values.get('--input'), out = values.get('--out'), policyPath = values.get('--policy');
  const comparableViewsPath = values.get('--comparable-views');
  if (!input || !out || !policyPath && (!flags.has('--cohere') || comparableViewsPath) || comparableViewsPath && !flags.has('--cohere')) throw new Error(USAGE);
  if (policyPath) refuseComparableViewPath(await batchInput(refuseComparableViewPath(policyPath)));
  const policy = policyPath ? parseTonePolicy(JSON.parse((await batchRead(policyPath)).toString('utf8'))) : undefined; if (policy === null) throw new Error('Invalid explicit tone policy');
  const runOptions = { input, out, policy, cohere: flags.has('--cohere'), assumeSrgb: flags.has('--assume-srgb'), comparableViewsPath };
  if (flags.has('--dry-run')) {
    const plan = await dryRunCatalogueTone(runOptions);
    process.stdout.write(JSON.stringify(plan) + '\n');
    if (plan.unsupportedCount > 0) {
      const extensions = [...new Set(plan.unsupported.map(item => item.extension))].join(', ');
      process.stderr.write(`Note: ${plan.unsupportedCount} unsupported image file(s) (${extensions}) will fail; catalogue:tone supports PNG and JPEG only.\n`);
    }
    return;
  }
  const checked = await preflightCatalogueTone(runOptions);
  if (checked.unsupported.length > 0) {
    const extensions = [...new Set(checked.unsupported.map(item => item.extension))].join(', ');
    process.stderr.write(`Warning: ${checked.unsupported.length} unsupported image file(s) (${extensions}) will fail; catalogue:tone supports PNG and JPEG only.\n`);
  }
  const renderer = await startRenderer();
  try { const summary = await runCatalogueTone(runOptions, renderer); process.stdout.write(JSON.stringify({ count: summary.count, succeeded: summary.succeeded, ...('look' in summary ? { look: summary.look } : {}), held: summary.held, failed: summary.failed, ...(summary.photos ? { photos: summary.photos } : {}), ...(summary.comparableViews ? { comparableViews: summary.comparableViews } : {}), checked: summary.checked }) + '\n'); if (summary.failed) process.exitCode = 1; else if (summary.held || ('look' in summary && summary.look)) process.exitCode = 2; }
  finally { await renderer.close(); }
}
main().catch(error => { process.stderr.write(`${formatErrorMessage(error)}\n`); process.exitCode = 1; });
