import { defineConfig } from '@playwright/test';

const port = 4193;

export default defineConfig({
  expect: { timeout: 15_000 },
  fullyParallel: false,
  outputDir: 'test-results/agent-run',
  projects: [
    {
      name: 'chromium-agent-run',
      testMatch:
        /(?:agent-run|reviewed-procedure-v2|reviewed-procedure-v3|agent-run-evidence-ladder)\.browser\.spec\.ts$/,
      use: { viewport: { height: 1000, width: 1440 } },
    },
  ],
  reporter: 'list',
  retries: 0,
  testDir: './tests/e2e',
  timeout: 120_000,
  use: {
    baseURL: `http://127.0.0.1:${port.toString()}`,
    browserName: 'chromium',
    channel: 'chromium',
    launchOptions: { args: ['--enable-webgl', '--ignore-gpu-blocklist'] },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    // The POSIX `VAR=1 cmd` prefix this used to carry is shell syntax cmd.exe
    // does not understand, so the agent server could not start natively on
    // Windows — the one suite the only dev machine could never run. Playwright's
    // first-class `env` is shell-agnostic and merges over process.env, while the
    // args after `--` still forward through npm to vite.
    command: `npm run dev -- --host 127.0.0.1 --port ${port.toString()} --strictPort`,
    env: {
      GIMPSHOP_LOCAL_AI: '1',
      GIMPSHOP_AGENT_RUNS: '1',
      // IMP19 H: mount the MCP companion endpoint + external-command inbox so
      // the mcp-inbox spec can exercise the panel flow. Additive for the rest
      // of the suite: with no MCP submissions the inbox poll returns an empty
      // snapshot and renders nothing.
      GIMPSHOP_MCP: '1',
    },
    reuseExistingServer: false,
    timeout: 120_000,
    url: `http://127.0.0.1:${port.toString()}`,
  },
  workers: 1,
});
