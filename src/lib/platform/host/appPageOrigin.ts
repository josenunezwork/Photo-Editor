import type { DESKTOP_APP_ORIGIN } from './desktopBridgeContract';

// The type keeps this equal to the contract's constant; importing the value would load the whole contract with it.
const APP_PAGE_ORIGIN: typeof DESKTOP_APP_ORIGIN = 'gimpshop://app';

/**
 * Whether `origin` is the Mac app's own page. An exact string test: outside the app a custom scheme's `URL.origin` is
 * "null", and every other address of the scheme must stay refused, as the engine itself refuses it.
 */
export function isAppPageOrigin(origin: string): boolean {
  return origin === APP_PAGE_ORIGIN;
}
