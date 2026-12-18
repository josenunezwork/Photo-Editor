import { ASK_FOLLOW_UPS, ASK_STARTERS, askComposerLabel, type AskStarter } from './askCopy';
import { ASK_AREA_COPY } from './area/askAreaCopy';
import { askStarterAvailableInArea } from './AskStartingPoints';
import { ASK_COMPOSER_REST_COPY } from './askComposerRestCopy';

/** One line the resting box shows: `example` is the exact words Right Arrow writes, null for the field's own label. */
export type AskComposerRestLine = Readonly<{ text: string; example: string | null }>;

/** First choices, then the ones that stand in when the person has already asked for a first choice. */
const WHOLE_PHOTO_IDS: readonly string[] = ['warmer', 'contrast', 'golden-hour', 'brighter', 'vignette', 'noir'];
const DRAFT_FOLLOW_UP_IDS: readonly string[] = ['more', 'less'];
const DRAFT_STARTER_IDS: readonly string[] = ['grain', 'vignette', 'glow'];
const EXAMPLE_COUNT = 3;

/** Words compared as a person would say them again: case and surrounding space do not make another request. */
const spoken = (words: string) => words.trim().toLowerCase();

function starter(list: readonly AskStarter[], id: string): AskStarter {
  const found = list.find(item => item.id === id);
  if (!found) throw new Error(`Missing Ask starter ${id}`);
  return found;
}

/**
 * The lines the empty box offers, label first. Examples are only words Ask already serves on the device (starters and
 * follow-ups, each policy-tested to compile), so accepting one can never lead to a refusal the box itself invited.
 * A draft on the photo wins over an area: its follow-ups act on the draft that is showing. A starter the person has
 * already asked for in this thread (`asked`) is never offered again, so the box never suggests what was just kept or
 * discarded; the next choice in line takes its place. The draft follow-ups stay, as they act on whatever draft shows.
 */
export function askComposerRestLines({ continuation, area, draft, asked = [] }: Readonly<{ continuation: boolean; area: boolean; draft: boolean; asked?: readonly string[] }>):
  readonly AskComposerRestLine[] {
  const label = area ? ASK_AREA_COPY.composerQuestion : askComposerLabel(continuation);
  const said = new Set(asked.map(spoken));
  const fresh = (list: readonly AskStarter[]) => list.filter(item => !said.has(spoken(item.text)));
  const starters = draft
    ? [...DRAFT_FOLLOW_UP_IDS.map(id => starter(ASK_FOLLOW_UPS, id)), ...fresh(DRAFT_STARTER_IDS.map(id => starter(ASK_STARTERS, id)))].slice(0, EXAMPLE_COUNT)
    : fresh(area ? ASK_STARTERS.filter(item => askStarterAvailableInArea(item)) : WHOLE_PHOTO_IDS.map(id => starter(ASK_STARTERS, id))).slice(0, EXAMPLE_COUNT);
  return [{ text: label, example: null }, ...starters.map(item => ({ text: ASK_COMPOSER_REST_COPY.tryExample(item.text), example: item.text }))];
}
