/**
 * `guide`: what somebody reads who writes a line from outside, a coding agent on the command line. The guide itself is the text that our own writer is
 * given (program/chainPage.ts), printed here and copied nowhere, so the two cannot differ; in front of it stands how this command is used. Our own
 * writer has no guide for front 4 yet: for that one the steps are printed as the box takes them, and behind them what only that front has.
 */
import { chainPage, partsFor } from '@/lib/automation/program/chainPage';
import { STEPS, TAKES } from '@/lib/automation/programBox/kit/lineFront';
import { inWordsOf, stepWord } from '@/lib/automation/programBox/kit/lineNames';
import { PIXEL_FAMILIES } from '@/lib/automation/programBox/pixelKit/pixelKit';
import type { Front } from '@/lib/automation/programBox/programBox';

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

A line is a short program over the person's photos. It runs in a closed box on their Mac. No model is asked, nothing leaves the Mac, and it costs nothing. The originals never change, and the results go into a new folder. Say \`--front 4\` with each line that is written by this page: without it a line is read in the words of front 3 (\`npm --silent run ask -- guide\`).

1. Look first: \`npm run ask -- look --in photos/mug.jpg --out-dir views\`
   A place or a length in a line counts the pixels of \`views/mug.seen.jpg\`, the longer side 640. \`views/mug.found.jpg\` has a number on each thing: \`found[1]\`.
2. Write the line and run it: \`npm run ask -- line "photo.light(0.3)" --front 4 --in photos/mug.jpg --out out/mug\`
3. Read \`out/mug/run.json\`, a row a photo. \`good\`: code found nothing against it. \`check\`: made, and something stands out: say what its row says, and never call it right. \`left\`: nothing was made, and \`why\` is what the line was told.
4. Look at the picture yourself before you tell the person it is right: nobody but code did.

Nobody is there to be asked, and no model looks or draws: \`imagine\` refuses, and a question gets no answer. A step gives a line, and the next step goes on from it: \`found[1].recolor('#2f6b46').light(-0.2)\`. A color after \`keep\` in \`recolor\` can leave specks of the old color: try without it first, and name a thing or a place there. A line that names nothing is saved by itself; \`.save('mug.jpg')\` gives it a name.`;

/** What only front 4 has, behind its steps. */
const GUIDE_MORE_4 = `## What stays for the next line

\`keep('cup', found[1].recolor('#2f6b46'))\` lays what a line came to into the output folder, and \`kept('cup').light(-0.2)\` in a later line goes on from there: the thing, its outline and its place are still known. It holds for the same photos and the same \`--out\`. A line that stopped leaves what it had as \`kept('refused')\`.

## Many photos as one set

\`photos\` is all of them at once, also a part of them: \`photos.filter((one, n) => n < 3)\`. What is left out of \`same\` is what is usual among these photos, and each one's own where they have none in common: so say \`fills\` and \`foot\` where all are to be as large and to stand on one line, and \`light: null\` where each is to keep its own light and color.
\`photos.same({ground: '#f4f1ec', size: [1200, 1200], fills: 0.7, foot: 0.85})\`: one ground, one size, each thing as large and standing on one line; also \`center\` in place of \`foot\`, \`light\`, \`shadow\`.
\`photos.each((photo, n) => photo.light(0.2))\`: a line for each, or \`photos.each('lighter')\`, a recipe that an earlier line kept.
\`photos.sheet({labels: ['Mug', 'Jar'], columns: 2})\`: the photos of \`--in\` on one picture, as they were given, also behind \`same\`: for a sheet of the finished ones run it as a second line, with their folder after \`--in\` · \`photos.save({format: 'jpg', weight: 300})\`: each as a file of so many kB at most.
\`await photos.facts\`, \`await photos.usual\`, \`await photos.odd()\`, \`await photos.groups()\`, \`await photos.alike()\`, \`await photos.check({fills: [0.6, 0.8]})\`: what is known of them. \`console.log\` shows it.

## A recipe by its name

\`recipe('lighter', (photo, knobs) => photo.light(knobs.by), {by: 0.2})\` notes one for the lines after it into the same folder, which call it \`recipes.lighter(photo, {by: 0.3})\`. \`photos.each('lighter')\` finds it from the next line on. One for the whole project is a line that is only the function, with \`--set by=0.2\`: the command proposes it, and \`keep\` makes it stay.`;

/** The deep library by its families, as the box has it. */
const pixelText = (): string => `## The deep library, \`px\`

Functions over the pixels of a picture, for what no step does: \`photo.own((picture) => px.blur(picture, 4))\`. Each takes a picture and gives a new one, or a mask, a number, a list; a name that is not there is answered with the nearest. Here a length counts the pixels of the file.
${Object.entries(PIXEL_FAMILIES).map(([family, its]) => `${family}: ${Object.keys(its).join(', ')}`).join('\n')}`;

/** Every step of a line, with how it is written and the options it takes: what the box holds a call against (kit/lineGiven.ts). Under front 4 also those that front 3 has on trial and tells nobody. */
export const stepsText = (front: Front = 3): string => (front === 4 ? Object.keys(TAKES) as (keyof typeof TAKES)[] : STEPS).map((step) => { const { how, like } = TAKES[step]; return `${stepWord(front, step)}: ${inWordsOf(front, like)}${how?.length ? `. Options: ${how.join(', ')}` : ''}`; }).join('\n');

/** `types`: only the steps, a line each. */
export function guideText(types = false, front: Front = 3): string {
  if (front === 4) return types ? stepsText(4) : [GUIDE_HEAD_4, '## The steps', `${stepsText(4)}\n\`await found[1].cutout\` is the thing alone, \`await found[1].mask\` its mask, for code of your own.`, GUIDE_MORE_4, pixelText()].join('\n\n');
  const page = kitPage();
  return types ? stepsText() : [GUIDE_HEAD, chainPage(page), partsFor(page, { about: 'a.jpg: photo\nb.jpg: photo' })].join('\n\n');
}
