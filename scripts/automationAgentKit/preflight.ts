import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { localModelCacheDirectory } from '../marketplaceBatch/liteRtNode';

export const RULES_POINTER = 'automation-agent-kit/AGENT_RULES.md';
export const AGENTS_CUT_BYTES = 24_000;
const HOLDOUT_PATH_RE = /held-?out|hold-?out/iu;
const ENGINE_PATH_KEYS = ['sam31-python', 'sam31-checkpoint', 'sam31-code-root', 'lama-python', 'lama-weights', 'lama-runner'] as const;
const SAM31_PATH_KEYS = ['sam31-python', 'sam31-checkpoint', 'sam31-code-root'] as const;
export const PREFLIGHT_USAGE = 'Usage: npm run automation:agent-preflight [-- --pipelines]';

export function pointerSurvivesCut(text: string, bytes = AGENTS_CUT_BYTES): boolean {
  return Buffer.from(text, 'utf8').subarray(0, bytes).includes(Buffer.from(RULES_POINTER));
}

export interface Version { major: number; minor: number; patch: number; text: string }

export function parseVersion(output: string): Version | null {
  const match = /(?:^|\s)v?(\d+)\.(\d+)\.(\d+)(?:[-+][\w.-]+)?(?=\s|$)/u.exec(output.trim());
  if (!match) return null;
  const numbers = match.slice(1, 4).map(Number);
  if (numbers.some(number => !Number.isSafeInteger(number))) return null;
  return { major: numbers[0]!, minor: numbers[1]!, patch: numbers[2]!, text: match[0].trim() };
}

export function nodeMeetsMinimum(version: string, requirement: string): boolean {
  const parsed = parseVersion(version);
  const minimum = /^>=(\d+)(?:\.(\d+))?(?:\.(\d+))?$/u.exec(requirement);
  if (!parsed || !minimum) return false;
  const actual = [parsed.major, parsed.minor, parsed.patch];
  const expected = minimum.slice(1, 4).map(value => Number(value ?? 0));
  for (let index = 0; index < 3; index++) {
    if (actual[index]! !== expected[index]!) return actual[index]! > expected[index]!;
  }
  return true;
}

export interface Probe { executable: string; version: Version | null; detail: string }
export interface Row { check: string; status: 'ready' | 'remedy'; detail: string; remedy: string }
export interface PreflightArgs { readonly pipelines: boolean }
export interface PipelineCheckResult { readonly ok: boolean; readonly detail: string }
export interface PathStat { readonly isFile: boolean; readonly size: number }
export interface PipelineProbes {
  readonly python: () => PipelineCheckResult;
  readonly chromium: () => PipelineCheckResult;
  readonly engineSettingsPath: string;
  readonly modelCacheDir: string;
  readonly readText: (path: string) => string | null;
  readonly statPath: (path: string) => PathStat | null;
}

export function parsePreflightArgs(argv: readonly string[]): PreflightArgs {
  let pipelines = false;
  for (const arg of argv) {
    if (arg === '--') continue;
    if (arg === '--pipelines') {
      pipelines = true;
      continue;
    }
    throw new Error(`Unknown argument ${JSON.stringify(arg)}. ${PREFLIGHT_USAGE}`);
  }
  return { pipelines };
}

export function probeCli(executables: readonly string[]): Probe {
  for (const executable of executables) {
    const result = spawnSync(executable, ['--version'], { encoding: 'utf8', timeout: 10_000, maxBuffer: 64 * 1024 });
    const version = result.status === 0 ? parseVersion(result.stdout) : null;
    if (version) return { executable, version, detail: version.text };
  }
  return { executable: executables[0]!, version: null, detail: 'Missing, timed out, or unrecognized --version output' };
}

function defaultStatPath(path: string): PathStat | null {
  if (HOLDOUT_PATH_RE.test(path)) return null;
  try {
    const info = statSync(path);
    return { isFile: info.isFile(), size: info.size };
  } catch {
    return null;
  }
}

