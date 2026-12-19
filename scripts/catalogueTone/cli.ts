import { parseTonePolicy } from '@/lib/automation/agent/creativePartner/tonePolicy';
import { batchInput, batchRead } from '../catalogue/batchJournal';
import { refuseComparableViewPath } from '../catalogue/comparableViews';
import { startRenderer } from './browser';
import { runCatalogueTone } from './run';

const USAGE = 'Usage: catalogue:tone --input DIR --policy FILE --out NEW_DIR --assume-srgb [--cohere [--comparable-views FILE]]';

async function main() {
  const args = process.argv.slice(2).filter(arg => arg !== '--');
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write(USAGE + '\n');
    return;
  }
  const values = new Map<string, string>(); const flags = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--cohere' || arg === '--assume-srgb') { if (flags.has(arg)) throw new Error(`Duplicate ${arg}`); flags.add(arg); }
    else if (['--input', '--out', '--policy', '--comparable-views'].includes(arg) && args[i + 1] && !args[i + 1]!.startsWith('--') && !values.has(arg)) values.set(arg, args[++i]!);
    else throw new Error(`Invalid argument ${arg}`);
  }
  const input = values.get('--input'), out = values.get('--out'), policyPath = values.get('--policy');
  const comparableViewsPath = values.get('--comparable-views');
  if (!input || !out || !policyPath || comparableViewsPath && !flags.has('--cohere')) throw new Error(USAGE);
  refuseComparableViewPath(await batchInput(refuseComparableViewPath(policyPath)));
  const policy = parseTonePolicy(JSON.parse((await batchRead(policyPath)).toString('utf8'))); if (!policy) throw new Error('Invalid explicit tone policy');
  const renderer = await startRenderer();
  try { const summary = await runCatalogueTone({ input, out, policy, cohere: flags.has('--cohere'), assumeSrgb: flags.has('--assume-srgb'), comparableViewsPath }, renderer); process.stdout.write(JSON.stringify({ count: summary.count, succeeded: summary.succeeded, held: summary.held, failed: summary.failed, ...(summary.comparableViews ? { comparableViews: summary.comparableViews } : {}) }) + '\n'); if (summary.failed) process.exitCode = 1; }
  finally { await renderer.close(); }
}
main().catch(error => { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exitCode = 1; });
