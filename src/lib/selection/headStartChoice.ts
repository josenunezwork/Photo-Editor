/** Whether a photo may be looked at before a tool asks for it (`photoHeadStart.ts`). On until the person turns it off. */
import { storeText } from '@/lib/platform/storedList';
const KEY = 'gimpshop.prepareWhileIdle.v1';

export function headStartAllowed(): boolean {
  try { return localStorage.getItem(KEY) !== '0'; } catch { return true; }
}

export function allowHeadStart(allowed: boolean): void {
  storeText(KEY, allowed ? null : '0');
}
