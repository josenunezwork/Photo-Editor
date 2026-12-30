/** Which Ask takes a typed sentence while the new Ask is on: `earlier` is the Ask panel's own way (docs/adr/2198-a-model-the-person-has-connected-may-write-a-program-for-a.md). No model is asked for it. */
export type WhichAsk = 'new' | 'earlier' | 'wait';

/** Read right before the sentence goes. What only the panel understands (undo, export, a set, a question about its own work) it has taken before. */
export interface AskSentenceFacts {
  /** The setting is on and an AI account that could do the work is connected. */
  readonly isOn: boolean;
  /** The person pressed for the earlier Ask with these words. */
  readonly wantsEarlier: boolean;
  /** A button of the panel, which says itself what it does. */
  readonly isPicked: boolean;
  /** The panel works on something, or a draft, a set or a picture of its own waits for an answer. */
  readonly isFollowUp: boolean;
  /** The person painted a mark in the panel, or added an image there. */
  readonly hasMarkOrImage: boolean;
  /** The panel does the whole sentence on this Mac at once, and nothing of it is left over (`isOneSimpleChange`): nothing is sent, nothing is paid. */
  readonly isServedHere: boolean;
  /** The words name the image engine, a layer, a selection, an earlier edit or a command of the app, or ask, report or order something that is no change of the photo. */
  readonly namesItsOwnWay: boolean;
  /** An open photo, or photos of a project: there is something to do it with. */
  readonly hasPhoto: boolean;
  /** The bar of the new Ask works, or its result waits for Keep. */
  readonly isBarBusy: boolean;
}

export function whichAsk(facts: AskSentenceFacts): WhichAsk {
  if (!facts.isOn || !facts.hasPhoto || facts.isFollowUp) return 'earlier';
  // Two results on one photo would each hide the other.
  if (facts.isBarBusy) return 'wait';
  return facts.wantsEarlier || facts.isPicked || facts.hasMarkOrImage || facts.isServedHere || facts.namesItsOwnWay ? 'earlier' : 'new';
}
