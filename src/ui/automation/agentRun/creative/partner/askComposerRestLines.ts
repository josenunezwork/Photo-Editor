import { ASK_FOLLOW_UPS, ASK_STARTERS, askComposerLabel, type AskStarter } from './askCopy';
import { ASK_AREA_COPY } from './area/askAreaCopy';
import { askStarterAvailableInArea } from './AskStartingPoints';
import { ASK_COMPOSER_REST_COPY } from './askComposerRestCopy';

/** One line the resting box shows: `example` is the exact words Right Arrow writes, null for the field's own label. */
export type AskComposerRestLine = Readonly<{ text: string; example: string | null }>;

const WHOLE_PHOTO_IDS: readonly string[] = ['warmer', 'contrast', 'golden-hour'];
const AREA_EXAMPLE_COUNT = 3;

function starter(list: readonly AskStarter[], id: string): AskStarter {
  const found = list.find(item => item.id === id);
  if (!found) throw new Error(`Missing Ask starter ${id}`);
  return found;
}

/**
 * The lines the empty box offers, label first. Examples are only words Ask already serves on the device (starters and
 * follow-ups, each policy-tested to compile), so accepting one can never lead to a refusal the box itself invited.
 * A draft on the photo wins over an area: its follow-ups act on the draft that is showing.
 */
export function askComposerRestLines({ continuation, area, draft }: Readonly<{ continuation: boolean; area: boolean; draft: boolean }>):
  readonly AskComposerRestLine[] {
  const label = area ? ASK_AREA_COPY.composerQuestion : askComposerLabel(continuation);
  const starters = draft
    ? [starter(ASK_FOLLOW_UPS, 'more'), starter(ASK_FOLLOW_UPS, 'less'), starter(ASK_STARTERS, 'grain')]
    : area ? ASK_STARTERS.filter(item => askStarterAvailableInArea(item)).slice(0, AREA_EXAMPLE_COUNT)
      : WHOLE_PHOTO_IDS.map(id => starter(ASK_STARTERS, id));
  return [{ text: label, example: null }, ...starters.map(item => ({ text: ASK_COMPOSER_REST_COPY.tryExample(item.text), example: item.text }))];
}
