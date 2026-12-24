// One `app:drive` run end to end: server, browser, scenario, run.json, cleanup. The CLI is a thin
// wrapper over `driveScenario`; an agent's own script can call it too, or use the pieces directly.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Page } from '@playwright/test';

import type {} from '@/driver/driverApi';
import type { DriveOptions } from './args';
import { launchDriveBrowser, seedFileFrom, type DriveBrowser } from './browser';
import { refuseHeldOutPath, refuseOutDir } from './guards';
import { emptyRunEvents, runScenario, type DrivePicture, type RunRecord, type SeedFile } from './runner';
import { SAMPLE_FILE, parseScenario, type DriveScenario, type DriveStep } from './scenario';
import { freeLoopbackPort, startDevServer, type DevServer } from './server';
import { pairPictures, pairSheet } from './sheet';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const SCENARIO_DIR = join(REPO_ROOT, 'scripts/drive/scenarios');

export async function listScenarios(): Promise<string[]> {
  return (await readdir(SCENARIO_DIR)).filter((file) => file.endsWith('.json')).map((file) => file.slice(0, -'.json'.length)).sort();
}

/** A scenario by name (scripts/drive/scenarios/<name>.json) or by a path ending in .json. */
export async function loadScenario(nameOrPath: string): Promise<DriveScenario> {
  refuseHeldOutPath(nameOrPath, 'scenario');
  const file = nameOrPath.endsWith('.json') ? resolve(nameOrPath) : join(SCENARIO_DIR, `${nameOrPath}.json`);
  if (!nameOrPath.endsWith('.json') && !/^[a-z0-9][a-z0-9-]*$/u.test(nameOrPath)) throw new Error(`Unknown scenario "${nameOrPath}".`);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    throw new Error(`No scenario "${nameOrPath}". Scenarios: ${(await listScenarios()).join(', ')}.`);
  }
  return parseScenario(text, basename(file));
}

/** What an agent's own script is given: Playwright's page, and `play`, which runs one scenario step. */
export interface DriveScriptTools {
  readonly page: Page;
  readonly play: (step: DriveStep) => Promise<void>;
  readonly outDir: string;
}

/** The default export of a script file passed to `app:drive`. */
export type DriveScript = (tools: DriveScriptTools) => Promise<void>;

const SCRIPT_FILE = /\.[cm]?[jt]s$/u;

/**
 * A script by path. Node loads it, not vite-node, which refuses any file outside the repo; so it gets the library
 * through its argument instead of importing it, and may import only its own files and Node's.
 */
function loadScript(path: string): DriveScript {
  const file = resolve(refuseHeldOutPath(path, 'script'));
  const loaded = createRequire(import.meta.url)(file) as { default?: unknown };
  if (typeof loaded.default !== 'function') throw new Error(`${basename(file)} needs "export default async ({ page, play }) => { ... }".`);
  return loaded.default as DriveScript;
}

/** Reads a committed sample by its scenario name (`samples/<file>`); refuses anything else. */
export async function readSample(file: string): Promise<SeedFile> {
  if (!SAMPLE_FILE.test(file) || file.includes('..')) throw new Error(`Not a committed sample: ${file}`);
  return seedFileFrom(basename(file), new Uint8Array(await readFile(join(REPO_ROOT, file))));
}

function stamp(date: Date): string {
  return date.toISOString().replace(/[:.]/gu, '-').replace('T', '-').slice(0, 19);
}

async function buildSha(url: string): Promise<string | null> {
  try {
    const response = await fetch(new URL('__meta.json', url), { signal: AbortSignal.timeout(3000) });
    if (!response.ok) return null;
    const meta = await response.json() as { sha?: unknown };
    return typeof meta.sha === 'string' ? meta.sha : null;
  } catch {
    return null;
  }
}

export interface DriveResult {
  readonly outDir: string;
  readonly record: RunRecord;
  /** With `beforeUrl`: that run's record, the sheets of pairs, and why there are none. */
  readonly before?: { readonly record: RunRecord; readonly sheets: readonly string[]; readonly failure: string | null };
}

const PAIRS_PER_SHEET = 6;

/** Lays the pairs out in the browser that took the second half of them. Returns the sheets' paths. */
async function photographPairs(browser: DriveBrowser, outDir: string, before: readonly DrivePicture[], after: readonly DrivePicture[]): Promise<string[]> {
  const pairs = pairPictures(before, after);
  const sheets: string[] = [];
  const bytes = (picture: DrivePicture | null, side: string): Promise<Buffer | null> => (picture ? readFile(join(outDir, side, picture.file)) : Promise.resolve(null));
  for (let start = 0; start < pairs.length; start += PAIRS_PER_SHEET) {
    const some = await Promise.all(pairs.slice(start, start + PAIRS_PER_SHEET)
      .map(async (pair) => ({ ...pair, beforeBytes: await bytes(pair.before, 'before'), afterBytes: await bytes(pair.after, 'after') })));
    const file = join(outDir, start === 0 ? 'before-after.png' : `before-after-${(start / PAIRS_PER_SHEET + 1).toString()}.png`);
    await browser.drivePage.photographSheet(file, pairSheet('Before and after', some));
    sheets.push(file);
  }
  return sheets;
}

