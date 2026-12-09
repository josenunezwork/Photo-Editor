import type { ReactNode } from 'react';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { glareHonestyV1 } from '@/lib/automation/agent/creativePartner/glareHonesty';
import { useEditorStore } from '@/state/editorStore';
import { isAskMarkedArea, resolveActiveAskArea } from './area/askAreaState';
import { ASK_CONTROL_CLASS } from './askCopy';

/** What Ask adds to a device draft made from a glare request: the honest note and the engine button. */
export type AskGlareOffer = Readonly<{
  /** Adds the note to the draft's reply line; the draft's own name is never changed. */
  withNote: (line: string | null) => string | null;
  /** The "Use the engine" button, or null when there is no glare request or no engine route. */
  engineAction: ReactNode;
}>;

const NO_GLARE_OFFER: AskGlareOffer = Object.freeze({ withNote: (line: string | null) => line, engineAction: null });

/**
 * A glare request drafts on the device as recovered highlights. The reply says the glare itself is still there, and
 * the engine's glare repair is one click away. The button is never dead: it opens the engine when one is offered and
 * its connection flow otherwise. A marked-area handoff needs the mark to still be there when it is clicked.
 */
export function askGlareOffer(input: Readonly<{
  /** The current draft's graph, or null when no settled, unkept glare draft is showing. */
  draftGraph: CreativeAssignmentGraphV1 | null;
  requestText: string | undefined;
  areaMarked: boolean;
  onOpenEngine: ((words: string) => void) | undefined;
  onConnectEngine: ((words: string) => void) | undefined;
}>): AskGlareOffer {
  const { draftGraph, requestText } = input;
  const honesty = draftGraph && requestText !== undefined
    ? glareHonestyV1({ text: requestText, before: { ...draftGraph, operations: [] }, after: draftGraph, areaMarked: input.areaMarked })
    : null;
  if (!honesty) return NO_GLARE_OFFER;
  const handoff = honesty.action.handoff;
  const route = handoff.area === 'whole-photo' || input.areaMarked ? input.onOpenEngine ?? input.onConnectEngine : undefined;
  const engineAction = route ? <button key="glare-engine" type="button" data-ask-glare-engine="true"
    className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => {
      if (handoff.area === 'marked-area' && !isAskMarkedArea(resolveActiveAskArea(useEditorStore.getState().document))) return;
      route(handoff.words);
    }}>{honesty.action.label}</button> : null;
  return { withNote: line => line ? `${line.replace(/[.]+$/u, '')}. ${honesty.note}` : line, engineAction };
}
