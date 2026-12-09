/**
 * With an area marked, words such as “here” or “this part” only point at that area; the mark already says where.
 * The on-device planner reads them as an unnamed target and asks which part is meant, so the pointing words are
 * taken out before it reads the request. Call this only while an area is active: without one, “here” is a real
 * question about where.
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
/** “here,” opening the request: “here, make it brighter”. */
const LEADING_HERE = /^\s*(?:(?:right|just|over)\s+)?here\s*[,:]?\s+/iu;

/**
 * The request with its pointing words removed. Returns the original words when nothing points at the area, and
 * when removing them would leave nothing to do.
 */
export function readAskAreaWordingV1(text: string): string {
  const words = text
    .replace(WHERE_PHRASE, '')
    .replace(NAMED_AREA_OBJECT, 'this')
    .replace(AREA_OBJECT, 'this')
    .replace(HERE, '')
    .replace(LEADING_HERE, '')
    .replace(/\s{2,}/gu, ' ')
    .trim();
  return words.length > 0 && words !== text.trim() ? words : text;
}
