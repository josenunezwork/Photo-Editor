import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { encode } from 'jpeg-js';
import { expect, it } from 'vitest';

import { deskGuide } from '../../desktop/scripts/pydesk/deskGuide';
import { canTestDesk, deskEnv } from '../../desktop/scripts/pydesk/lockedPython';
import { goInOneGo } from '../../desktop/scripts/pydesk/oneGo';
import { LOOK_PAGES } from '../../desktop/scripts/pydesk/deskPages';
import type { Question } from '../../desktop/scripts/pydesk/resultEye';
import { readyQuestion, type AskedFor } from './deskQuestion';
import type { SentQuestion } from './hostWire';

const jpeg = (width: number, height: number): Uint8Array => new Uint8Array(encode({ width, height, data: new Uint8Array(width * height * 4).fill(180) }, 90).data);
const PAGE = 'You write one program.', LIST = 'name,price\ncup,12\nbowl,~/18', asked: AskedFor = { wish: 'The "red" cup from ~/Pictures on white', photos: ['cup (1).jpg'], lists: [{ name: 'prices.csv', words: LIST }], places: ['/Users/dev'] };
const SMALL = jpeg(80, 60), LARGE = jpeg(1300, 20);
const question = (...said: SentQuestion['said']): SentQuestion => ({ to: 'writer', about: 'program', page: PAGE, said });
const ready = (...said: SentQuestion['said']) => readyQuestion(question(...said), asked, [PAGE]);

it('goes letter by letter, with each picture where it was said, and written anew', () => {
  const said = [`Given: cup (1).jpg (80 wide, 60 high):`, { jpeg: SMALL }, `Given: prices.csv, in ../given:\n${LIST}\n\nThe wish:\n${asked.wish}`, 'Result 1, all of it:', { jpeg: LARGE }, `As JSON: ${JSON.stringify(asked.wish)}\n[picture 1]`] as const, sent = ready(...said);
  if ('refused' in sent) throw new Error(sent.refused.join());
  expect([sent.page, sent.words]).toEqual([PAGE, [said[0], '[picture 1]', said[2], said[3], '[picture 2]', said[5].replace('[picture', '[ picture')].join('\n')]);
  expect(sent.pictures.map((one) => [one[0], one[1]])).toEqual([[0xff, 0xd8], [0xff, 0xd8]]);
});

it.each<[string, SentQuestion['said'], string]>([
  ['the wish said a second time is a print', [`${asked.wish}\n${asked.wish}`], 'made'],
  ['a print that names a place', [`The wish:\n${asked.wish}\nopened /Users/dev/a.jpg`], 'made'],
  ['a large picture that is said to be the photo', ['Given: cup (1).jpg (80 wide, 60 high):', { jpeg: LARGE }], 'photo'],
  ['a photo that nobody handed in', ['Given: passport.jpg (80 wide):', { jpeg: SMALL }], 'photo'],
  ['what is no picture', ['View 1:', { jpeg: new Uint8Array(9) }], 'view'],
])('%s does not go, and nothing beside it', (_, said, kind) => { expect(ready('A view:', { jpeg: SMALL }, ...said)).toEqual({ refused: [kind] }); });

it('a page that is not the app’s own does not go', () => { expect(readyQuestion({ ...question('Hello'), page: `${PAGE} ` }, asked, [PAGE])).toEqual({ refused: ['instructions'] }); });

it.runIf(canTestDesk())('every question of a real run may go: the program, a look on the way, a crash, a redo and the looks at the end', { timeout: 120_000 }, async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'desk-question-'))), photo = join(home, 'cup.png'), list = join(home, 'prices.csv'), block = (code: string): string => `\`\`\`python\n${code}\n\`\`\``, all: Question[] = [];
  try {
    execFileSync(join(deskEnv(), 'bin/python'), ['-I', '-c', `from PIL import Image; one = Image.new('RGB', (1200, 800), (250, 250, 250)); one.paste((60, 90, 210), (200, 200, 700, 700)); one.save('${photo}')`]);
    writeFileSync(list, LIST);
    const OPEN = "# stage: open it\nimg = cg.open('cup.png')\nred = img.copy()\n", END = "# stage: hand it over\nred[..., 0] = 200\ncg.finish(red, 'It is red.')";
    const PALE = '{"answers": [{"q": "light", "see": "The red is pale.", "grade": "back", "at": [10, 20, 400, 600], "stage": 3}]}';
    const answers: { readonly [A in Question['about']]: string } = {
      program: block(`${OPEN}cg.show(img)\ncg.look('the rim')`), goOn: block(`# stage: color it\nmissing\n${END}`), crash: block('# stage: color it\nred[..., 1] = 40'), redo: block(END.replace('200', '210')),
      look: '{"answers": [{"q": "wish", "see": "All there.", "grade": "fine"}]}', compare: '{"see": "The same", "place": 0, "whole": 0}',
    };
    const wish = 'Make the "blue" cup red, like in ~/Pictures/old.jpg', folder = join(home, 'run');
    await goInOneGo({ wish, photos: [photo], texts: [list], folder, redoFor: 'look', signal: new AbortController().signal, tools: { name: 'none', close: () => undefined, find: () => Promise.reject(new Error('No.')), cutout: () => Promise.reject(new Error('No.')) }, ask: (one) => { all.push(one); const isFirstLook = one.about === 'look' && all.filter(({ about }) => about === 'look').length <= 2; return Promise.resolve({ text: isFirstLook ? PALE : answers[one.about], usd: 0 }); } });
    const guide = await deskGuide(), jpegOf = (path: string): Uint8Array => new Uint8Array(readFileSync(path));
    for (const { said, ...one } of all) {
      const sent = readyQuestion({ ...one, said: said.map((part) => (typeof part === 'string' ? part : { jpeg: jpegOf(part.jpeg) })) }, { wish, photos: ['cup.png'], lists: [{ name: 'prices.csv', words: LIST }], places: [homedir(), home] }, [guide, ...LOOK_PAGES]);
      expect(sent, one.about).toMatchObject({ page: one.page });
    }
    expect(new Set(all.map(({ about }) => about))).toEqual(new Set(Object.keys(answers)));
  } finally { rmSync(home, { recursive: true, force: true }); }
});
