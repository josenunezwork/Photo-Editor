import { useEffect, useRef } from 'react';
import { consumeAskWorkspaceDraft, type AskWorkspaceDraftPending } from '@/lib/shell/askWorkspaceDraft';
import type { Document } from '@/model/Document';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import type { AskExperienceProps } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';

/** A queued send belongs to the photo present when this host first sees it. */
export function useAskWorkspaceIngress(input: {
  active: boolean;
  pending: AskWorkspaceDraftPending | null;
  document: Document | null;
  session: CreativePartnerCanvasSessionV1 | null;
  occupied: boolean;
  onInput: AskExperienceProps['onInput'];
  onDraft: (text: string) => void;
  /** Opens the engine's review with the words; absent where no photo of its own is open (Ask beside a project). */
  onEngine?: ((text: string) => void) | undefined;
}) {
  const binding = useRef<{ sequence: number; document: Document | null } | null>(null);
  if (input.pending && binding.current?.sequence !== input.pending.sequence) {
    binding.current = { sequence: input.pending.sequence, document: input.document };
  }
  const callbacks = useRef(input);
  callbacks.current = input;
  const engineSeat = input.onEngine !== undefined;
  useEffect(() => {
    const { active, pending, document, session, occupied, onInput, onDraft, onEngine } = callbacks.current;
    if (!active || !pending) return;
    // Engine words wait for the photo's own Ask (the host beside the project leaves them), then open only on it.
    if (pending.intent === 'engine') {
      if (!onEngine) return;
      const text = consumeAskWorkspaceDraft(pending.sequence);
      if (text !== null && document !== null && document.id === pending.documentId) onEngine(text);
      return;
    }
    if (occupied) return;
    if (pending.intent === 'send') {
      if (binding.current?.document !== document || !document) {
        consumeAskWorkspaceDraft(pending.sequence);
        return;
      }
      if (!session) return;
    }
    const text = consumeAskWorkspaceDraft(pending.sequence);
    if (text === null) return;
    if (pending.intent === 'send' && session) {
      onInput({ type: 'submit', text, context: session.client.getView().inputContext });
    } else onDraft(text);
  }, [input.active, input.pending, input.document, input.session, input.occupied, engineSeat]);
}
