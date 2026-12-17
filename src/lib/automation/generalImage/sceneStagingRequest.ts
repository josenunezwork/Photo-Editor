import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';

/** Scene staging (placing the product into a new room, counter or lifestyle setting) was shelved on 2026-12-02. */
export const SCENE_STAGING_COPY = {
  unsupported: 'Placing a product into a new scene isn’t supported yet. I left the photo as it was. I can still change or blur the background, or remove things from the photo.',
};

const PLACE = /\b(?:place|put|set|stage|staging|position|drop|show|insert|move|display|situate|render|photograph|mock\s?up)\b/u;
const SCENE_NOUN = '(?:scene|scenes|scenery|setting|settings|lifestyle|living[ -]?room|bed ?room|bathroom|dining room|kitchen|countertop|counter|tabletop|office|patio|garden|backyard|porch|lobby|storefront|beach|street|room)';
const INTO_SCENE = new RegExp(`\\b(?:in|on|onto|into|inside|within|against|at|beside|near)\\s+(?:\\w+[ -]+){0,5}?${SCENE_NOUN}\\b`, 'u');
const LIFESTYLE = /\blifestyle\s+(?:scene|shot|photo|image|setting)\b|\bstag(?:e|ing)\b.*\b(?:scene|room|home|kitchen)\b/u;
// Outdoor places. Read only after "standing/sitting in", "look like it is in" or "put it in": an ordinary edit names them
// too ("drop the shadows on the lawn", "put the logo back on the sign in the park"). Time-of-day words ("at dusk") are
// never read alone; they only ride along in the words before a place noun.
const OUTDOOR_NOUN = '(?:(?:front|back|snowy|snow-covered)[ -]?yard|yard|lawn|outdoors|outdoor (?:scene|setting)|forest|woods|park|field|meadow|snow scene)';
const ANY_SCENE = `(?:${OUTDOOR_NOUN}|${SCENE_NOUN})`;
const IN_PLACE = `(?:(?:in|on|onto|into|inside|within|at|outside in|out in)\\s+(?:\\w+[ -]+){0,5}?${ANY_SCENE}|outdoors)\\b`;
// The goal must ask for the look ("make it look like", "I want it to look like"): a clause that only says where the product
// already is ("remove the logo, it looks like it is sitting on the counter") is an ordinary edit.
// stripConversationalEdgesV1 has already removed a leading "i want" / "i'd like", hence the anchored "it to look".
const LOOK_SUBJECT = '(?:it|this|them|these|the\\s+\\w+(?:\\s+\\w+)?)';
const LOOK_ASK = `(?:\\b(?:make|have|let)\\s+${LOOK_SUBJECT}\\s+look|(?:^|\\b(?:want|need|like)\\s+)${LOOK_SUBJECT}\\s+to\\s+look)`;
const LOOKS_PLACED = new RegExp(`${LOOK_ASK}\\s+like\\s+(?:it|this|they|the\\s+\\w+)(?:\\s+(?:is|was|are|were)|['’]s)\\s+(?:(?:standing|sitting|placed|set|resting|parked)\\s+)?${IN_PLACE}`, 'u');
// A requesting verb must lead with the product as its object ("show it standing in", "have it sitting on"). A bare
// locative ("where it is sitting on the counter") or another subject ("make the person sitting in the room brighter",
// "remove the person standing in the yard") stays an edit.
const STANDING_IN = new RegExp(`(?:\\b(?:show|have|picture|photograph|render|put|place|set)\\s+(?:it|this|them|these)|^(?:show|have|picture|photograph|render|put|place|set)\\s+(?:the\\s+)?\\w+)\\s+(?:standing|sitting)\\s+${IN_PLACE}`, 'u');
const PUT_IT_OUTDOORS = new RegExp(`${PLACE.source}\\s+(?:it|this|them|these|the (?:product|item|subject))\\s+${IN_PLACE}`, 'u');

/**
 * True when the goal asks to put the subject into a scene; ordinary background edits ("make the background white") are not.
 * Both admission routes read it: planLocalGeometry refuses at 0 s, and decidePlannerGenerativeNeed refuses a planner
 * needsNewPixels flag, so a shelved staging ask is never a paid whole-scene generation.
 */
export function readSceneStagingRequest(goal: string): boolean {
  const text = stripConversationalEdgesV1(goal).toLowerCase();
  return LIFESTYLE.test(text) || PLACE.test(text) && INTO_SCENE.test(text)
    || LOOKS_PLACED.test(text) || STANDING_IN.test(text) || PUT_IT_OUTDOORS.test(text);
}
