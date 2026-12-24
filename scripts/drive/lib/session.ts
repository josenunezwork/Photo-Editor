// One `app:drive` run end to end: server, browser, scenario, run.json, cleanup. The CLI is a thin
// wrapper over `driveScenario`; an agent's own script can call it too, or use the pieces directly.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type {} from '@/driver/driverApi';
import type { DriveOptions } from './args';
import { launchDriveBrowser, seedFileFrom, type DriveBrowser } from './browser';
import { refuseHeldOutPath, refuseOutDir } from './guards';
import { emptyRunEvents, runScenario, type RunRecord, type SeedFile } from './runner';
import { SAMPLE_FILE, parseScenario, type DriveScenario } from './scenario';
import { freeLoopbackPort, startDevServer, type DevServer } from './server';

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
}

/** Runs one scenario with the parsed options; always stops what it started. */
export async function driveScenario(options: DriveOptions, log: (line: string) => void = (line) => console.log(line)): Promise<DriveResult> {
  const scenario = await loadScenario(options.scenario!);
  const startedAt = new Date();
  const outDir = refuseOutDir(options.out ?? join('.tmp/drive', `${scenario.name}-${stamp(startedAt)}`), REPO_ROOT);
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
    await browser.page.goto(engine?.link ?? url, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    // The driver installs after the app mounts; give it the time a cold dev server needs.
    await browser.page.waitForFunction(() => window.__gimpshopDriver !== undefined, null, { timeout: 60_000 }).catch(() => undefined);
    const record = await runScenario(scenario, { page: browser.drivePage, events, outDir, readSample, log, settle: browser.close });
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
    return { outDir, record };
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    await cleanup();
  }
}
