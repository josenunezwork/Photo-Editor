import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import baseline from '../../playwright.agent.config';

const port = 4203;
const root = fileURLToPath(new URL('../..', import.meta.url));
export default defineConfig({
  ...baseline,
  testDir: '.',
  outputDir: '/private/tmp/cp10-evidence/runner',
  use: { ...baseline.use, baseURL: `http://127.0.0.1:${port}` },
  webServer: {
    ...baseline.webServer,
    command: `npm run dev -- --host 127.0.0.1 --port ${port} --strictPort`,
    cwd: root,
    url: `http://127.0.0.1:${port}`,
  },
});
