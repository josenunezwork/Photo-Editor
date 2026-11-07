import { HELP, parseArgs } from './options';
import { execute } from './run';
import { demand } from '../../productFeatures/contract';

async function main() {
  demand(process.connected && process.env.FEATURE_WORKING_SET_WORKER === '1' && process.env.FEATURE_WORKING_SET_ENTRY, 'use npm run studio:working-files -- or node scripts/featureProjects/workingSet/cli.mjs for owned cancellation');
  if (!process.argv[2] || process.argv[2] === '--help') { console.log(HELP); return; }
  const options = parseArgs(process.argv.slice(2));
  let stopped = false;
  const stop = () => { stopped = true; }, checkStop = () => demand(!stopped, 'interrupted; no completion or resume');
  const cancel = (message: unknown) => { if (message === 'feature-working-set-cancel') stop(); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  process.on('message', cancel); process.send?.('feature-working-set-ready');
  try { console.log(JSON.stringify(await execute(options, checkStop), null, 2)); }
  finally {
    process.off('SIGINT', stop); process.off('SIGTERM', stop); process.off('message', cancel);
    if (process.connected) process.disconnect?.();
  }
}
main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