/** Runs one scenario or script with the parsed options, on both apps when there is a `beforeUrl`; always stops what it started. */
export async function driveScenario(options: DriveOptions, log: (line: string) => void = (line) => console.log(line)): Promise<DriveResult> {
  const script = SCRIPT_FILE.test(options.scenario!) ? loadScript(options.scenario!) : null;
  const scenario = script ? scriptScenario(options.scenario!) : await loadScenario(options.scenario!);
  const outDir = refuseOutDir(options.out ?? join('.tmp/drive', `${scenario.name}-${stamp(new Date())}`), REPO_ROOT);
  if (options.beforeUrl === null) return { outDir, record: await driveOnce(scenario, script, options, outDir, log) };
  if (scenario.engine) throw new Error('A scenario with an engine starts its own server, so it has no --before-url.');
  log(`before: ${options.beforeUrl}`);
  const before = await driveOnce(scenario, script, { ...options, url: options.beforeUrl }, join(outDir, 'before'), log);
  log(`after: ${options.url!}`);
  let sheets: string[] = [];
  let failure = null as string | null;
  const record = await driveOnce(scenario, script, options, join(outDir, 'after'), log, async (browser, pictures) => {
    try {
      sheets = await photographPairs(browser, outDir, before.pictures, pictures);
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
  });
  return { outDir, record, before: { record: before, sheets, failure } };
}

/** A script's run has a name and no steps of its own. */
function scriptScenario(path: string): DriveScenario {
  const name = basename(path).replace(SCRIPT_FILE, '').toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '').slice(0, 48) || 'script';
  return { name, description: 'A script.', steps: [] };
}

/** True when a step moves the pointer in a way its picture should show. */
function showsPointer(step: DriveStep): boolean {
  return step.step === 'hover' || step.step === 'drag' || step.step === 'record' || ('strip' in step && step.strip !== undefined);
}

async function driveOnce(scenario: DriveScenario, script: DriveScript | null, asked: DriveOptions, outDir: string, log: (line: string) => void,
  beforeClose?: (browser: DriveBrowser, pictures: readonly DrivePicture[]) => Promise<void>): Promise<RunRecord> {
  const options = { ...asked, cursor: asked.cursor || script !== null || scenario.steps.some(showsPointer) };
  const startedAt = new Date();
  await mkdir(outDir, { recursive: true });

  let server = null as DevServer | null;
  let browser = null as DriveBrowser | null;
  let engine = null as { readonly link: string; close(): Promise<void> } | null;
  const stopEngine = async (): Promise<void> => {
    const running = engine;
    engine = null;
    await running?.close();
  };
  const cleanup = async (): Promise<void> => {
    await browser?.close().catch(() => undefined);
    await stopEngine().catch(() => undefined);
    await server?.stop().catch(() => undefined);
  };
  const onSignal = (signal: NodeJS.Signals): void => {
    log(`${signal}: stopping`);
    void cleanup().finally(() => process.exit(130));
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  try {
    if (scenario.engine && options.serve !== 'dev') throw new Error('A scenario with an engine needs --serve dev: the app must be built for the port of the engine this run starts.');
    const enginePort = scenario.engine ? await freeLoopbackPort() : null;
    if (options.serve === 'dev') {
      server = await startDevServer(REPO_ROOT, log, enginePort === null ? {} : { VITE_AGENTIC_BUILD: 'true', VITE_GENERAL_IMAGE_WORKER_PORT: enginePort.toString() });
    }
    const url = server?.url ?? options.url!;
    if (enginePort !== null) {
      // Loaded only here: the stand-in brings the engine service with it, which most takes do not need.
      const [{ startStandinEngine }, { loadStandinScenario }] = await Promise.all([import('../../standin/backend'), import('../../standin/scenario')]);
      engine = await startStandinEngine({ scenario: loadStandinScenario('default'), origin: new URL(url).origin, port: enginePort, journalPath: join(outDir, 'engine.jsonl') });
    }
    const sha = await buildSha(url);
    const events = emptyRunEvents([...(scenario.allowHosts ?? []), ...options.allowHosts]);
    browser = await launchDriveBrowser({ ...options, ...(scenario.limits ? { limits: scenario.limits } : {}), stopEngine }, events, new URL(url).origin, log);
    const opened = browser;
    await browser.page.goto(engine?.link ?? url, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    // The driver installs after the app mounts; give it the time a cold dev server needs.
    await browser.page.waitForFunction(() => window.__gimpshopDriver !== undefined, null, { timeout: 60_000 }).catch(() => undefined);
    const record = await runScenario(scenario, { page: browser.drivePage, events, outDir, readSample, log,
      ...(script ? { script: (play: (step: DriveStep) => Promise<void>) => script({ page: opened.page, play, outDir }) } : {}),
      settle: async (pictures) => {
        await beforeClose?.(opened, pictures);
        await opened.close();
      } });
    const runJson = {
      ...record,
      startedAt: startedAt.toISOString(),
      url,
      server: options.serve === 'dev' ? 'dev' : 'url',
      sha,
      size: { width: options.width, height: options.height },
      scale: options.scale,
      scheme: options.scheme,
      profile: options.profile === null ? 'fresh' : 'reused',
      cursor: options.cursor,
      headed: options.headed,
      totalMs: Date.now() - startedAt.getTime(),
    };
    await writeFile(join(outDir, 'run.json'), `${JSON.stringify(runJson, null, 2)}\n`);
    return record;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    await cleanup();
  }
}
