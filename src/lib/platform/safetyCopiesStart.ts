/** Start-up reads only this: whether the person picked a folder for safety copies. Everything else loads when they did. */
const ON_KEY = 'gimpshop.safetyCopies.on';
const SETTLE_MS = 10_000;

export function rememberSafetyCopiesOn(on: boolean): void {
  try {
    if (on) localStorage.setItem(ON_KEY, '1');
    else localStorage.removeItem(ON_KEY);
  } catch { /* The Projects page starts them too. */ }
}

export function scheduleSafetyCopies(load: () => Promise<unknown>): void {
  try { if (!localStorage.getItem(ON_KEY)) return; } catch { return; }
  setTimeout(() => { void load().catch(() => undefined); }, SETTLE_MS);
}
