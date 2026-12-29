/** Start-up reads only this: whether the person picked a folder for safety copies. Everything else loads when they did. */
import { storeText } from '@/lib/platform/storedList';
const ON_KEY = 'gimpshop.safetyCopies.on';
const SETTLE_MS = 10_000;

export function rememberSafetyCopiesOn(on: boolean): void {
  storeText(ON_KEY, on ? '1' : null);
}

export function scheduleSafetyCopies(load: () => Promise<unknown>): void {
  try { if (!localStorage.getItem(ON_KEY)) return; } catch { return; }
  setTimeout(() => { void load().catch(() => undefined); }, SETTLE_MS);
}
