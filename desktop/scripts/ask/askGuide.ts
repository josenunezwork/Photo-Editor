/**
 * `guide`: what somebody reads who writes a line from outside, a coding agent on the command line. The guide itself is the text that our own writer is
 * given in that front (program/chainPage.ts), printed here and copied nowhere, so the two cannot differ; in front of it stands how this command is used.
 */
import { chainPage, partsFor } from '@/lib/automation/program/chainPage';
import { STEPS, TAKES } from '@/lib/automation/programBox/kit/lineFront';
import { inWordsOf, stepWord } from '@/lib/automation/programBox/kit/lineNames';
import type { Front } from '@/lib/automation/programBox/programBox';
import { seenEdge } from '@/lib/automation/programBox/seenUnit';

import { kitPage } from './askRun';

/** How the command is used. Every command in it runs in askGuide.test.ts, in this order, in one folder. */
export const GUIDE_HEAD = `# Lines for Creative Gates, from the command line

You write a short program, a line, and the command runs it on the person's photos in a closed box on their Mac. No model is asked, nothing leaves the Mac, and it costs nothing. The originals never change, and the results go into a new folder.

1. Look first: \`npm run ask -- look --in photos/mug.jpg --out-dir views\`
   It writes the photo as you have to see it: places in a line are pixels of that picture. With it come what is found in the photo, each thing with the number that \`found[1]\` calls it by, and what code measured.
2. Write the line by the guide below, then run it: \`npm run ask -- line "photo.light(0.3)" --in photos/mug.jpg --out out/mug\`
3. Read \`out/mug/run.json\`, a row a photo. \`good\`: code found nothing against it. \`check\`: made, and something stands out: say what its row says, and never call it right. \`left\`: nothing was made and the photo is as it was; \`why\` is what the line was told.
   The command ends with 0 when all are good, with 2 when some are to look at or left, with 1 when it could not run.
4. A line that stopped is mended and run again into the same folder. \`npm run ask -- failed --out out/mug\` says once more what failed and why.

Where this differs from the guide below: nobody is there to be asked, and no model looks or draws. So \`imagine\` refuses and a question gets no answer. \`find\` with words and a box cuts by its own measure, and what that doubts comes out as \`check\`; a thing with a number from \`look\`, \`found[1]\`, is surer. For a whole folder write one function of the photo and its knobs, \`(photo, knobs) => photo.light(knobs.by)\` with \`--set by=0.3\`: it runs on each photo by itself, and \`own.box\` in it is the place of that photo's thing. And nobody but code looks at what a line made: look at the picture yourself before you tell the person it is right.`;

/** The same for front 4. Its commands run in askGuide.test.ts, too. */
export const GUIDE_HEAD_4 = `# Lines of front 4 for Creative Gates, from the command line

You write a short program, a line, and the command runs it on the person's photos in a closed box on their Mac. No model is asked, nothing leaves the Mac, and it costs nothing. The originals never change, and the results go into a new folder. Say \`--front 4\` with \`look\` and with each line that is written by this page: without it both go by front 3 (\`npm --silent run ask -- guide\`), which has other words and shows a photo smaller.

1. Look first: \`npm run ask -- look --front 4 --in photos/mug.jpg --out-dir views\`
   \`views/mug.seen.jpg\` is the picture whose pixels a place or a length in a line counts. Its longer side is ${seenEdge(4).toString()}; a smaller photo is shown as it is. \`views/mug.found.jpg\` has a number on each thing: \`found[1]\`.
2. Write the line by the guide below, then run it: \`npm run ask -- line "photo.light(0.3)" --front 4 --in photos/mug.jpg --out out/mug\`
3. Read \`out/mug/run.json\`, a row a photo. \`good\`: code found nothing against it. \`check\`: made, and something stands out: say what its row says, and never call it right. \`left\`: nothing was made, and \`why\` is what the line was told.
   The command ends with 0 when all are good, with 2 when some are to look at or left, with 1 when it could not run. A line that stopped is mended and run again into the same folder.
4. Look at the picture yourself before you tell the person it is right: nobody but code did.

Where this differs from the guide below: you run the line yourself in place of answering with it. No model looks or draws, so \`imagine\` refuses, and \`ask\` gets no answer. \`found\` is there where one photo is given alone. \`find\` with words cuts by its own measure, and what that doubts comes out as \`check\`. What a line says or prints and makes no picture with stands in the terminal: so ask it what code measured, \`console.log(await photo.facts)\`.`;

/** What holds for the command line alone, behind the guide of that front. */
const GUIDE_MORE_4 = `# On the command line

**The next program is the next line** over the same photos into the same \`--out\`: there \`kept('cup')\` goes on from \`keep('cup', found[1].recolor('#2f6b46'))\`, and \`kept('refused')\` from what a line had before it stopped. That holds for up to 8 photos at once.

**A set.** \`same\` evens the light out too, which can shift the color of a thing: write \`light: null\` where each is to keep its own. Say \`fills\` and \`foot\` where all are to be as large and to stand on one line. More than 8 photos are made one by one, a few of them first.

**A recipe by its name.** \`recipe('lighter', (photo, knobs) => photo.light(knobs.by), {by: 0.2})\` notes one for the lines after it into the same folder, which call it \`recipes.lighter(photo, {by: 0.3})\` or \`photos.each('lighter')\`. One for the whole project is a line that is only the function, with \`--set by=0.2\`: the command proposes it, and \`keep\` makes it stay. \`own.box\` in it is the place of each photo's own thing.

**Every step with all its options**, also those that the guide leaves out: \`npm --silent run ask -- guide --types --front 4\`.`;

/** Every step of a line, with how it is written and the options it takes: what the box holds a call against (kit/lineGiven.ts). Under front 4 also those that front 3 has on trial and tells nobody. */
export const stepsText = (front: Front = 3): string => (front === 4 ? Object.keys(TAKES) as (keyof typeof TAKES)[] : STEPS).map((step) => { const { how, like } = TAKES[step]; return `${stepWord(front, step)}: ${inWordsOf(front, like)}${how?.length ? `. Options: ${how.join(', ')}` : ''}`; }).join('\n');

/** Files as the guide is told of them where it is not known what the reader has: then what it says of several photos stands in it, too. */
const SEVERAL = { about: 'a.jpg: photo\nb.jpg: photo' };
/** `types`: only the steps, a line each. */
export function guideText(types = false, front: Front = 3): string {
  if (types) return stepsText(front);
  const page = kitPage();
  return [front === 4 ? GUIDE_HEAD_4 : GUIDE_HEAD, chainPage(page, front), partsFor(page, SEVERAL, front), ...(front === 4 ? [GUIDE_MORE_4] : [])].join('\n\n');
}
