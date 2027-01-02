import { afterEach, describe, expect, it, vi } from 'vitest';
import { canRunBrowserSimplerCutout, isMacComputerBrowser, MAC_APP_URL } from './macAppLink';

afterEach(() => { vi.unstubAllGlobals(); });

describe('macAppLink', () => {
  it('detects whether the browser can run the simpler cut-out via WebAssembly', () => {
    expect(canRunBrowserSimplerCutout()).toBe(true);
    vi.stubGlobal('WebAssembly', undefined);
    expect(canRunBrowserSimplerCutout()).toBe(false);
    vi.stubGlobal('WebAssembly', { instantiate: () => Promise.resolve(), validate: () => false });
    expect(canRunBrowserSimplerCutout()).toBe(false);
  });

  it('points MAC_APP_URL at the desktop README build and run section', () => {
    expect(MAC_APP_URL).toBe(
      'https://github.com/josenunezwork/Photo-Editor/blob/main/desktop/README.md#build-and-run-locally',
    );
  });

  it('recognizes Mac computer browsers only', () => {
    expect(isMacComputerBrowser({
      platform: 'MacIntel',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15',
      maxTouchPoints: 0,
    })).toBe(true);
    expect(isMacComputerBrowser({
      userAgentData: { platform: 'macOS', mobile: false },
      platform: 'MacIntel',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/136.0.0.0',
      maxTouchPoints: 0,
    })).toBe(true);
  });

  it('returns false on Windows, Linux, phones, iPad, and missing navigator', () => {
    expect(isMacComputerBrowser({
      userAgentData: { platform: 'Windows', mobile: false },
      platform: 'Win32',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/136.0.0.0',
      maxTouchPoints: 0,
    })).toBe(false);
    expect(isMacComputerBrowser({
      platform: 'Linux x86_64',
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/136.0',
      maxTouchPoints: 0,
    })).toBe(false);
    expect(isMacComputerBrowser({
      platform: 'iPhone',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148',
      maxTouchPoints: 5,
    })).toBe(false);
    expect(isMacComputerBrowser({
      platform: 'MacIntel',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15',
      maxTouchPoints: 5,
    })).toBe(false);
    expect(isMacComputerBrowser({
      userAgentData: { platform: 'Android', mobile: true },
      platform: 'Linux armv8l',
      userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile Safari/537.36',
      maxTouchPoints: 5,
    })).toBe(false);
    expect(isMacComputerBrowser(null)).toBe(false);
  });
});
