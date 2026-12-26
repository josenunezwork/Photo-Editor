import { readFile, mkdir, rmdir, stat, writeFile, open, unlink } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Page } from '@playwright/test';
import { APP_SHORT_NAME } from '@/lib/brand';
import { isRecord } from '@/lib/guards';
import { parseAutomationCommand } from '@/lib/automation/recipe/commands';
import { PROJECT_MANAGEMENT_METHODS, isProjectManagementCommand } from '@/lib/automation/recipe/projectManagement';
import { refuseHeldOutPath } from './catalogue/batchJournal';

const PROJECT_CLI_FLAGS = new Set(['--url', '--profile', '--command', '--out', '--timeout-seconds']);

export interface ParsedProjectCliArgs {
  readonly url: string;
  readonly profile: string;
  readonly command: string;
  readonly out: string;
  readonly timeoutSeconds?: string;
}

/** Parses `automation:project` CLI flags, naming bad/duplicate/missing flags and refusing held-out paths. */
export function parseProjectCliArgs(argv: readonly string[]): ParsedProjectCliArgs | 'help' {
  if (argv.includes('--help') || argv.includes('-h')) return 'help';
  const options: Record<string, string> = {};
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index]!;
    if (key === '--') continue;
    if (!PROJECT_CLI_FLAGS.has(key)) throw new Error(`Unknown CLI argument: ${key}.`);
    if (Object.hasOwn(options, key)) throw new Error(`Duplicate CLI argument: ${key}.`);
    const value = argv[++index];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for CLI argument: ${key}.`);
    options[key] = value;
  }
  const missingFlags = ['--url', '--profile', '--command', '--out'].filter(flag => !options[flag]);
  if (missingFlags.length) throw new Error(`Missing required CLI argument(s): ${missingFlags.join(', ')}.`);
  const profile = refuseHeldOutPath(resolve(refuseHeldOutPath(options['--profile']!)));
  const command = refuseHeldOutPath(resolve(refuseHeldOutPath(options['--command']!)));
  const out = refuseHeldOutPath(resolve(refuseHeldOutPath(options['--out']!)));
  return {
    url: options['--url']!,
    profile,
    command,
    out,
    ...(options['--timeout-seconds'] !== undefined ? { timeoutSeconds: options['--timeout-seconds'] } : {}),
  };
}

/** Paths exist only in this explicitly invoked Node adapter; the browser admits image bytes, never file authority. */
export async function prepareProjectCliCommand(input: unknown) {
  if (!isRecord(input)) throw new Error('A project command must be a JSON object.');
  let command = input;
  if (command.command === 'add-photos-to-project' && isRecord(command.payload) && Object.hasOwn(command.payload, 'paths')) {
    const { paths, storage, ...payload } = command.payload;
    if (storage !== undefined && storage !== 'snapshot' && storage !== 'local-original') throw new Error('Use snapshot or local-original storage.');
    if (!Array.isArray(paths) || paths.length === 0 || paths.length > 100 || !paths.every(path => typeof path === 'string' && path.length > 0)) {
      throw new Error('paths must contain 1–100 local image paths.');
    }
    if (Object.hasOwn(payload, 'photos')) throw new Error('Choose paths or photos, not both.');
    const photos: { name: string; dataUrl: string; storage?: 'snapshot' | 'local-original' }[] = [];
    for (const path of paths) {
      refuseHeldOutPath(path);
      refuseHeldOutPath(resolve(path));
      const extension = extname(path).toLowerCase();
      const mime = extension === '.png' ? 'image/png' : extension === '.webp' ? 'image/webp' : ['.jpg', '.jpeg'].includes(extension) ? 'image/jpeg' : null;
      if (!mime) throw new Error('Local photo paths must name PNG, JPEG or WebP files.');
      const info = await stat(path);
      if (!info.isFile() || info.size < 1 || info.size > 72 * 1024 * 1024) throw new Error('A local photo is empty, too large or not a file.');
      photos.push({ ...(storage ? { storage } : {}), name: basename(path), dataUrl: 'data:' + mime + ';base64,' + (await readFile(path)).toString('base64') });
    }
    command = { ...command, payload: { ...payload, photos } };
  }
  const parsed = parseAutomationCommand(command);
  if (!parsed.command) {
    const message = parsed.errors.join('\n');
    if (command.command === 'run-project-look') throw new ProjectCliError(message, 3);
    throw new Error(message);
  }
  if (!isProjectManagementCommand(parsed.command.command) && !['create-project', 'list-projects', 'update-project-metadata', 'get-project-analytics', 'run-project-batch'].includes(parsed.command.command)) {
    throw new Error('This CLI accepts only closed project commands.');
  }
  return parsed.command;
}

/** Pipeline callers may reuse their existing page. Results come from the bridge, never panel scraping. */
export async function runProjectCliCommand(page: Page, input: unknown, outputDirectory: string) {
  const command = await prepareProjectCliCommand(input);
  const output = refuseHeldOutPath(resolve(refuseHeldOutPath(outputDirectory)));
  const downloads: import('@playwright/test').Download[] = [];
  let changed = () => {};
  const waitForDownloads = async (count: number) => {
    if (downloads.length >= count) return;
    await new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error('A requested export did not arrive as a browser download.')), 30000);
      changed = () => { if (downloads.length >= count) { clearTimeout(deadline); resolve(); } };
      changed();
    });
  };
  const receiveDownload = (download: import('@playwright/test').Download) => { downloads.push(download); changed(); };
  if (command.command === 'export-documents') page.on('download', receiveDownload);
  const started = performance.now();
  try {
    await page.waitForFunction(() => window.gimpshopAutomation?.readiness?.state === 'ready', undefined, { timeout: 90000 });
    const result = await page.evaluate(async ({ command, methods }) => {
      const api = window.gimpshopAutomation;
      if (!api) throw new Error('The automation bridge is unavailable.');
      if ('request' in command) {
        const method = methods[command.command as keyof typeof methods];
        const call = api[method] as (request: unknown) => Promise<unknown>;
        if (command.command !== 'run-project-look') return call(command.request);
        try { return await call(command.request); }
        catch (error) { return { lookRefusal: error instanceof Error ? error.message : 'The saved look job could not be queued.' }; }
      }
      switch (command.command) {
        case 'list-projects': return api.listProjects();
        case 'create-project': return api.createProject(command.name);
        case 'update-project-metadata': return api.updateProjectMetadata(command.projectId, command);
        case 'get-project-analytics': return api.getProjectAnalytics(command.projectId);
        case 'run-project-batch': return api.runProjectBatch(command);
        default: throw new Error('Unsupported project command.');
      }
    }, { command, methods: PROJECT_MANAGEMENT_METHODS });
    if (command.command === 'run-project-look' && isRecord(result) && typeof result.lookRefusal === 'string') {
      throw new ProjectCliError(result.lookRefusal, 3);
    }
    const filesWritten: string[] = [];
    if (command.command === 'export-documents') {
      const requested = isRecord(result) && Array.isArray(result.files) ? result.files.length : 0;
      await waitForDownloads(requested);
      if (downloads.length !== requested) throw new Error('The export download count did not match its receipt.');
      const names = (isRecord(result) && Array.isArray(result.files) ? result.files : []).map(file => {
        if (!isRecord(file) || typeof file.fileName !== 'string') throw new Error('The export receipt has no filename.');
        return file.fileName;
      });
      if (downloads.length > 0) {
        const created = await mkdir(output, { recursive: true });
        try {
          for (const download of downloads) {
            const name = download.suggestedFilename();
            const index = names.indexOf(name);
            if (index < 0 || basename(name) !== name) throw new Error('An unexpected download cannot be attributed to this export.');
            names.splice(index, 1);
            const path = resolve(output, name);
            const reservation = await open(path, 'wx');
            await reservation.close();
            try { await download.saveAs(path); filesWritten.push(path); }
            catch (error) { await unlink(path); throw error; }
          }
        } catch (error) {
          if (created && filesWritten.length === 0) await rmdir(output).catch(() => undefined);
          throw error;
        }
      }
    }
    return { command: command.command, elapsedMs: Math.round(performance.now() - started), result, filesWritten };
  } finally { page.off('download', receiveDownload); }
}

export const DEFAULT_PROJECT_LOOK_TIMEOUT_SECONDS = 900;
export const MAX_PROJECT_LOOK_TIMEOUT_SECONDS = 86_400;

export class ProjectCliError extends Error {
  constructor(message: string, readonly exitCode: 2 | 3 | 124 | 130) { super(message); }
}

type LookWaitOptions = {
  timeoutSeconds: number;
  signal: AbortSignal;
  onProgress?: (line: string) => void;
};

export async function waitForProjectLookJob(page: Page, request: { projectId: string; jobId: string },
  { timeoutSeconds, signal, onProgress }: LookWaitOptions): Promise<void> {
  const stop = new AbortController();
  const interrupt = () => stop.abort(new ProjectCliError('Stopped waiting. The CLI did not pause or cancel the saved look job. Check Jobs to see its state.', 130));
  signal.addEventListener('abort', interrupt, { once: true });
  if (signal.aborted) interrupt();
  const timer = setTimeout(() => stop.abort(new ProjectCliError(
    `Timed out after ${timeoutSeconds} seconds. The saved look job is still in Jobs.`, 124)), timeoutSeconds * 1000);
  const aborted = new Promise<never>((_resolve, reject) => {
    if (stop.signal.aborted) reject(stop.signal.reason);
    else stop.signal.addEventListener('abort', () => reject(stop.signal.reason), { once: true });
  });

  let lastProgressKey = '';
  const poll = async () => {
    while (true) {
      stop.signal.throwIfAborted();
      const job = await page.evaluate(async input => {
        const { job } = await window.gimpshopAutomation!.getProjectBatchStatus(input);
        return job;
      }, request);
      stop.signal.throwIfAborted();
      if (!job) throw new Error('The saved look job could not be read.');
      const { status } = job;
      const items = Array.isArray(job.items) ? job.items : [];
      const succeeded = items.filter(item => item.status === 'succeeded').length;
      const skipped = items.filter(item => item.status === 'skipped').length;
      const failed = items.filter(item => item.status === 'failed').length;
      const done = succeeded + skipped + failed;
      const total = items.length;
      const progressKey = `${status}:${done}/${total}:${succeeded}:${skipped}:${failed}`;
      if (onProgress && progressKey !== lastProgressKey) {
        lastProgressKey = progressKey;
        onProgress(`Look job ${status}: ${done}/${total} (${succeeded} prepared, ${skipped} skipped, ${failed} failed)`);
      }
      if (status === 'succeeded') {
        if (succeeded > 0) return;
        throw new ProjectCliError('The saved look job finished without any prepared results. Read the results to see why.', 2);
      }
      if (status !== 'queued' && status !== 'running') {
        throw new ProjectCliError(`The saved look job was ${status}. Check Jobs or read the results for details.`, 2);
      }
      await delay(500, undefined, { signal: stop.signal });
    }
  };
  try { await Promise.race([aborted, poll()]); }
  finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', interrupt);
  }
}

/** Said beside the list, so a look this build cannot read is never only absent from it. */
export function unreadableLooksLine(count: number): string {
  return `${count} saved look${count === 1 ? '' : 's'} in this project could not be read by this version, so ${count === 1 ? 'it is' : 'they are'} not listed. Nothing was changed; update ${APP_SHORT_NAME} to read ${count === 1 ? 'it' : 'them'}.`;
}

export async function runProjectCliWithReceipt(page: Page, input: unknown, output: string, wait: LookWaitOptions,
  printReceipt: (json: string) => void): Promise<void> {
  const resolvedOutput = refuseHeldOutPath(resolve(refuseHeldOutPath(output)));
  const receipt = await runProjectCliCommand(page, input, resolvedOutput);
  const json = JSON.stringify(receipt, null, 2) + '\n';
  await mkdir(resolvedOutput, { recursive: true });
  await writeFile(resolve(resolvedOutput, 'receipt.json'), json, { flag: 'wx' });
  printReceipt(json);
  if (receipt.command === 'list-project-looks' && isRecord(receipt.result) && typeof receipt.result.unreadableLooks === 'number') {
    wait.onProgress?.(unreadableLooksLine(receipt.result.unreadableLooks));
  }
  if (receipt.command === 'run-project-look') {
    const { result } = receipt;
    if (!isRecord(result) || typeof result.projectId !== 'string' || typeof result.jobId !== 'string') {
      throw new Error('The saved look job receipt is missing its project or job ID.');
    }
    // The standalone runner tab owns a lease. Let it finish before closing the browser.
    await waitForProjectLookJob(page, { projectId: result.projectId, jobId: result.jobId }, wait);
  }
}
