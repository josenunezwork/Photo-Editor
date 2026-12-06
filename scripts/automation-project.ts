import { readFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { MAX_PROJECT_METHOD_TARGETS } from '@/lib/automation/project/jobs/projectMethodTypes';
import {
  DEFAULT_PROJECT_LOOK_TIMEOUT_SECONDS, MAX_PROJECT_LOOK_TIMEOUT_SECONDS, ProjectCliError,
  prepareProjectCliCommand, runProjectCliWithReceipt,
} from './automation-project-adapter';
import { headlessLaunchOptions } from './headlessBrowser/launchOptions.mjs';

async function main(argv: string[]) {
  if (argv.includes('--help')) {
    process.stdout.write(`Usage: npm run automation:project -- --url http://127.0.0.1:38100 --profile LOCAL_DIR --command command.json --out NEW_DIR [--timeout-seconds SECONDS]
Direct: npx vite-node scripts/automation-project.ts [same arguments]

Add photos with payload {projectId, paths:["/local/photo.jpg"]}. Other payloads use the generated project schemas.

Saved project looks
  list-project-looks                 List versions, settings and coverage.
  list-project-photo-measurements    Read cached photo measurements without decoding images.
  run-project-look                   Prepare results on this device for up to ${MAX_PROJECT_METHOD_TARGETS} photos.
  get-project-look-results           Read results by look, version or job.

run-project-look prepares results. Choose Keep in the editor's Review Results.
On a cold cache it may fetch the on-device object model once from huggingface.co
(via us.aws.cdn.hf.co), as the editor does. Otherwise it makes no external network request.
The CLI skips the paired local SAM worker. An engine-written look that names a
product can therefore give different results in the editor.

--timeout-seconds bounds the wait after a run-project-look receipt (default ${DEFAULT_PROJECT_LOOK_TIMEOUT_SECONDS} seconds).
Exit codes for run-project-look
  0    Job finished and prepared at least one result. Check the results for skipped photos.
  1    CLI usage or infrastructure error.
  2    Job paused, interrupted, failed, cancelled or finished without any prepared results.
  3    Run refused before it was queued.
  124  Wait timed out.
  130  Wait stopped by Ctrl+C.
Timeout and Ctrl+C leave the job record in Jobs without requesting pause or cancellation.
Closing the CLI browser can interrupt a job it was running. Reopen Jobs to resume it.
`);
    return;
  }
  const options: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index], value = argv[index + 1];
    if (!['--url', '--profile', '--command', '--out', '--timeout-seconds'].includes(key) || !value || Object.hasOwn(options, key)) throw new Error('Unknown, duplicate or missing CLI argument.');
    options[key] = value;
  }
  if (!options['--url'] || !options['--profile'] || !options['--command'] || !options['--out']) throw new Error('url, profile, command and out are required.');
  const url = new URL(options['--url']);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password) throw new Error('Use a same-device loopback dev server.');
  const input: unknown = JSON.parse(await readFile(options['--command'], 'utf8'));
  const { command } = await prepareProjectCliCommand(input);
  const timeout = options['--timeout-seconds'];
  const timeoutSeconds = timeout === undefined ? DEFAULT_PROJECT_LOOK_TIMEOUT_SECONDS : Number(timeout);
  if (timeout !== undefined && (command !== 'run-project-look' || !/^\d+$/.test(timeout)
    || timeoutSeconds < 1 || timeoutSeconds > MAX_PROJECT_LOOK_TIMEOUT_SECONDS)) {
    throw new Error(`Use --timeout-seconds with run-project-look and a whole number from 1 to ${MAX_PROJECT_LOOK_TIMEOUT_SECONDS}.`);
  }
  const output = resolve(options['--out']);
  await mkdir(output, { recursive: false });
  const context = await chromium.launchPersistentContext(resolve(options['--profile']), {
    ...headlessLaunchOptions(), acceptDownloads: true, viewport: { width: 1440, height: 900 },
    handleSIGINT: command !== 'run-project-look',
  });
  const interrupt = new AbortController();
  const stopWaiting = () => interrupt.abort();
  try {
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto(url.href);
    await runProjectCliWithReceipt(page, input, output, { timeoutSeconds, signal: interrupt.signal }, receipt => {
      if (command === 'run-project-look') process.on('SIGINT', stopWaiting);
      process.stdout.write(receipt);
    });
  } finally {
    try { await context.close(); }
    finally { process.off('SIGINT', stopWaiting); }
  }
}

try { await main(process.argv.slice(2)); }
catch (error) {
  process.stderr.write((error instanceof Error ? error.message : 'Project command failed.') + '\n');
  process.exitCode = error instanceof ProjectCliError ? error.exitCode : 1;
}
