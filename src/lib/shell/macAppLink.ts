/** Where the browser points people for the Mac app; when a direct download exists, only this constant changes. */
export const MAC_APP_URL = 'https://github.com/josenunezwork/Photo-Editor/blob/main/desktop/README.md#build-and-run-locally';

export interface MacBrowserNavigator {
  readonly userAgent?: string;
  readonly platform?: string;
  readonly maxTouchPoints?: number;
  readonly userAgentData?: Readonly<{ platform?: string; mobile?: boolean }>;
}

const MOBILE_UA = /\b(?:iphone|ipad|ipod|android|mobile|windows phone)\b/iu;
const MAC_PLATFORM = /\b(?:mac|macos|macintel|macarm|macppc|mac68k|macintosh)\b/iu;

/**
 * True only in a browser running on a Mac computer (never Windows, Linux, iPhone, iPad, or Android).
 * iPadOS Safari reports `MacIntel` with `maxTouchPoints > 1`, so multi-touch devices are excluded.
 */
export function isMacComputerBrowser(
  nav: MacBrowserNavigator | null = typeof navigator !== 'undefined' ? (navigator as MacBrowserNavigator) : null,
): boolean {
  if (!nav) return false;
  if (nav.userAgentData) {
    if (nav.userAgentData.mobile === true) return false;
    const uadPlatform = nav.userAgentData.platform?.trim() ?? '';
    if (uadPlatform.length > 0) return MAC_PLATFORM.test(uadPlatform);
  }
  const ua = nav.userAgent ?? '';
  if (MOBILE_UA.test(ua)) return false;
  const platform = nav.platform ?? '';
  const looksMac = MAC_PLATFORM.test(platform) || /\bmacintosh\b/iu.test(ua);
  if (!looksMac) return false;
  if ((nav.maxTouchPoints ?? 0) > 1) return false;
  return true;
}
