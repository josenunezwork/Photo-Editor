import { readFile, mkdir, stat, writeFile, open, unlink } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from '@playwright/test';
import { isRecord } from '@/lib/guards';
import { parseAutomationCommand } from '@/lib/automation/recipe/commands';
import { PROJECT_MANAGEMENT_METHODS, isProjectManagementCommand } from '@/lib/automation/recipe/projectManagement';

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
  if (!parsed.command) throw new Error(parsed.errors.join('\n'));
  if (!isProjectManagementCommand(parsed.command.command) && !['create-project', 'list-projects', 'update-project-metadata', 'get-project-analytics', 'run-project-batch'].includes(parsed.command.command)) {
    throw new Error('This CLI accepts only closed project commands.');
  }
  return parsed.command;
}

/** Pipeline callers may reuse their existing page. Results come from the bridge, never panel scraping. */
export async function runProjectCliCommand(page: Page, input: unknown, outputDirectory: string) {
  const command = await prepareProjectCliCommand(input);
  const output = resolve(outputDirectory);
  await mkdir(output, { recursive: true });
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
    await page.waitForFunction(() => Boolean(window.gimpshopAutomation), undefined, { timeout: 90000 });
    const result = await page.evaluate(async ({ command, methods }) => {
      const api = window.gimpshopAutomation;
      if (!api) throw new Error('The automation bridge is unavailable.');
      if ('request' in command) {
        const method = methods[command.command as keyof typeof methods];
        const call = api[method] as (request: unknown) => Promise<unknown>;
        return call(command.request);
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
    const filesWritten: string[] = [];
    if (command.command === 'export-documents') {
      const requested = isRecord(result) && Array.isArray(result.files) ? result.files.length : 0;
      await waitForDownloads(requested);
      if (downloads.length !== requested) throw new Error('The export download count did not match its receipt.');
      const names = (isRecord(result) && Array.isArray(result.files) ? result.files : []).map(file => {
        if (!isRecord(file) || typeof file.fileName !== 'string') throw new Error('The export receipt has no filename.');
        return file.fileName;
      });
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
    }
    return { command: command.command, elapsedMs: Math.round(performance.now() - started), result, filesWritten };
  } finally { page.off('download', receiveDownload); }
}

export async function waitForProjectLookJob(page: Page, request: { projectId: string; jobId: string }): Promise<void> {
  while (true) {
    const status = await page.evaluate(async input => {
      const { job } = await window.gimpshopAutomation!.getProjectBatchStatus(input);
      return job?.status;
    }, request);
    if (!status) throw new Error('The saved look job could not be read.');
    if (status !== 'queued' && status !== 'running') return;
    await delay(500);
  }
}

async function main(argv: string[]) {
  if (argv.includes('--help')) {
    process.stdout.write('Usage: npm run automation:project -- --url http://127.0.0.1:38100 --profile LOCAL_DIR --command command.json --out NEW_DIR\nAdd photos with payload {projectId, paths:["/local/photo.jpg"]}; all other payloads use the generated project schemas. Local only.\n');
    return;
  }
  const options: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index], value = argv[index + 1];
    if (!['--url', '--profile', '--command', '--out'].includes(key) || !value || Object.hasOwn(options, key)) throw new Error('Unknown, duplicate or missing CLI argument.');
    options[key] = value;
  }
  if (!options['--url'] || !options['--profile'] || !options['--command'] || !options['--out']) throw new Error('url, profile, command and out are required.');
  const url = new URL(options['--url']);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password) throw new Error('Use a same-device loopback dev server.');
  const input: unknown = JSON.parse(await readFile(options['--command'], 'utf8'));
  await prepareProjectCliCommand(input);
  const output = resolve(options['--out']);
  await mkdir(output, { recursive: false });
  const context = await chromium.launchPersistentContext(resolve(options['--profile']), { headless: true, acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  try {
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto(url.href);
    const receipt = await runProjectCliCommand(page, input, output);
    await writeFile(resolve(output, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
    process.stdout.write(JSON.stringify(receipt, null, 2) + '\n');
    if (receipt.command === 'run-project-look' && isRecord(receipt.result)
      && typeof receipt.result.projectId === 'string' && typeof receipt.result.jobId === 'string') {
      // Closing the standalone CLI's runner tab can interrupt its lease before the first photo.
      await waitForProjectLookJob(page, { projectId: receipt.result.projectId, jobId: receipt.result.jobId });
    }
  } finally { await context.close(); }
}

// vite-node leaves its own executable in argv[1] under npm. The adapter must also stay inert when imported by a pipeline.
if (process.env.npm_lifecycle_event === 'automation:project'
  || process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { process.stderr.write((error instanceof Error ? error.message : 'Project command failed.') + '\n'); process.exitCode = 1; });
}
