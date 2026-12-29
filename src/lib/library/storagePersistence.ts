/**
 * Asking the browser to keep this origin's storage. Imports the shared writer alone: the library store loads it at
 * start, and reaching `storageUsage` from there makes the built chunks wait on each other and the page stay blank.
 */
import { storeText } from '@/lib/platform/storedList';

/**
 * Whether this origin's storage is persistent (`navigator.storage.persisted()`),
 * or `null` when the API is unavailable — never throwing and feature-detected. `false` means the browser may
 * evict the Library to reclaim space, which is what the surfaces must say.
 */
export async function browserStoragePersisted(): Promise<boolean | null> {
  if (typeof navigator === 'undefined') {
    return null;
  }

  const storage = navigator.storage;
  if (!storage || typeof storage.persisted !== 'function') {
    return null;
  }

  try {
    return await storage.persisted();
  } catch {
    return null;
  }
}

/**
 * Asks the browser to keep this origin's storage. MUST be called only after a
 * person acts (the hub's button, or a save): Firefox raises a permission prompt,
 * and a prompt on hub load would be worse than the sentence this fixes. Returns `false` (never
 * throws) when unsupported or refused.
 */
export async function requestBrowserStoragePersistence(): Promise<boolean> {
  if (typeof navigator === 'undefined') {
    return false;
  }

  const storage = navigator.storage;
  if (!storage || typeof storage.persist !== 'function') {
    return false;
  }

  if (browserPromptsForPersistence()) rememberPersistencePrompt();
  try {
    return await storage.persist();
  } catch {
    return false;
  }
}

const PERSISTENCE_PROMPTED_KEY = 'gimpshop-storage-persistence-prompted';
let askedSincePageLoad = false;
const grantListeners = new Set<() => void>();

/** Chromium and Safari decide without asking the person, and may say yes later; Firefox shows a prompt. */
function browserPromptsForPersistence(): boolean {
  return !/AppleWebKit\//.test(navigator.userAgent ?? '');
}

function rememberPersistencePrompt(): boolean {
  return storeText(PERSISTENCE_PROMPTED_KEY, '1', true);
}

function persistencePromptSpent(): boolean {
  try {
    return localStorage.getItem(PERSISTENCE_PROMPTED_KEY) !== null;
  } catch {
    return true;
  }
}

/**
 * Called after a person's project or photo is stored. The first such save of a page asks the browser
 * to keep this origin's storage; a browser that prompts is asked once ever, the hub's own button
 * included. Returns at once and never throws: the save is already done and does not depend on the answer.
 */
export function askToKeepProjectsAfterSave(): void {
  // Sync, a watched folder or a resumed job can save before anyone has touched the page.
  if (askedSincePageLoad || typeof navigator === 'undefined' || navigator.userActivation?.hasBeenActive === false) return;
  askedSincePageLoad = true;
  void (async () => {
    if (await browserStoragePersisted() !== false) return;
    // Without a record that it asked, a prompting browser could be asked again on every visit.
    if (browserPromptsForPersistence() && (persistencePromptSpent() || !rememberPersistencePrompt())) return;
    if (await requestBrowserStoragePersistence()) grantListeners.forEach((listener) => listener());
  })().catch(() => undefined);
}

/** Runs `listener` when {@link askToKeepProjectsAfterSave} is granted. Returns the unsubscribe. */
export function onProjectsKeptAfterSave(listener: () => void): () => void {
  grantListeners.add(listener);
  return () => { grantListeners.delete(listener); };
}

export function resetKeepProjectsAskForTests(): void {
  askedSincePageLoad = false;
  grantListeners.clear();
}
