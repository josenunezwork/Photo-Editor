import { getPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';

/** Where the browser points people for the Mac app; when a direct download exists, only this constant changes. */
export const MAC_APP_URL = 'https://github.com/josenunezwork/Photo-Editor/blob/main/desktop/README.md#build-and-run-locally';

/**
 * Browser-only refusal gate: inactive in the Mac app (`programBox !== null`) and in agentic browser builds
 * (`__AGENTIC_PROVIDERS__ === true`) where the older BYO-key / local-engine road stays available.
 */
export function canRefuseInWebBrowser(
  host: Pick<PlatformHost, 'programBox'> = getPlatformHost(),
  agenticProviders: boolean = typeof __AGENTIC_PROVIDERS__ !== 'undefined' && __AGENTIC_PROVIDERS__,
): boolean {
  return host.programBox === null && !agenticProviders;
}

const MINIMAL_WASM_MODULE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);

/** True when this browser can run the simpler on-device cut-out (WebAssembly available and permitted). */
export function canRunBrowserSimplerCutout(): boolean {
  try {
    if (typeof WebAssembly !== 'object' || WebAssembly === null || typeof WebAssembly.instantiate !== 'function') return false;
    return typeof WebAssembly.validate !== 'function' || WebAssembly.validate(MINIMAL_WASM_MODULE);
  } catch {
    return false;
  }
}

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
