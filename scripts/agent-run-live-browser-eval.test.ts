import { describe, expect, it, vi } from 'vitest';
import { execFile, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import {
  createLiveBrowserEvaluationAdmission,
  LIVE_BROWSER_EVALUATION_METADATA_PROBE_TITLE,
} from './agent-run-live-admission';
import {
  LIVE_BROWSER_EVALUATION_COMPANION_LEGACY_BRIDGE,
  LIVE_BROWSER_EVALUATION_TEST_TITLES,
  exactLiveBrowserEvaluationTitlePattern,
  isDirectLiveBrowserEvaluationEntry,
  listsExactlyOneLiveBrowserEvaluation,
  mainLiveBrowserEvaluation,
  parseLiveBrowserEvaluationArguments,
  runLiveBrowserEvaluation,
} from './agent-run-live-browser-eval';

const execFileAsync = promisify(execFile);

interface PlaywrightListResult {
  readonly code: number;
  readonly stderr: string;
  readonly stdout: string;
}

async function runPlaywrightListWithAdmission(
  fileDescriptor: number,
  expectedTitle: string,
): Promise<PlaywrightListResult> {
  return new Promise((resolve, reject) => {
    const providerFreeEnvironment = { ...process.env };
    delete providerFreeEnvironment.GEMINI_API_KEY;
    delete providerFreeEnvironment.GOOGLE_API_KEY;
    const child = spawn(
      process.execPath,
      [
        './node_modules/@playwright/test/cli.js',
        'test',
        '--config=playwright.agent-live.config.ts',
        '--list',
        '--reporter=json',
        '--grep',
        exactLiveBrowserEvaluationTitlePattern(expectedTitle),
      ],
      {
        cwd: process.cwd(),
        env: providerFreeEnvironment,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe', fileDescriptor],
      },
    );
    let stderr = '';
    let stdout = '';
    child.stderr.on('data', (chunk: Buffer | string) => {
      stderr += chunk.toString();
    });
    child.stdout.on('data', (chunk: Buffer | string) => {
      stdout += chunk.toString();
    });
    child.once('error', reject);
    child.once('close', (code) =>
      resolve({ code: code ?? 1, stderr, stdout }),
    );
  });
}

async function runPlaywrightWorkerWithAdmission(
  fileDescriptor: number,
  expectedTitle: string,
): Promise<PlaywrightListResult> {
  return new Promise((resolve, reject) => {
    const providerFreeEnvironment = { ...process.env };
    delete providerFreeEnvironment.GEMINI_API_KEY;
    delete providerFreeEnvironment.GOOGLE_API_KEY;
    const child = spawn(
      process.execPath,
      [
        './node_modules/@playwright/test/cli.js',
        'test',
        '--config=playwright.agent-live.config.ts',
        '--reporter=json',
        '--grep',
        exactLiveBrowserEvaluationTitlePattern(expectedTitle),
      ],
      {
        cwd: process.cwd(),
        env: providerFreeEnvironment,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe', fileDescriptor],
      },
    );
    let stderr = '';
    let stdout = '';
    child.stderr.on('data', (chunk: Buffer | string) => {
      stderr += chunk.toString();
    });
    child.stdout.on('data', (chunk: Buffer | string) => {
      stdout += chunk.toString();
    });
    child.once('error', reject);
    child.once('close', (code) =>
      resolve({ code: code ?? 1, stderr, stdout }),
    );
  });
}

describe('live browser evaluation wrapper', () => {
  it('does not resolve/check or launch without both literal flags', async () => {
    const launch = vi.fn();
    const lines: string[] = [];
    expect(
      await runLiveBrowserEvaluation(
        ['--live'],
        { GEMINI_API_KEY: 'must-not-leak' },
        launch as never,
        (line) => lines.push(line),
      ),
    ).toBe(2);
    expect(launch).not.toHaveBeenCalled();
    expect(lines.join()).not.toContain('must-not-leak');
  });
  it('passes one safe selector, fd admission, and child-only companion bridge without mutating the operator environment', async () => {
    const child = {
      once: vi.fn((event: string, listener: (value?: number) => void) => {
        if (event === 'exit') listener(0);
        return child;
      }),
    };
    const launch = vi.fn(() => child);
    const dispose = vi.fn(async () => undefined);
    const createAdmission = vi.fn(async () => ({
      dispose,
      fileDescriptor: 43,
    }));
    const operatorEnvironment = {
      GEMINI_API_KEY: 'not-printed',
      SAFE: 'yes',
    };
    expect(
      await runLiveBrowserEvaluation(
        [
          '--live',
          '--allow-remote-content',
          '--grep',
          LIVE_BROWSER_EVALUATION_TEST_TITLES[0],
        ],
        operatorEnvironment,
        launch as never,
        undefined,
        async () => true,
        createAdmission,
      ),
    ).toBe(0);
    const call = launch.mock.calls[0]!;
    expect(call[1]).toEqual(
      expect.arrayContaining([
        '--grep',
        exactLiveBrowserEvaluationTitlePattern(
          LIVE_BROWSER_EVALUATION_TEST_TITLES[0],
        ),
      ]),
    );
    expect(call[1]).not.toEqual(
      expect.arrayContaining(['--live', '--allow-remote-content']),
    );
    expect(call[2]).toMatchObject({
      shell: false,
      env: {
        GEMINI_API_KEY: 'not-printed',
        SAFE: 'yes',
        [LIVE_BROWSER_EVALUATION_COMPANION_LEGACY_BRIDGE]: '1',
      },
      stdio: ['inherit', 'inherit', 'inherit', 43],
    });
    expect(operatorEnvironment).toEqual({
      GEMINI_API_KEY: 'not-printed',
      SAFE: 'yes',
    });
    expect(operatorEnvironment).not.toHaveProperty(
      LIVE_BROWSER_EVALUATION_COMPANION_LEGACY_BRIDGE,
    );
    expect(createAdmission).toHaveBeenCalledWith(
      LIVE_BROWSER_EVALUATION_TEST_TITLES[0],
    );
    expect(dispose).toHaveBeenCalledOnce();
  });
  it('rejects unknown, repeated, and malformed Playwright overrides before launch', async () => {
    for (const args of [
      ['--live', '--allow-remote-content', '--headed'],
      ['--live', '--allow-remote-content', '--grep', 'one', '-g', 'two'],
      ['--live', '--allow-remote-content', '--grep', '--config=unsafe'],
      ['--live', '--allow-remote-content', '--grep', 'live Gemini'],
      ['--live', '--allow-remote-content', '--grep', '.*'],
      ['--live', '--live', '--allow-remote-content'],
    ]) {
      const launch = vi.fn();
      const lines: string[] = [];
      expect(
        await runLiveBrowserEvaluation(
          args,
          { GEMINI_API_KEY: 'must-not-leak' },
          launch as never,
          (line) => lines.push(line),
        ),
      ).toBe(2);
      expect(launch).not.toHaveBeenCalled();
      expect(lines).toEqual([
        JSON.stringify({
          status: 'skipped',
          classification: 'invalid-playwright-override',
        }),
      ]);
    }
  });
  it('requires exactly one known full test title', () => {
    expect(
      parseLiveBrowserEvaluationArguments(['--live', '--allow-remote-content']),
    ).toBeNull();
    expect(
      parseLiveBrowserEvaluationArguments([
        '--live',
        '--allow-remote-content',
        '-g',
        LIVE_BROWSER_EVALUATION_TEST_TITLES[1],
      ]),
    ).toEqual({
      playwrightArgs: [
        '-g',
        exactLiveBrowserEvaluationTitlePattern(
          LIVE_BROWSER_EVALUATION_TEST_TITLES[1],
        ),
      ],
    });
  });
  it('uses an escaped title suffix and list-verifies exact selection', () => {
    const pattern = exactLiveBrowserEvaluationTitlePattern('live (one).*');
    expect(pattern).toBe('live \\(one\\)\\.\\*$');
    expect(new RegExp(pattern).test('live xoneZZ')).toBe(false);
    expect(new RegExp(pattern).test('qualified › live (one).*')).toBe(true);
    expect(
      listsExactlyOneLiveBrowserEvaluation(
        JSON.stringify({
          suites: [{ specs: [{ title: 'live (one).*' }] }],
        }),
        'live (one).*',
      ),
    ).toBe(true);
    expect(
      listsExactlyOneLiveBrowserEvaluation(
        JSON.stringify({
          suites: [
            {
              specs: [
                { title: 'prefix live (one).*' },
                { title: 'live (one).*' },
              ],
            },
          ],
        }),
        'live (one).*',
      ),
    ).toBe(false);
  });
  it('provider-free discovery selects exactly one current allowlisted spec', async () => {
    const expectedTitle = LIVE_BROWSER_EVALUATION_TEST_TITLES[2];
    const admission = await createLiveBrowserEvaluationAdmission(expectedTitle);
    const result = await runPlaywrightListWithAdmission(
      admission.fileDescriptor,
      expectedTitle,
    );
    await admission.dispose();
    expect(result.code).toBe(0);
    expect(listsExactlyOneLiveBrowserEvaluation(result.stdout, expectedTitle)).toBe(
      true,
    );
  });
  it('consumes config admission once and fails closed on a second load', async () => {
    const expectedTitle = LIVE_BROWSER_EVALUATION_TEST_TITLES[1];
    const admission = await createLiveBrowserEvaluationAdmission(expectedTitle);
    try {
      const first = await runPlaywrightListWithAdmission(
        admission.fileDescriptor,
        expectedTitle,
      );
      expect(first.code).toBe(0);
      expect(
        listsExactlyOneLiveBrowserEvaluation(first.stdout, expectedTitle),
      ).toBe(true);
      expect(first.stdout).toContain('liveBrowserEvaluationAdmission');

      const second = await runPlaywrightListWithAdmission(
        admission.fileDescriptor,
        expectedTitle,
      );
      expect(second.code).not.toBe(0);
      expect(second.stderr).toContain('scripts/agent-run-live-browser-eval.ts');
      expect(
        listsExactlyOneLiveBrowserEvaluation(second.stdout, expectedTitle),
      ).toBe(false);
    } finally {
      await admission.dispose();
    }
  });
  it('collects zero tests and names the wrapper without an admission', async () => {
    await expect(
      execFileAsync(
        process.execPath,
        [
          './node_modules/@playwright/test/cli.js',
          'test',
          '--config=playwright.agent-live.config.ts',
        ],
        {
          cwd: process.cwd(),
          env: (() => {
            const providerFreeEnvironment = { ...process.env };
            delete providerFreeEnvironment.GEMINI_API_KEY;
            delete providerFreeEnvironment.GOOGLE_API_KEY;
            return providerFreeEnvironment;
          })(),
        },
      ),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('scripts/agent-run-live-browser-eval.ts'),
    });
  });
  it('preserves exact admission metadata through a provider-free worker reload', async () => {
    const admission = await createLiveBrowserEvaluationAdmission(
      LIVE_BROWSER_EVALUATION_METADATA_PROBE_TITLE,
    );
    try {
      const result = await runPlaywrightWorkerWithAdmission(
        admission.fileDescriptor,
        LIVE_BROWSER_EVALUATION_METADATA_PROBE_TITLE,
      );
      expect(result.code).toBe(0);
      expect(result.stderr).not.toContain('Live browser evaluation was not admitted');
      expect(result.stdout).toContain(
        LIVE_BROWSER_EVALUATION_METADATA_PROBE_TITLE,
      );
    } finally {
      await admission.dispose();
    }
  });
  it('refuses a failed provider-free selection before any live launch', async () => {
    const launch = vi.fn();
    const lines: string[] = [];
    expect(
      await runLiveBrowserEvaluation(
        [
          '--live',
          '--allow-remote-content',
          '--grep',
          LIVE_BROWSER_EVALUATION_TEST_TITLES[0],
        ],
        { GEMINI_API_KEY: 'not-printed' },
        launch as never,
        (line) => lines.push(line),
        async () => false,
      ),
    ).toBe(2);
    expect(launch).not.toHaveBeenCalled();
    expect(lines).toEqual([
      JSON.stringify({ status: 'skipped', classification: 'test-selection-invalid' }),
    ]);
  });
  it('scrubs provider keys from discovery and restores them only for admitted live launch', async () => {
    const listOutput = JSON.stringify({
      suites: [{ specs: [{ title: LIVE_BROWSER_EVALUATION_TEST_TITLES[0] }] }],
    });
    const listed = {
      once: vi.fn((event: string, listener: (value?: number) => void) => {
        if (event === 'close') listener(0);
        return listed;
      }),
      stdout: {
        on: vi.fn((event: string, listener: (value: string) => void) => {
          if (event === 'data') listener(listOutput);
          return undefined;
        }),
      },
    };
    const executed = {
      once: vi.fn((event: string, listener: (value?: number) => void) => {
        if (event === 'exit') listener(0);
        return executed;
      }),
    };
    const launch = vi.fn()
      .mockImplementationOnce(() => listed)
      .mockImplementationOnce(() => executed);
    const disposeDiscovery = vi.fn(async () => undefined);
    const disposeExecution = vi.fn(async () => undefined);
    const createAdmission = vi
      .fn()
      .mockResolvedValueOnce({
        dispose: disposeDiscovery,
        fileDescriptor: 44,
      })
      .mockResolvedValueOnce({
        dispose: disposeExecution,
        fileDescriptor: 45,
      });
    const operatorEnvironment = {
      GEMINI_API_KEY: 'gemini-sentinel',
      GOOGLE_API_KEY: 'google-sentinel',
    };
    expect(
      await runLiveBrowserEvaluation(
        [
          '--live',
          '--allow-remote-content',
          '--grep',
          LIVE_BROWSER_EVALUATION_TEST_TITLES[0],
        ],
        operatorEnvironment,
        launch as never,
        undefined,
        undefined,
        createAdmission,
      ),
    ).toBe(0);
    const discoveryEnvironment = launch.mock.calls[0]![2].env as NodeJS.ProcessEnv;
    const liveEnvironment = launch.mock.calls[1]![2].env as NodeJS.ProcessEnv;
    expect(discoveryEnvironment.GEMINI_API_KEY).toBeUndefined();
    expect(discoveryEnvironment.GOOGLE_API_KEY).toBeUndefined();
    expect(
      discoveryEnvironment[
        LIVE_BROWSER_EVALUATION_COMPANION_LEGACY_BRIDGE
      ],
    ).toBeUndefined();
    expect(liveEnvironment).toMatchObject({
      GEMINI_API_KEY: 'gemini-sentinel',
      GOOGLE_API_KEY: 'google-sentinel',
      [LIVE_BROWSER_EVALUATION_COMPANION_LEGACY_BRIDGE]: '1',
    });
    expect(operatorEnvironment).toEqual({
      GEMINI_API_KEY: 'gemini-sentinel',
      GOOGLE_API_KEY: 'google-sentinel',
    });
    expect(launch.mock.calls[0]![2].stdio).toEqual([
      'ignore',
      'pipe',
      'pipe',
      44,
    ]);
    expect(launch.mock.calls[1]![2].stdio).toEqual([
      'inherit',
      'inherit',
      'inherit',
      45,
    ]);
    expect(createAdmission).toHaveBeenCalledTimes(2);
    expect(disposeDiscovery).toHaveBeenCalledOnce();
    expect(disposeExecution).toHaveBeenCalledOnce();
  });
  it('disposes discovery admission without creating live admission when the key is absent', async () => {
    const listOutput = JSON.stringify({
      suites: [{ specs: [{ title: LIVE_BROWSER_EVALUATION_TEST_TITLES[0] }] }],
    });
    const listed = {
      once: vi.fn((event: string, listener: (value?: number) => void) => {
        if (event === 'close') listener(0);
        return listed;
      }),
      stdout: {
        on: vi.fn((event: string, listener: (value: string) => void) => {
          if (event === 'data') listener(listOutput);
          return undefined;
        }),
      },
    };
    const launch = vi.fn(() => listed);
    const dispose = vi.fn(async () => undefined);
    const createAdmission = vi.fn(async () => ({
      dispose,
      fileDescriptor: 46,
    }));
    const lines: string[] = [];

    expect(
      await runLiveBrowserEvaluation(
        [
          '--live',
          '--allow-remote-content',
          '--grep',
          LIVE_BROWSER_EVALUATION_TEST_TITLES[0],
        ],
        {},
        launch as never,
        (line) => lines.push(line),
        undefined,
        createAdmission,
      ),
    ).toBe(2);
    expect(lines).toEqual([
      JSON.stringify({
        status: 'skipped',
        classification: 'provider-key-unavailable',
      }),
    ]);
    expect(launch).toHaveBeenCalledOnce();
    expect(createAdmission).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
  });
  it('disposes live admission when the Playwright spawn throws', async () => {
    const dispose = vi.fn(async () => undefined);
    const createAdmission = vi.fn(async () => ({
      dispose,
      fileDescriptor: 47,
    }));
    const launch = vi.fn(() => {
      throw new Error('spawn failed');
    });

    expect(
      await runLiveBrowserEvaluation(
        [
          '--live',
          '--allow-remote-content',
          '--grep',
          LIVE_BROWSER_EVALUATION_TEST_TITLES[0],
        ],
        { GEMINI_API_KEY: 'not-printed' },
        launch as never,
        undefined,
        async () => true,
        createAdmission,
      ),
    ).toBe(1);
    expect(dispose).toHaveBeenCalledOnce();
  });
  it('uses a direct entry seam rather than ambient VITEST suppression', () => {
    const moduleUrl = new URL('./agent-run-live-browser-eval.ts', import.meta.url)
      .href;
    expect(
      isDirectLiveBrowserEvaluationEntry(
        'scripts/agent-run-live-browser-eval.ts',
        moduleUrl,
      ),
    ).toBe(true);
    expect(isDirectLiveBrowserEvaluationEntry('vitest', moduleUrl)).toBe(false);
    expect(
      isDirectLiveBrowserEvaluationEntry(
        'node_modules/vite-node/vite-node.mjs',
        moduleUrl,
      ),
    ).toBe(true);
  });
  it('runs the explicit command seam even when VITEST is set', async () => {
    const lines: string[] = [];
    const priorExitCode = process.exitCode;
    try {
      expect(
        await mainLiveBrowserEvaluation(
          ['--live'],
          { VITEST: '1' },
          vi.fn() as never,
          (line) => lines.push(line),
        ),
      ).toBe(2);
      expect(lines).toEqual([
        JSON.stringify({
          status: 'skipped',
          classification: 'invalid-playwright-override',
        }),
      ]);
    } finally {
      process.exitCode = priorExitCode;
    }
  });
  it('does not silently succeed for a direct npm command when VITEST is set', async () => {
    const command = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const sanitizedEnv = { ...process.env, VITEST: '1' };
    delete sanitizedEnv.GEMINI_API_KEY;
    delete sanitizedEnv.GOOGLE_API_KEY;
    await expect(
      execFileAsync(
        command,
        [
          'run',
          'automation:agent-gemini-browser-eval',
          '--',
          '--live',
          '--allow-remote-content',
          '--grep',
          LIVE_BROWSER_EVALUATION_TEST_TITLES[1],
        ],
        {
          cwd: process.cwd(),
          env: sanitizedEnv,
        },
      ),
    ).rejects.toMatchObject({
      code: 2,
      stdout: expect.stringContaining('provider-key-unavailable'),
    });
  });
  it('keeps the billed config artifact-free and admission wiring source explicit', () => {
    const config = readFileSync(
      new URL('../playwright.agent-live.config.ts', import.meta.url),
      'utf8',
    );
    const wrapper = readFileSync(
      new URL('./agent-run-live-browser-eval.ts', import.meta.url),
      'utf8',
    );
    const spec = readFileSync(
      new URL('../tests/e2e/agent-run.live-gemini.spec.ts', import.meta.url),
      'utf8',
    );
    const packageSource = readFileSync(
      new URL('../package.json', import.meta.url),
      'utf8',
    );
    const companion = readFileSync(
      new URL('./local-ai-companion-plugin.ts', import.meta.url),
      'utf8',
    );
    const retiredAmbientMarker =
      ['GIMPSHOP', 'AGENT', 'LIVE', 'BROWSER', 'EVAL'].join('_');
    for (const source of [config, spec, packageSource]) {
      expect(source).not.toContain(retiredAmbientMarker);
    }
    expect(wrapper.match(new RegExp(retiredAmbientMarker, 'gu'))).toHaveLength(
      1,
    );
    expect(companion.match(new RegExp(retiredAmbientMarker, 'gu'))).toHaveLength(
      1,
    );
    expect(wrapper).toContain('execution-child-only legacy bridge');
    expect(companion).toContain('wrapper-scoped bridge');
    expect(config).toMatch(/screenshot:\s*["']off["']/u);
    expect(config).toMatch(/preserveOutput:\s*["']never["']/u);
    expect(config).toMatch(/serviceWorkers:\s*["']block["']/u);
    expect(config).toMatch(/trace:\s*["']off["']/u);
    expect(config).toMatch(/video:\s*["']off["']/u);
    expect(config).toMatch(
      /consumeLiveBrowserEvaluationAdmissionTitle\(3\)/u,
    );
    expect(config).toContain("typeof process.send === 'function'");
    expect(config).toContain('liveBrowserEvaluationAdmission');
    expect(wrapper).toContain('createLiveBrowserEvaluationAdmission');
    expect(wrapper).toMatch(
      /stdio:\s*\['inherit', 'inherit', 'inherit', fileDescriptor\]/u,
    );
    expect(spec).toMatch(
      /testInfo\.config\.metadata\.liveBrowserEvaluationAdmission/u,
    );
    expect(spec).toMatch(/title:\s*testInfo\.title,\s*version:\s*1/u);
    expect(packageSource).toContain(
      '"test:e2e:agent-run:live": "vite-node scripts/agent-run-live-browser-eval.ts"',
    );
    expect(spec.search(/context\.route\(["']\*\*\/\*["']/u)).toBeLessThan(
      spec.search(/await page\.goto\(["']\/["']\)/u),
    );
    expect(spec).toMatch(
      /const LIVE_EVALUATION_ORIGIN = ["']http:\/\/127\.0\.0\.1:4197["']/u,
    );
    expect(spec).toContain('url.origin !== LIVE_EVALUATION_ORIGIN');
    expect(spec).toMatch(
      /const LIVE_EVALUATION_WEBSOCKET_ORIGIN = ["']ws:\/\/127\.0\.0\.1:4197["']/u,
    );
    expect(spec).toContain(
      '(url) => url.origin !== LIVE_EVALUATION_WEBSOCKET_ORIGIN',
    );
    expect(spec).toContain('ws.close()');
    expect(spec).not.toContain('connectToServer');
    expect(spec).toMatch(/["']x-gimpshop-agent-eval-scenario["']/u);
    expect(spec).toContain('upstreamGeminiRequestsMax: 2');
  });
});
