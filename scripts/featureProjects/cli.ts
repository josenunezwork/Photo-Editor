import { run, parseArgs, HELP } from './workflow';
import { demand } from '../productFeatures/contract';

async function main() {
  if (!process.argv[2] || process.argv[2] === '--help') { console.log(HELP); return; }
  const options = parseArgs(process.argv.slice(2));
  let stopped = false;
  const stop = () => { stopped = true; };
  const checkStop = () => demand(!stopped, 'interrupted; no completion or resume');
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  try { console.log(JSON.stringify(await run(options, checkStop), null, 2)); }
  finally { process.off('SIGINT', stop); process.off('SIGTERM', stop); }
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1;
});
