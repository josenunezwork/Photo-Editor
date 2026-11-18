import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';

type LibraryChange =
  | { kind: 'project-changed' | 'looks-changed'; projectId: string }
  | { kind: 'photo-head-changed'; projectId: string; photoId: string }
  | { kind: 'look-results-changed' | 'job-changed'; jobId: string };

type Listener = (change: LibraryChange | null) => void;
const listeners = new Set<Listener>();
let channel: BroadcastChannel | null = null;

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512;
}

function readChange(value: unknown): LibraryChange | null {
  if (!value || typeof value !== 'object') return null;
  const { kind, projectId, photoId, jobId } = value as Record<string, unknown>;
  switch (kind) {
    case 'project-changed':
    case 'looks-changed': return isId(projectId) ? { kind, projectId } : null;
    case 'photo-head-changed': return isId(projectId) && isId(photoId) ? { kind, projectId, photoId } : null;
    case 'look-results-changed':
    case 'job-changed': return isId(jobId) ? { kind, jobId } : null;
    default: return null;
  }
}

function deliver(change: LibraryChange | null): void {
  for (const listener of listeners) {
    try { listener(change); } catch { /* One view cannot prevent the others from refreshing. */ }
  }
}

function becameVisible(): void {
  if (document.visibilityState === 'visible') deliver(null);
}

/** A hint carries no state or authority. Each listener reads its own durable view. */
export function subscribeLibraryChanges(listener: Listener): () => void {
  if (!listeners.size) {
    document.addEventListener('visibilitychange', becameVisible);
    try {
      const opened = new BroadcastChannel(scopedResourceName(PROCESS_RESOURCE_NAMES.libraryChanges));
      opened.onmessage = (event: MessageEvent<unknown>) => {
        const change = readChange(event.data);
        if (channel === opened && change) deliver(change);
      };
      channel = opened;
    } catch { /* Visible tabs still refresh when peer discovery is unavailable. */ }
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    document.removeEventListener('visibilitychange', becameVisible);
    const retired = channel;
    channel = null;
    try { retired?.close(); } catch { /* Browser teardown is best effort. */ }
  };
}

export function publishLibraryChange(change: LibraryChange): void {
  const message = readChange(change);
  if (!message || typeof document === 'undefined') return;
  try {
    if (channel) channel.postMessage(message);
    else {
      const sender = new BroadcastChannel(scopedResourceName(PROCESS_RESOURCE_NAMES.libraryChanges));
      try { sender.postMessage(message); } finally { sender.close(); }
    }
  } catch { /* A missed hint cannot invalidate a committed write. */ }
}

export function publishLibraryChangeOnCommit(tx: IDBTransaction, change: LibraryChange): void {
  tx.addEventListener('complete', () => publishLibraryChange(change), { once: true });
}
