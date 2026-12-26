import type { CreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { useEditorStore } from '@/state/editorStore';
import { askGlareOffer, type AskGlareOffer } from './AskGlareOffer';
import { ASK_AREA_COPY } from './area/askAreaCopy';
import { askAreaWasFilled } from './area/askAreaFill';
import { isAskMarkedArea, resolveActiveAskArea } from './area/askAreaState';
import { ASK_CONTROL_CLASS } from './askCopy';

type EngineRoute = ((words: string) => void) | undefined;

/**
 * What Ask says and offers beside a removal it made by filling the marked area: the fill is named as what it is, and the
 * engine, which can rebuild what stood behind a thing, is one click away while the mark it needs is still there. Null for
 * every other draft.
 */
export function askAreaFillOffer(input: Readonly<{
  /** The settled, unkept draft in view, or null. */
  draft: CreativeAssignmentDraftV1 | null;
  words: string;
  engineLabel: string;
  onOpenEngine: EngineRoute;
}>): AskGlareOffer | null {
  if (!askAreaWasFilled(input.draft)) return null;
  const { words, engineLabel, onOpenEngine } = input;
  const marked = (): boolean => isAskMarkedArea(resolveActiveAskArea(useEditorStore.getState().document));
  return {
    withNote: line => line === CREATIVE_ASSIGNMENT_REPLY_COPY_V1.markRemoved ? ASK_AREA_COPY.filled : line,
    engineAction: onOpenEngine && marked() ? <button key="area-fill-engine" type="button" data-ask-area-fill-engine="true"
      className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => { if (marked()) onOpenEngine(words); }}>{engineLabel}</button> : null,
  };
}

/** A draft's name for the bar, the kept line and History: a filled area is called that there too, not a removed mark. */
export function askAreaFillName(name: string, draft: CreativeAssignmentDraftV1 | null): string {
  return name === CREATIVE_ASSIGNMENT_REPLY_COPY_V1.markRemoved && askAreaWasFilled(draft) ? ASK_AREA_COPY.filledName : name;
}

/**
 * What Ask adds to a device draft that needs a word more than its name: a filled area, a glare that is still there, or a
 * quick edit for words that one new picture serves better ("make her dress blue").
 */
export function askDraftOffer(input: Parameters<typeof askAreaFillOffer>[0] & Readonly<{
  requestText: string | undefined;
  areaMarked: boolean;
  /** The engine can make the words one picture now. */
  onePicture: boolean;
  onConnectEngine: EngineRoute;
}>): AskGlareOffer {
  const { draft, words, requestText, areaMarked, onOpenEngine, onConnectEngine } = input;
  const offer = askAreaFillOffer(input) ?? askGlareOffer({ draftGraph: draft?.graph ?? null, requestText, areaMarked, onOpenEngine, onConnectEngine });
  if (offer.engineAction || !draft || !input.onePicture || !onOpenEngine) return offer;
  return { ...offer, engineAction: <button key="picture-instead" type="button" data-ask-picture-instead="true"
    className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => { onOpenEngine(words); }}>{ASK_AREA_COPY.pictureInstead}</button> };
}
