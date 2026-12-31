/** Each word of `npm run ask`, and what carries it out: for the command (askCli.ts) and for the test that runs every example of the pages. */
import { askCards } from './askCards';
import { askMend, tellFailed } from './askFailed';
import { guideText } from './askGuide';
import type { Counts, Hands } from './askHands';
import { askLine } from './askLine';
import { askLook } from './askLook';
import { keepRecipe, tellRecipe, tellRecipes } from './askRecipes';
import { askProgram } from './askProgram';
import { askPython } from './askPython';
import { askReview } from './askReview';
import { askRunRecipe } from './askRunRecipe';
import { askWish } from './askWish';
import type { Asked } from './askWords';

/** What it comes to decides how the command ends: 2 when a photo is to look at or was left. */
export async function carryOut(asked: Exclude<Asked, { is: 'way' | 'help' }>, hands: Hands): Promise<Counts> {
  switch (asked.is) {
    case 'wish': return askWish(asked, hands);
    case 'python': return askPython(asked, hands);
    case 'program': return askProgram(asked, hands);
    case 'look': return askLook(asked, hands);
    case 'line': return askLine(asked, hands);
    case 'recipes': return tellRecipes(asked, hands);
    case 'show': return tellRecipe(asked, hands);
    case 'run': return askRunRecipe(asked, hands);
    case 'cards': return askCards(asked, hands);
    case 'review': return askReview(asked, hands);
    case 'failed': return tellFailed(asked, hands);
    case 'mend': return askMend(asked, hands);
    case 'keep': return keepRecipe(asked, hands);
    case 'guide': { const text = guideText(asked.types, asked.front); hands.told.say(text); hands.told.row({ is: 'guide', text }); return { good: 0, check: 0, left: 0 }; }
  }
}
