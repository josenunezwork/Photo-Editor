import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveGeminiApiKey } from '../src/lib/automation/provider/geminiNodeTransport';
import {
  createLiveBrowserEvaluationAdmission,
  type LiveBrowserEvaluationAdmission,
} from './agent-run-live-admission';

type Spawn = typeof spawn;
type CreateAdmission = (
  title: string,
) => Promise<LiveBrowserEvaluationAdmission>;
type Preflight = (
  playwrightArgs: readonly string[],
  expectedTitle: string,
  environment: NodeJS.ProcessEnv,
  processLaunch: Spawn,
  createAdmission: CreateAdmission,
) => Promise<boolean>;
const REQUIRED = ['--live', '--allow-remote-content'] as const;
const GREP_FLAGS = ['--grep', '-g'] as const;
const INVALID_OVERRIDE = 'invalid-playwright-override';
/**
 * Compatibility spelling consumed only by the Vite companion descendant.
 * The wrapper writes it into a copied execution environment after creating
 * the one-use fd admission; it never mutates the operator's environment.
 */
export const LIVE_BROWSER_EVALUATION_COMPANION_LEGACY_BRIDGE =
  'GIMPSHOP_AGENT_LIVE_BROWSER_EVAL';
export const LIVE_BROWSER_EVALUATION_TEST_TITLES = [
  'live Gemini applies the exact active-layer opacity request with a reviewed local mutation',
  'live Gemini flips the active raster layer horizontally with one checked revision',
  'live Gemini adds a non-destructive Gaussian Blur effect with registry defaults in one reviewed local mutation',
] as const;
const LIVE_BROWSER_EVALUATION_TEST_TITLE_SET = new Set<string>(
  LIVE_BROWSER_EVALUATION_TEST_TITLES,
);

export interface LiveBrowserEvaluationArguments {
  readonly playwrightArgs: readonly string[];
}

/** Produces an escaped qualified-title suffix; final selection is list-verified. */
export function exactLiveBrowserEvaluationTitlePattern(title: string): string {
  return `${title.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}$`;
}

function listedSpecTitles(value: unknown): readonly string[] | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const output: string[] = [];
  const visitSuite = (suite: unknown): boolean => {
    if (!suite || typeof suite !== 'object' || Array.isArray(suite)) return false;
    const candidate = suite as Record<string, unknown>;
    if (candidate.specs !== undefined) {
      if (!Array.isArray(candidate.specs)) return false;
      for (const spec of candidate.specs) {
        if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return false;
        const title = (spec as Record<string, unknown>).title;
        if (typeof title !== 'string') return false;
        output.push(title);
      }
    }
    if (candidate.suites !== undefined) {
      if (!Array.isArray(candidate.suites)) return false;
      for (const nested of candidate.suites) if (!visitSuite(nested)) return false;
    }
    return true;
  };
  if (!Array.isArray(record.suites)) return null;
  for (const suite of record.suites) if (!visitSuite(suite)) return null;
  return output;
}

/** A suffix grep is admissible only when discovery finds one exact spec title. */
export function listsExactlyOneLiveBrowserEvaluation(
  output: string,
  expectedTitle: string,
): boolean {
  try {
    const titles = listedSpecTitles(JSON.parse(output) as unknown);
    return Boolean(titles && titles.length === 1 && titles[0] === expectedTitle);
  } catch {
    return false;
  }
}

async function listLiveBrowserEvaluation(
  playwrightArgs: readonly string[],
  expectedTitle: string,
  env: NodeJS.ProcessEnv,
  launch: Spawn,
  createAdmission: CreateAdmission,
): Promise<boolean> {
  try {
    return await withLiveBrowserEvaluationAdmission(
      expectedTitle,
      createAdmission,
      (fileDescriptor) =>
        new Promise((resolve) => {
          const providerFreeEnvironment = { ...env };
          delete providerFreeEnvironment.GEMINI_API_KEY;
          delete providerFreeEnvironment.GOOGLE_API_KEY;
          delete providerFreeEnvironment[
            LIVE_BROWSER_EVALUATION_COMPANION_LEGACY_BRIDGE
          ];
          const child = launch(
            process.execPath,
            [
              './node_modules/@playwright/test/cli.js',
              'test',
              '--config=playwright.agent-live.config.ts',
              '--list',
              '--reporter=json',
              ...playwrightArgs,
            ],
            {
              env: providerFreeEnvironment,
              shell: false,
              stdio: ['ignore', 'pipe', 'pipe', fileDescriptor],
            },
          );
          let output = '';
          let settled = false;
          const finish = (admitted: boolean) => {
            if (settled) return;
            settled = true;
            resolve(admitted);
          };
          child.stdout?.on('data', (chunk: Buffer | string) => {
            output += chunk.toString();
          });
          child.stderr?.resume();
          child.once('error', () => finish(false));
          child.once('close', (code) =>
            finish(
              code === 0 &&
                listsExactlyOneLiveBrowserEvaluation(output, expectedTitle),
            ),
          );
        }),
    );
  } catch {
    return false;
  }
}

async function withLiveBrowserEvaluationAdmission<Result>(
  title: string,
  createAdmission: CreateAdmission,
  useAdmission: (fileDescriptor: number) => Promise<Result>,
): Promise<Result> {
  const admission = await createAdmission(title);
  try {
    return await useAdmission(admission.fileDescriptor);
  } finally {
    await admission.dispose();
  }
}

