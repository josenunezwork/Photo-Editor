/**
 * `guide`: what somebody reads who writes a line from outside, a coding agent on the command line. The guide itself is the text that our own writer is
 * given (program/chainPage.ts), printed here and copied nowhere, so the two cannot differ; in front of it stands how this command is used.
 */
import { chainPage, partsFor } from '@/lib/automation/program/chainPage';
import { STEPS, TAKES } from '@/lib/automation/programBox/kit/lineFront';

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

/** Every step of a line, with how it is written and the options it takes: what the box holds a call against (kit/lineGiven.ts). */
export const stepsText = (): string => STEPS.map((step) => { const { how, like } = TAKES[step]; return `${step}: ${like}${how?.length ? `. Options: ${how.join(', ')}` : ''}`; }).join('\n');

/** `types`: only the steps, a line each. */
export function guideText(types = false): string {
  const page = kitPage();
  return types ? stepsText() : [GUIDE_HEAD, chainPage(page), partsFor(page, { about: 'a.jpg: photo\nb.jpg: photo' })].join('\n\n');
}
