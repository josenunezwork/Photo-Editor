/** Whether a photo may be looked at before a tool asks for it (`photoHeadStart.ts`). On until the person turns it off. */
const KEY = 'gimpshop.prepareWhileIdle.v1';

export function headStartAllowed(): boolean {
  try { return localStorage.getItem(KEY) !== '0'; } catch { return true; }
}

export function allowHeadStart(allowed: boolean): void {
  try { if (allowed) localStorage.removeItem(KEY); else localStorage.setItem(KEY, '0'); } catch { /* it stays as it was */ }
}
