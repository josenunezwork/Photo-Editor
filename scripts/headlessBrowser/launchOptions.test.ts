import { describe, expect, it } from 'vitest';
import { gpuBrowserEnabled, headlessLaunchOptions } from './launchOptions.mjs';

describe('headlessLaunchOptions', () => {
  it('uses full Chromium and Metal on darwin', () => {
    expect(headlessLaunchOptions({ args: ['--a'], platform: 'darwin', env: {} }))
      .toEqual({ headless: true, channel: 'chromium', args: ['--a', '--use-angle=metal'] });
  });
  it('falls back to SwiftShader when GIMPSHOP_BROWSER_GPU=0, keeping the caller channel', () => {
    expect(headlessLaunchOptions({ channel: 'chromium', platform: 'darwin', env: { GIMPSHOP_BROWSER_GPU: '0' } }))
      .toEqual({ headless: true, channel: 'chromium', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    expect(headlessLaunchOptions({ platform: 'darwin', env: { GIMPSHOP_BROWSER_GPU: '0' } }).channel).toBeUndefined();
  });
  it('leaves other platforms unchanged', () => {
    expect(gpuBrowserEnabled({}, 'linux')).toBe(false);
    expect(headlessLaunchOptions({ args: ['--a'], platform: 'linux', env: {} })).toEqual({ headless: true, args: ['--a'] });
  });
});
