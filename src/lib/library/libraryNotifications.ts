import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';
import type { LibraryProject } from './types';

type LibraryChange =
  | { kind: 'project-changed' | 'looks-changed'; projectId: string }
  | { kind: 'photo-head-changed'; projectId: string; photoId: string }
  | { kind: 'look-results-changed' | 'job-changed'; jobId: string };

type Listener = (change: LibraryChange | null) => void;
const listeners = new Set<Listener>();
let channel: BroadcastChannel | null = null;
let answeringPresence = false;
const pendingPresence = new Set<() => void>();
const localProjectListeners = new Set<(project: LibraryProject, previous: LibraryProject) => void>();

export function subscribeLocalProjectWrites(listener: (project: LibraryProject, previous: LibraryProject) => void): () => void {
  localProjectListeners.add(listener);
  return () => { localProjectListeners.delete(listener); };
}

function openChannel(): BroadcastChannel | null {
  if (channel) return channel;
  try {
    const opened = new BroadcastChannel(scopedResourceName(PROCESS_RESOURCE_NAMES.libraryChanges));
    opened.onmessage = (event: MessageEvent<unknown>) => {
      if (channel !== opened) return;
      const kind = event.data && typeof event.data === 'object' && 'kind' in event.data ? event.data.kind : null;
      if (kind === 'presence-probe' && answeringPresence) {
        try { opened.postMessage({ kind: 'presence-present' }); } catch { /* A peer may time out. */ }
      } else if (kind === 'presence-present') {
        for (const answer of pendingPresence) answer();
      } else {
        const change = readChange(event.data);
        if (change) deliver(change);
      }
    };
    channel = opened;
  } catch { /* Visible tabs still refresh when peer discovery is unavailable. */ }
  return channel;
}

function closeUnusedChannel(): void {
  if (listeners.size || answeringPresence) return;
  const retired = channel;
  channel = null;
  try { retired?.close(); } catch { /* Browser teardown is best effort. */ }
}

export function startProjectTabPresence(): () => void {
  if (!globalThis.navigator?.locks && openChannel()) answeringPresence = true;
  return () => { answeringPresence = false; closeUnusedChannel(); };
}

export async function anotherProjectTabDetected(): Promise<boolean> {
  // Without Web Locks, preserve single-tab behavior unless a live peer answers.
  const peerChannel = answeringPresence && channel;
  if (!peerChannel) return false;
  return new Promise(resolve => {
    const finish = (present: boolean) => {
      clearTimeout(timer);
      pendingPresence.delete(answer);
      resolve(present);
    };
    const answer = () => finish(true);
    const timer = setTimeout(() => finish(false), 150);
    pendingPresence.add(answer);
    try { peerChannel.postMessage({ kind: 'presence-probe' }); }
    catch { finish(false); }
  });
}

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
    openChannel();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    document.removeEventListener('visibilitychange', becameVisible);
    closeUnusedChannel();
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

export function publishLibraryChangeOnCommit(tx: IDBTransaction, change: LibraryChange,
  project?: LibraryProject, previous?: LibraryProject): void {
  try {
    tx.addEventListener('complete', () => {
      if (project && previous) for (const listener of localProjectListeners) {
        try { listener(project, previous); } catch { /* The peer hint can still be sent. */ }
      }
      publishLibraryChange(change);
    }, { once: true });
  } catch { /* Optional peer hints cannot abort a stored write. */ }
}
