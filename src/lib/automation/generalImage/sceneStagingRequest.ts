import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';

/** Scene staging (placing the product into a new room, counter or lifestyle setting) was shelved on 2026-12-02. */
export const SCENE_STAGING_COPY = {
  unsupported: 'Placing a product into a new scene isn’t supported yet. I left the photo as it was. I can still change or blur the background, or remove things from the photo.',
};

const PLACE = /\b(?:place|put|set|stage|staging|position|drop|show|insert|move|display|situate|render|photograph|mock\s?up)\b/u;
const SCENE_NOUN = '(?:scene|scenes|scenery|setting|settings|lifestyle|living[ -]?room|bed ?room|bathroom|dining room|kitchen|countertop|counter|tabletop|office|patio|garden|backyard|porch|lobby|storefront|beach|street|room)';
const INTO_SCENE = new RegExp(`\\b(?:in|on|onto|into|inside|within|against|at|beside|near)\\s+(?:\\w+[ -]+){0,5}?${SCENE_NOUN}\\b`, 'u');
const LIFESTYLE = /\blifestyle\s+(?:scene|shot|photo|image|setting)\b|\bstag(?:e|ing)\b.*\b(?:scene|room|home|kitchen)\b/u;

/** True when the goal asks to put the subject into a scene; ordinary background edits ("make the background white") are not. */
export function readSceneStagingRequest(goal: string): boolean {
  const text = stripConversationalEdgesV1(goal).toLowerCase();
  return LIFESTYLE.test(text) || PLACE.test(text) && INTO_SCENE.test(text);
}