async function launchAdmittedLiveBrowserEvaluation(
  playwrightArgs: readonly string[],
  expectedTitle: string,
  env: NodeJS.ProcessEnv,
  launch: Spawn,
  createAdmission: CreateAdmission,
): Promise<number> {
  try {
    return await withLiveBrowserEvaluationAdmission(
      expectedTitle,
      createAdmission,
      (fileDescriptor) =>
        new Promise((resolve) => {
          const child = launch(
            process.execPath,
            [
              './node_modules/@playwright/test/cli.js',
              'test',
              '--config=playwright.agent-live.config.ts',
              ...playwrightArgs,
            ],
            {
              // Playwright consumes the non-reusable fd admission before it
              // starts Vite. Its web-server surface cannot forward that fd,
              // so this execution-child-only legacy bridge arms the companion
              // fuse without exporting anything into the operator shell.
              env: {
                ...env,
                [LIVE_BROWSER_EVALUATION_COMPANION_LEGACY_BRIDGE]: '1',
              },
              shell: false,
              stdio: ['inherit', 'inherit', 'inherit', fileDescriptor],
            },
          );
          let settled = false;
          const finish = (code: number) => {
            if (settled) return;
            settled = true;
            resolve(code);
          };
          child.once('error', () => finish(1));
          child.once('exit', (code) => finish(code === 0 ? 0 : 1));
        }),
    );
  } catch {
    return 1;
  }
}

/**
 * Keeps importing this module inert while making direct command execution
 * independent of incidental test-runner environment variables.
 */
export function isDirectLiveBrowserEvaluationEntry(
  entryPath: string | undefined = process.argv[1],
  moduleUrl: string = import.meta.url,
): boolean {
  if (!entryPath) return false;
  if (resolve(entryPath) === fileURLToPath(moduleUrl)) return true;
  // vite-node's normal module runner preserves its own argv[1], unlike
  // --script. Vitest has a distinct vitest entrypoint, so this remains inert
  // when imported by unit tests while the npm command still executes.
  return /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(entryPath);
}

export function liveFlagsAllowBrowserEvaluation(
  args: readonly string[],
): boolean {
  return REQUIRED.every(
    (flag) => args.filter((argument) => argument === flag).length === 1,
  );
}

/** The billed runner deliberately admits no Playwright option except one selector. */
export function parseLiveBrowserEvaluationArguments(
  args: readonly string[],
): LiveBrowserEvaluationArguments | null {
  if (
    REQUIRED.some(
      (flag) => args.filter((argument) => argument === flag).length > 1,
    )
  )
    return null;
  const remaining = args.filter(
    (argument) => !REQUIRED.includes(argument as (typeof REQUIRED)[number]),
  );
  if (
    remaining.length !== 2 ||
    !GREP_FLAGS.includes(remaining[0] as (typeof GREP_FLAGS)[number])
  )
    return null;
  const selector = remaining[1];
  if (!selector || !LIVE_BROWSER_EVALUATION_TEST_TITLE_SET.has(selector))
    return null;
  return {
    playwrightArgs: [
      remaining[0]!,
      exactLiveBrowserEvaluationTitlePattern(selector),
    ],
  };
}

export async function runLiveBrowserEvaluation(
  args = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  launch: Spawn = spawn,
  write: (line: string) => void = console.log,
  preflight: Preflight = listLiveBrowserEvaluation,
  createAdmission: CreateAdmission = createLiveBrowserEvaluationAdmission,
): Promise<number> {
  const parsed = parseLiveBrowserEvaluationArguments(args);
  if (!parsed) {
    write(
      JSON.stringify({ status: 'skipped', classification: INVALID_OVERRIDE }),
    );
    return 2;
  }
  if (!liveFlagsAllowBrowserEvaluation(args)) {
    write(
      JSON.stringify({
        status: 'skipped',
        classification: 'remote-content-not-explicitly-authorized',
      }),
    );
    return 2;
  }
  const expectedTitle = args.find((argument) =>
    LIVE_BROWSER_EVALUATION_TEST_TITLE_SET.has(argument),
  );
  if (
    !expectedTitle ||
    !(await preflight(
      parsed.playwrightArgs,
      expectedTitle,
      env,
      launch,
      createAdmission,
    ))
  ) {
    write(
      JSON.stringify({ status: 'skipped', classification: 'test-selection-invalid' }),
    );
    return 2;
  }
  // Resolve only after the two literal authorization flags. Never serialize it.
  if (!resolveGeminiApiKey(env)) {
    write(
      JSON.stringify({
        status: 'skipped',
        classification: 'provider-key-unavailable',
      }),
    );
    return 2;
  }
  return launchAdmittedLiveBrowserEvaluation(
    parsed.playwrightArgs,
    expectedTitle,
    env,
    launch,
    createAdmission,
  );
}

/** Explicit command seam; tests can call it without import-time side effects. */
export async function mainLiveBrowserEvaluation(
  args = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  launch: Spawn = spawn,
  write: (line: string) => void = console.log,
): Promise<number> {
  const code = await runLiveBrowserEvaluation(args, env, launch, write);
  process.exitCode = code;
  return code;
}

if (isDirectLiveBrowserEvaluationEntry()) void mainLiveBrowserEvaluation();
