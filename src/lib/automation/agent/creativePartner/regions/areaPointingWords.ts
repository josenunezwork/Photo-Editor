/**
 * With an area marked, words such as “here”, “this part” or “in this area” only point at that area; the mark already
 * says where. Read as words they name an unknown target and the request gets a clarifying question, so the on-device
 * interpreter takes them out before it reads a request scoped to a marked area. Without a mark, “here” is a real
 * question about where, so callers use this only while an area is marked.
 */
const AREA_NOUN = '(?:area|part|spot|bit|region|section|patch|place|selection)';
const AREA_MARK = '(?:marked |selected |highlighted |brushed )?';

/** “in this area”, “on that spot”, “inside the selection”: a whole phrase that only says where. */
const WHERE_PHRASE = new RegExp(
  `\\s*,?\\s+(?:in|on|to|for|at|inside|within|around)\\s+(?:this|that|the)\\s+${AREA_MARK}${AREA_NOUN}\\b`, 'giu');
/** “this part”, “that marked area”: the object of the request, read as “this”. */
const AREA_OBJECT = new RegExp(`\\b(this|that)\\s+${AREA_MARK}${AREA_NOUN}\\b`, 'giu');
/** “the marked area”, “the selection”: also the object of the request. */
const NAMED_AREA_OBJECT = new RegExp(`\\bthe\\s+(?:(?:marked|selected|highlighted|brushed)\\s+${AREA_NOUN}|selection)\\b`, 'giu');
/** “here”, “right here”, “just there”: at the end of the request or of one of its steps. */
const HERE = /\s*,?\s+(?:(?:right|just|over|only)\s+)?(?:in\s+)?(?:here|there)(?=\s*(?:$|[,.;!?]|\band\b|\bthen\b))/giu;
/** “here,” or “in this area,” opening the request: “here, make it brighter”. */
const LEADING_HERE = /^\s*(?:(?:right|just|over)\s+)?here\s*[,:]?\s+/iu;
const LEADING_WHERE = new RegExp(`^\\s*(?:in|on|inside|within|for)\\s+(?:this|that|the)\\s+${AREA_MARK}${AREA_NOUN}\\s*[,:]?\\s+`, 'iu');

/**
 * The request with its pointing words removed. Returns the original words when nothing points at the area, and when
 * removing them would leave nothing to do.
 */
export function stripCreativeAssignmentAreaPointingWordsV1(text: string): string {
  const words = text
    .replace(LEADING_WHERE, '')
    .replace(WHERE_PHRASE, '')
    .replace(NAMED_AREA_OBJECT, 'this')
    .replace(AREA_OBJECT, 'this')
    .replace(HERE, '')
    .replace(LEADING_HERE, '')
    .replace(/\s{2,}/gu, ' ')
    .trim();
  return words.length > 0 && words !== text.trim() ? words : text;
}
