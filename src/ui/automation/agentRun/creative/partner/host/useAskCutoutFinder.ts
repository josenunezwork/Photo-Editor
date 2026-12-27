import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { useEditorStore } from '@/state/editorStore';
import { cancelAskAreaPendingRequest } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import {
  clearAskCutoutFinder,
  registerAskCutoutFinderRerun,
  scheduleWarmAskObjectFinder,
} from '@/ui/automation/agentRun/creative/partner/askCutoutFinderQuestion';
import type { AskMessage } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';

/**
 * Connects Ask's cut-out object finder to the live session:
 * - Warms the stored on-device model once in idle time when Ask opens with a photo.
 * - Re-runs the wish once when a person-initiated download finishes for the same photo.
 */
export function useAskCutoutFinder(options: Readonly<{
  active: boolean;
  documentId: string | null;
  mounted: MutableRefObject<boolean>;
  sessionRef: MutableRefObject<CreativePartnerCanvasSessionV1 | null>;
  admitSource: (text: string) => Promise<boolean>;
  setMessages: Dispatch<SetStateAction<readonly AskMessage[]>>;
  clearFailure: () => void;
}>): void {
  const { active, documentId, mounted, sessionRef, admitSource, setMessages, clearFailure } = options;
  const actionsRef = useRef({ admitSource, setMessages, clearFailure });
  actionsRef.current = { admitSource, setMessages, clearFailure };

  useEffect(() => {
    if (!active || !documentId) return;
    return scheduleWarmAskObjectFinder();
  }, [active, documentId]);

  useEffect(() => {
    return registerAskCutoutFinderRerun((prompt) => {
      const live = sessionRef.current;
      const openDoc = useEditorStore.getState().document;
      if (!mounted.current || !live || !openDoc || openDoc.id !== prompt.documentId || openDoc.revision !== prompt.revision) return;
      cancelAskAreaPendingRequest();
      live.subjectBackground?.invalidateForFinder?.();
      actionsRef.current.clearFailure();
      const runWish = () => {
        if (!mounted.current || sessionRef.current !== live) return;
        const current = useEditorStore.getState().document;
        if (!current || current.id !== prompt.documentId || current.revision !== prompt.revision) return;
        const liveView = live.client.getView();
        // Keep prior unkept edits (such as "make it warmer") when steering is available: `invalidateForFinder`
        // records the replaced background region so steering swaps only the cutout mask in place.
        if (liveView.currentDraft !== null && (!liveView.actions.steer.enabled || liveView.inputContext === null) && liveView.actions['dismiss-preview'].enabled) {
          live.client.dispatch({ type: 'dismiss-preview' });
        }
        const after = live.client.getView();
        actionsRef.current.setMessages((messages) => {
          for (let index = messages.length - 1; index >= 0; index -= 1) {
            const msg = messages[index]!;
            if (msg.role === 'user') {
              const { reply: _reply, replyDrafted: _drafted, ...rest } = msg;
              return [...messages.slice(0, index), rest, ...messages.slice(index + 1)];
            }
          }
          return messages;
        });
        const input: CreativeAssignmentInputV1 = after.actions.steer.enabled && after.inputContext !== null
          ? { type: 'steer', text: prompt.wish, context: after.inputContext }
          : { type: 'submit', text: prompt.wish, context: after.inputContext };
        live.client.dispatch(input);
      };
      if (!live.client.getView().source) {
        void actionsRef.current.admitSource(prompt.wish).then((admitted) => {
          if (admitted) runWish();
        });
        return;
      }
      runWish();
    });
  }, [mounted, sessionRef]);

  useEffect(() => () => { clearAskCutoutFinder(); }, [documentId]);
}
