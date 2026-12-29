/**
 * Whether a photo may be looked at before a tool asks for it (`photoHeadStart.ts`). On until the person turns it off.
 * Preferences writes it: a worker reads this file and has no room for the writer.
 */
export const HEAD_START_KEY = 'gimpshop.prepareWhileIdle.v1';

export function headStartAllowed(): boolean {
  try { return localStorage.getItem(HEAD_START_KEY) !== '0'; } catch { return true; }
}
