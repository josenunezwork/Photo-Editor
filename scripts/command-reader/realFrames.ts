/**
 * How real people put a wish, from `realFrames.txt`: `# command id`, then `people frame`, a frame with gaps like {thing},
 * or `people = word or pair`. No sentence of a person is in it; the gaps are filled here, from lists of our own.
 */
import { readFileSync } from 'node:fs';
import { sameAction, type Said } from './sentences';

const GAPS: Readonly<Record<string, readonly string[]>> = {
  thing: ('car|truck|bus|bike|scooter|boat|chair|table|sofa|lamp|bottle|glass|cup|can|bag|backpack|phone|cable|box|trash can|sign|pole|fence|tree|branch|bush|plant|flower|rock|building|house|shed|window|door|umbrella|tent|ball|toy|balloon|'
    + 'leash|strap|cone|ladder|stick|cake|plate|book|watch|necklace|hat|cap|jacket|coat|dress|shoes|scarf|sweater|towel|hose|bucket|barrel|statue|flag|candle|clock|mirror|picture frame|parking meter|mailbox|crane|antenna|cat|dog|bird|horse').split('|'),
  person: 'man|woman|guy|girl|boy|kid|baby|people|lady|friend|wife|husband|mom|dad|son|daughter|brother|sister|grandma|grandpa|grandmother|grandfather|uncle|aunt|cousin|couple|family|strangers|tourists|waiter|cyclist'.split('|'),
  place: 'beach|forest|mountains|city|park|garden|street|kitchen|office|desert|jungle|church|school|restaurant|stadium|lake|river|ocean'.split('|'),
  color: 'red|blue|green|yellow|orange|purple|pink|black|white|gray|brown|gold|silver|navy|beige'.split('|'),
  number: '2|3|4|6|8|10|20|300|1080|1920|2000'.split('|'),
  words: 'Happy Birthday|Open Daily|Summer Sale|Team Lunch|Thank You|For Rent|The Millers|Room 4|Class of 2024|Welcome Home|Fresh Bread|No Parking'.split('|'),
};

export interface Frame extends Said { /** How often it is seen in one round: more when more people said it. */ readonly times: number }

export function readRealFrames(): Frame[] {
  let id = '';
  return readFileSync(new URL('./realFrames.txt', import.meta.url), 'utf8').split('\n').slice(1).filter(Boolean).flatMap(line => {
    if (line.startsWith('# ')) { id = sameAction(line.slice(2)); return []; }
    const [, people, isWord, text] = /^(\d+) (= )?(.+)$/u.exec(line)!;
    return [{ id, text: text!, times: isWord ? 1 : Math.min(4, Math.log2(Number(people))) }];
  });
}

export const fillGaps = (text: string, pick: (from: readonly string[]) => string): string => text.replace(/\{(\w+)\}/gu, (_, gap: string) => pick(GAPS[gap]!));
