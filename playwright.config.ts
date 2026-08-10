import { defineConfig } from '@playwright/test';

const port = 4179;
const hostedPort = 4187;
const agentRunPort = 4193;

export default defineConfig({
  expect: {
    timeout: 10_000,
  },
  forbidOnly: Boolean(process.env.CI),
  fullyParallel: false,
  outputDir: 'test-results',
  projects: [
    {
      name: 'chromium-desktop',
      testMatch: /(?:automation-execution-gate|editor-canary|home-library|ux-intuitiveness)\.spec\.ts/,
      use: { viewport: { width: 1440, height: 1000 } },
    },
    {
      name: 'chromium-narrow',
      testMatch: /responsive-canary\.spec\.ts/,
      use: { viewport: { width: 720, height: 900 } },
    },
    {
      name: 'chromium-hosted',
      testMatch: /(?:hosted-access|hosted-projects-sync)\.spec\.ts/,
      use: {
        baseURL: `http://127.0.0.1:${hostedPort.toString()}`,
        viewport: { width: 1280, height: 900 },
      },
    },
    {
      // Agent Run is mocked at the loopback companion boundary. Keep its
      // local-development endpoints on a dedicated server so the ordinary
      // desktop project never gains this development-only surface.
      name: 'chromium-agent-run',
      testMatch: /(?:^|[\\/])agent-run.*\.browser\.spec\.ts$/,
      use: {
        baseURL: `http://127.0.0.1:${agentRunPort.toString()}`,
        viewport: { width: 1440, height: 1000 },
      },
    },
  ],
  reporter: process.env.CI
    ? [['line'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : 'list',
  retries: process.env.CI ? 1 : 0,
  testDir: './tests/e2e',
  timeout: 120_000,
  use: {
    baseURL: `http://127.0.0.1:${port.toString()}`,
    browserName: 'chromium',
    launchOptions: {
      args: ['--enable-webgl', '--ignore-gpu-blocklist'],
    },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: `npm run dev -- --host 127.0.0.1 --port ${port.toString()} --strictPort`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      url: `http://127.0.0.1:${port.toString()}`,
    },
    {
      // Keep the command a plain `npm run dev -- …` line: the POSIX `VAR=x cmd`
      // prefix this used to carry is shell syntax cmd.exe does not understand,
      // so the hosted server never started on Windows. Playwright's first-class
      // `env` is shell-agnostic and merges over process.env, and the args after
      // `--` still forward through npm to vite.
      command: `npm run dev -- --host 127.0.0.1 --port ${hostedPort.toString()} --strictPort`,
      env: {
        VITE_HOSTED_ACCESS_ENABLED: 'true',
        VITE_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co',
        VITE_SUPABASE_ANON_KEY: 'hosted-browser-test-public-key',
        VITE_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
        VITE_SUPPORT_EMAIL: 'support@example.com',
        VITE_PRIVACY_URL: 'https://example.com/privacy',
        VITE_TERMS_URL: 'https://example.com/terms',
      },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      url: `http://127.0.0.1:${hostedPort.toString()}`,
    },
    {
      command: `npm run dev -- --host 127.0.0.1 --port ${agentRunPort.toString()} --strictPort`,
      env: {
        GIMPSHOP_LOCAL_AI: '1',
        GIMPSHOP_AGENT_RUNS: '1',
      },
      reuseExistingServer: false,
      timeout: 120_000,
      url: `http://127.0.0.1:${agentRunPort.toString()}`,
    },
  ],
  workers: 1,
});
