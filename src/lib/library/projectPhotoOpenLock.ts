import { anotherProjectTabDetected } from '@/lib/library/libraryNotifications';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';

export type ProjectPhotoWriteRefusal = 'open-in-other-tab' | 'peer-tab' | 'editor-busy';

const presence = new Map<string, () => void>();
const openName = (key: string) => `${scopedResourceName(PROCESS_RESOURCE_NAMES.projectPhotoOpen)}:${key}`;
const writeName = (key: string) => `${scopedResourceName(PROCESS_RESOURCE_NAMES.projectPhotoWrite)}:${key}`;
export const projectPhotoLockKey = (projectId: string, refId: string) => JSON.stringify([projectId, refId]);

export function syncOpenProjectPhotoLocks(keys: ReadonlySet<string>): void {
  const locks = globalThis.navigator?.locks;
  if (!locks) return;
  for (const [key, release] of presence) {
    if (keys.has(key)) continue;
    presence.delete(key);
    release();
  }
  for (const key of keys) {
    if (presence.has(key)) continue;
    let release!: () => void;
    const untilClosed = new Promise<void>(resolve => { release = resolve; });
    presence.set(key, release);
    // Register presence behind the same gate writers hold through commit. A
    // writer can distinguish remote holders without dropping its own shared lock.
    void locks.request(writeName(key), async () => {
      if (presence.get(key) !== release) return;
      await new Promise<void>((granted, reject) => {
        void locks.request(openName(key), { mode: 'shared' }, () => {
          granted();
          return untilClosed;
        }).catch(reject);
      });
    }).catch(() => {
      if (presence.get(key) === release) presence.delete(key);
    });
  }
}

export async function withProjectPhotoWrite<T>(projectId: string, refId: string, run: () => Promise<T>): Promise<T | ProjectPhotoWriteRefusal> {
  const locks = globalThis.navigator?.locks;
  if (!locks) return await anotherProjectTabDetected() ? 'peer-tab' : run();
  const key = projectPhotoLockKey(projectId, refId);
  const name = openName(key);
  return locks.request(writeName(key), { ifAvailable: true }, async lock => {
    if (!lock) return 'editor-busy';
    const { held } = await locks.query();
    const clientId = held?.find(entry => entry.name === lock.name)?.clientId;
    if (held?.some(entry => entry.name === name && (!clientId || entry.clientId !== clientId))) return 'open-in-other-tab';
    return run();
  });
}
