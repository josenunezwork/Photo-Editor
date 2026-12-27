import { useLayoutEffect, useRef, useState } from 'react';
import { writeAskPhotoConversation } from '@/lib/library/askPhotoConversations';
import type { AskMessage } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { restoreAskPhotoMessages } from '@/ui/automation/agentRun/creative/partner/host/askDocumentConversations';

/** Keeps what was said about a project's photo on this device, and brings it back with the photo. True when it could not be kept. */
export function useAskPhotoConversationStore(
  key: string | null, messages: readonly AskMessage[], projectThreadVisible: boolean, restore: (messages: readonly AskMessage[]) => void,
): boolean {
  const [failed, setFailed] = useState(false);
  const shown = useRef(false);
  const previousKey = useRef(key);
  useLayoutEffect(() => {
    const changed = previousKey.current !== key;
    previousKey.current = key;
    if (changed && key && messages.length === 0) {
      const restored = restoreAskPhotoMessages(key);
      if (restored.length) { restore(restored); return; }
    }
    if (projectThreadVisible) return;
    const now = key ? !writeAskPhotoConversation(key, messages) : false;
    // Set only when it changes. While an update of `messages` waits its turn, React gives every render a new list; setting
    // the same value here would render again at once, the waiting update would never get its turn, and Ask would stop working.
    if (now !== shown.current) { shown.current = now; setFailed(now); }
  }, [messages, key, projectThreadVisible, restore]);
  return failed;
}
