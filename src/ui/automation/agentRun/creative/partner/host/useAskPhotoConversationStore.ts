import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isAskPhotoConversationLoaded, loadAskPhotoConversation, writeAskPhotoConversation } from '@/lib/library/askPhotoConversations';
import type { AskMessage } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { restoreAskPhotoMessages } from '@/ui/automation/agentRun/creative/partner/host/askDocumentConversations';

/** The photo's conversation row: `key` is null until its stored words are in this window, and stays null when they cannot be read. */
export interface AskPhotoConversationRow { readonly key: string | null; readonly reading: string | null; readonly unreadable: boolean }

export function useAskPhotoConversationRow(storageKey: string | null): AskPhotoConversationRow {
  const [read, setRead] = useState<{ readonly key: string; readonly ok: boolean } | null>(null);
  const isLoaded = storageKey !== null && isAskPhotoConversationLoaded(storageKey);
  useEffect(() => {
    if (!storageKey || isLoaded) return;
    let live = true;
    void loadAskPhotoConversation(storageKey).then(ok => { if (live) setRead({ key: storageKey, ok }); });
    return () => { live = false; };
  }, [storageKey, isLoaded]);
  const unreadable = read !== null && read.key === storageKey && !read.ok;
  return { key: isLoaded ? storageKey : null, reading: isLoaded || unreadable ? null : storageKey, unreadable };
}

/** Keeps what was said about a project's photo on this device, and brings it back with the photo. True when it could not be kept. */
export function useAskPhotoConversationStore(
  { key, reading, unreadable }: AskPhotoConversationRow, messages: readonly AskMessage[], projectThreadVisible: boolean, restore: (messages: readonly AskMessage[]) => void,
): boolean {
  const [failed, setFailed] = useState(false);
  const previousKey = useRef(key);
  const shownKeys = useRef(new Set([key]));
  const latest = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    const changed = previousKey.current !== key;
    previousKey.current = key;
    // A key that went away and came back has its words on the screen already.
    const isOnScreen = shownKeys.current.has(key) && messages.length > 0;
    shownKeys.current.add(key);
    if (changed && key && !isOnScreen) {
      const restored = restoreAskPhotoMessages(key);
      if (restored.length) {
        // Words said while the row was being read come after it, under ids of their own.
        restore([...restored, ...messages.map(message => ({ ...message, id: `${message.id}-${restored.length}` }))]);
        return;
      }
    }
    if (projectThreadVisible) return;
    const turn = latest.current = Symbol('write');
    if (!key) { setFailed(false); return; }
    void writeAskPhotoConversation(key, messages).then(ok => { if (latest.current === turn) setFailed(!ok); });
  }, [messages, key, projectThreadVisible, restore]);
  const unwritten = useRef<(() => void) | null>(null);
  unwritten.current = reading && messages.length && !projectThreadVisible ? () => { void writeAskPhotoConversation(reading, messages); } : null;
  // Ask can close before the row is read: what was said meanwhile joins it.
  useEffect(() => () => { latest.current = null; unwritten.current?.(); }, []);
  return failed || unreadable;
}
