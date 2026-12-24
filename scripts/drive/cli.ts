// `npm run app:drive -- <scenario> [options]`: drive the real app through a JSON scenario or a script with a
// real mouse and keyboard, and save 2x frames and run.json. Scenarios: scripts/drive/scenarios/*.json.
import { DRIVE_USAGE, parseDriveArgs } from './lib/args';
import { blockedHostsLine } from './lib/egress';
import type { RunRecord } from './lib/runner';
import { driveScenario, listScenarios, loadScenario } from './lib/session';

async function main(): Promise<number> {
  let options;
  try {
    options = parseDriveArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  if (options.help) {
    console.log(DRIVE_USAGE);
    return 0;
  }
  if (options.list) {
    for (const name of await listScenarios()) console.log(`${name.padEnd(24)} ${(await loadScenario(name)).description}`);
    return 0;
  }
  const { outDir, record, before } = await driveScenario(options);
  if (before) report(before.record, 'before ');
  report(record, before ? 'after ' : '');
  for (const sheet of before?.sheets ?? []) console.log(`pairs: ${sheet}`);
  if (before?.failure) console.error(`no pairs: ${before.failure}`);
  console.log(`out: ${outDir}`);
  return Math.max(record.exitCode, before?.record.exitCode ?? 0, before?.failure ? 1 : 0);
}

function report(record: RunRecord, which: string): void {
  const steps = record.steps.filter((step) => step.ok).length;
  console.log(`${which}${record.ok ? 'OK' : 'FAILED'} ${record.scenario}: ${steps.toString()}/${record.steps.length.toString()} steps, ${record.shots.length.toString()} shot(s), ${record.frames.toString()} frame(s), ${record.pageErrors.length.toString()} page error(s)`);
  if (record.failure) console.error(record.failure);
  console.log(blockedHostsLine(record.blockedRequests));
}

main().then((code) => process.exit(code), (error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