function defaultReadText(path: string): string | null {
  if (HOLDOUT_PATH_RE.test(path)) return null;
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

export function probePipelinePython(): PipelineCheckResult {
  try {
    return { ok: true, detail: resolveIsolatedPython({ useCache: false }) };
  } catch {
    return { ok: false, detail: 'Missing python3 -I with numpy and scipy' };
  }
}

export function probePipelineChromium(): PipelineCheckResult {
  try {
    const require = createRequire(import.meta.url);
    const pw = require('playwright') as { chromium?: { executablePath(): string } };
    const executable = pw.chromium?.executablePath();
    if (!executable) return { ok: false, detail: 'Playwright Chromium executable path unavailable' };
    const info = defaultStatPath(executable);
    return info?.isFile
      ? { ok: true, detail: executable }
      : { ok: false, detail: 'Chromium binary not found at ' + executable };
  } catch {
    return { ok: false, detail: 'Playwright Chromium is unavailable' };
  }
}

export function checkEngineSettingsRow(
  settingsPath: string,
  readText: (path: string) => string | null = defaultReadText,
  statPath: (path: string) => PathStat | null = defaultStatPath,
): Row {
  if (HOLDOUT_PATH_RE.test(settingsPath)) {
    return {
      check: 'engine.json paths',
      status: 'remedy',
      detail: 'Refused held-out settings path',
      remedy: 'Point GIMPSHOP_ENGINE_SETTINGS at a normal settings file path',
    };
  }
  const text = readText(settingsPath);
  if (text === null) {
    return {
      check: 'engine.json paths',
      status: 'remedy',
      detail: 'Settings file not found',
      remedy: 'Optional for plain backgrounds; configure ~/.config/gimpshop/engine.json or GIMPSHOP_ENGINE_SETTINGS for local SAM 3.1 or LaMa',
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      check: 'engine.json paths',
      status: 'remedy',
      detail: 'Invalid JSON in engine.json',
      remedy: 'Fix JSON syntax in engine.json or verify GIMPSHOP_ENGINE_SETTINGS',
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      check: 'engine.json paths',
      status: 'remedy',
      detail: 'engine.json must be a JSON object',
      remedy: 'Replace engine.json with a valid JSON object of settings',
    };
  }
  const record = parsed as Record<string, unknown>;
  const present: string[] = [];
  const missing: string[] = [];
  const anySam31 = SAM31_PATH_KEYS.some(key => record[key] !== undefined);
  for (const key of ENGINE_PATH_KEYS) {
    const value = record[key];
    if (value === undefined) {
      if (anySam31 && (SAM31_PATH_KEYS as readonly string[]).includes(key)) missing.push(key);
      continue;
    }
    if (typeof value !== 'string' || !isAbsolute(value) || value.includes('\0') || HOLDOUT_PATH_RE.test(value) || statPath(value) === null) {
      missing.push(key);
    } else {
      present.push(key);
    }
  }
  if (present.length === 0 && missing.length === 0) {
    return {
      check: 'engine.json paths',
      status: 'remedy',
      detail: 'No local model paths configured',
      remedy: 'Set sam31-python, sam31-checkpoint and sam31-code-root in engine.json to enable local SAM 3.1',
    };
  }
  if (missing.length > 0) {
    return {
      check: 'engine.json paths',
      status: 'remedy',
      detail: 'Missing or invalid paths: ' + missing.join(', '),
      remedy: 'Set each configured engine.json path to an existing absolute path',
    };
  }
  return {
    check: 'engine.json paths',
    status: 'ready',
    detail: 'Configured paths exist (' + present.join(', ') + ')',
    remedy: 'None',
  };
}

export function checkIsNetCacheRow(
  modelCacheDir: string,
  statPath: (path: string) => PathStat | null = defaultStatPath,
): Row {
  if (HOLDOUT_PATH_RE.test(modelCacheDir)) {
    return {
      check: 'IS-Net model cache',
      status: 'remedy',
      detail: 'Refused held-out model cache path',
      remedy: 'Point GIMPSHOP_MODEL_CACHE at a normal local cache directory',
    };
  }
  const filePath = join(modelCacheDir, SALIENT_OBJECT_MODEL.fileName);
  const info = statPath(filePath);
  if (!info?.isFile) {
    return {
      check: 'IS-Net model cache',
      status: 'remedy',
      detail: SALIENT_OBJECT_MODEL.fileName + ' not cached',
      remedy: 'Downloaded automatically on first use, or set GIMPSHOP_LOCAL_OBJECT_MODEL=off to stay offline',
    };
  }
  if (info.size !== SALIENT_OBJECT_MODEL.byteLength) {
    return {
      check: 'IS-Net model cache',
      status: 'remedy',
      detail: `${SALIENT_OBJECT_MODEL.fileName} size mismatch (${info.size} of ${SALIENT_OBJECT_MODEL.byteLength} bytes)`,
      remedy: 'Remove the incomplete cache file or let the next run re-download it',
    };
  }
  return {
    check: 'IS-Net model cache',
    status: 'ready',
    detail: `${SALIENT_OBJECT_MODEL.fileName} cached (${info.size} bytes)`,
    remedy: 'None',
  };
}

export function probePipelineCapabilities(
  env: NodeJS.ProcessEnv = process.env,
  overrides: Partial<PipelineProbes> = {},
): Row[] {
  const probes: PipelineProbes = {
    python: overrides.python ?? probePipelinePython,
    chromium: overrides.chromium ?? probePipelineChromium,
    engineSettingsPath: overrides.engineSettingsPath ?? (env.GIMPSHOP_ENGINE_SETTINGS?.trim() || join(homedir(), '.config', 'gimpshop', 'engine.json')),
    modelCacheDir: overrides.modelCacheDir ?? localModelCacheDirectory(env),
    readText: overrides.readText ?? defaultReadText,
    statPath: overrides.statPath ?? defaultStatPath,
  };
  const python = probes.python();
  const chromium = probes.chromium();
  return [
    {
      check: 'Python (isolated NumPy/SciPy)',
      status: python.ok ? 'ready' : 'remedy',
      detail: python.detail,
      remedy: python.ok ? 'None' : 'Install numpy and scipy in Python 3 so python3 -I -c "import numpy, scipy" succeeds, or set ENGINE_GUARD_PYTHON',
    },
    {
      check: 'Chromium binary',
      status: chromium.ok ? 'ready' : 'remedy',
      detail: chromium.detail,
      remedy: chromium.ok ? 'None' : 'Install Playwright Chromium locally (npx playwright install chromium)',
    },
    checkEngineSettingsRow(probes.engineSettingsPath, probes.readText, probes.statPath),
    checkIsNetCacheRow(probes.modelCacheDir, probes.statPath),
  ];
}

export function preflightReport(
  agents: string,
  node: string,
  requirement: string,
  codex: Probe,
  agy: Probe,
  pipelineRows: readonly Row[] = [],
): { rows: Row[]; exitCode: number } {
  const pointer = pointerSurvivesCut(agents);
  const nodeReady = nodeMeetsMinimum(node, requirement);
  return {
    rows: [
      { check: 'Codex', status: codex.version ? 'ready' : 'remedy', detail: codex.detail,
        remedy: codex.version ? 'Check account/model access before a paid run' : 'Install/authenticate Codex; put codex on PATH' },
      { check: 'Antigravity', status: agy.version ? 'ready' : 'remedy', detail: agy.version ? agy.executable + ' ' + agy.detail : agy.detail,
        remedy: agy.version ? 'Use agy models to check account model ids' : 'Install/authenticate agy; use PATH or ~/.local/bin/agy' },
      { check: 'AGENTS pointer (24,000 bytes)', status: pointer ? 'ready' : 'remedy', detail: pointer ? RULES_POINTER : 'Pointer missing or cut',
        remedy: pointer ? 'Read the entire rules file explicitly' : 'Add the AGENT_RULES.md pointer near the top of AGENTS.md' },
      { check: 'Node pipelines', status: nodeReady ? 'ready' : 'remedy', detail: node + ' (requires ' + requirement + ')',
        remedy: nodeReady ? 'Use installed repository npm dependencies' : 'Select Node ' + requirement + ' before running the pipelines' },
      ...pipelineRows,
    ],
    exitCode: codex.version || agy.version ? 0 : 1,
  };
}

export function main(root = process.cwd(), argv: readonly string[] = []): number {
  let parsed: PreflightArgs;
  try {
    parsed = parsePreflightArgs(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as { engines: { node: string } };
  const pipelineRows = parsed.pipelines ? probePipelineCapabilities() : [];
  const report = preflightReport(readFileSync(resolve(root, 'AGENTS.md'), 'utf8'), process.version, pkg.engines.node,
    probeCli(['codex']), probeCli(['agy', resolve(homedir(), '.local/bin/agy')]), pipelineRows);
  console.table(report.rows);
  console.log('Availability only: authentication, quota, model access and input admission are checked by the actual run.');
  return report.exitCode;
}
