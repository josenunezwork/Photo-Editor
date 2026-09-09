import { chromium, type Browser, type LaunchOptions } from '@playwright/test';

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
