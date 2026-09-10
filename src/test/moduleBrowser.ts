import { chromium, type Browser, type LaunchOptions } from '@playwright/test';

import { startModuleBrowserServer } from './moduleBrowserServer';

type ModuleBrowserOptions = Omit<LaunchOptions, 'headless' | 'channel'> & {
  /** An explicit, documented per-file exception; never an automatic retry. */
  backend?: 'chromium' | 'shell';
};

/** Opt in to Chromium's native headless renderer without changing other launch sites.
 * A preserved shell oracle must request backend: 'shell' and record its counterexample
 * in the governing spec. Keep all caller-specific WebGL and memory-inspection flags.
 */
export function launchModuleBrowser({ backend = 'chromium', ...options }: ModuleBrowserOptions = {}): Promise<Browser> {
  return chromium.launch({
    ...options,
    headless: true,
    ...(backend === 'chromium' ? { channel: 'chromium' } : {}),
  });
}

/** Own acquisition and teardown together, including a rejected browser launch. */
export async function startModuleBrowser(options: ModuleBrowserOptions = {}): Promise<{
  browser: Browser;
  url: string;
  close: () => Promise<void>;
}> {
  const { server, url } = await startModuleBrowserServer();
  let browser: Browser;
  try {
    browser = await launchModuleBrowser(options);
  } catch (error) {
    try {
      await server.close();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Module-browser launch and server cleanup both failed.');
    }
    throw error;
  }
  return {
    browser,
    url,
    async close() {
      try {
        await browser.close();
      } finally {
        await server.close();
      }
    },
  };
}
