/**
 * Projects whose bringing back began and did not end, because the app was closed or the computer stopped. The next time the
 * same copy comes back whole, what was only started goes to Recently Deleted, so no half project stands beside a whole one.
 */
import { isRecord } from '@/lib/guards';

const KEY = 'gimpshop.safetyCopies.started.v1';

interface Started { readonly projectId: string; readonly copyId: string }

function read(): Started[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(stored) ? stored.filter((row): row is Started => isRecord(row) && typeof row.projectId === 'string' && typeof row.copyId === 'string') : [];
  } catch { return []; }
}
function write(rows: readonly Started[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(rows)); } catch { /* A half project then stays until the person deletes it. */ }
}

export const rememberStarted = (projectId: string, copyId: string): void => { write([...read().filter(row => row.projectId !== projectId), { projectId, copyId }]); };
export const forgetStarted = (projectIds: readonly string[]): void => { write(read().filter(row => !projectIds.includes(row.projectId))); };
export const startedFrom = (copyId: string): string[] => read().filter(row => row.copyId === copyId).map(row => row.projectId);
