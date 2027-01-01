/** `npm run ask -- python --twice`: what the command says and does around two tries, in the real Python with stand-ins for all else. Skipped, or failing, as pydesk/pyDesk.test.ts is. */
import { readdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { canTestDesk } from '../pydesk/lockedPython';
import type { Asker } from './askAskers';
import { carryOut } from './askCarry';
import { standIn, type StandIn } from './askHands.harness';
import { askPython } from './askPython';
import { askedIn } from './askWords';

const made: StandIn[] = [];
afterAll(() => { for (const { here } of made.splice(0)) rmSync(here, { recursive: true, force: true }); });
const fresh = (...given: Parameters<typeof standIn>): StandIn => { const one = standIn(...given); made.push(one); return one; };

const WISH = { is: 'python', given: 'photos/mug.jpg', out: 'out', wish: 'on light gray, and narrow', relay: null, redo: null, twice: true, json: false, way: 'plan', mostUsd: null, yes: false } as const;
const programOf = (name: string, part: string): string => `\`\`\`python\nimg = cg.open('mug.jpg')\nlaid = img.copy(); laid[cg.cutout(img).mask < 0.5, :3] = 240\ncg.save(laid${part}, '${name}.png')\nopen('${name}.csv', 'w').write('mug,=1+1')\ncg.finish(['${name}.png', '${name}.csv'], 'It is ${name}.')\n\`\`\``;

it('is asked for by a flag of its own, and never beside a program of one’s own or the ladder', () => {
  const asked = (words: string): unknown => askedIn(words.split(' '));
  expect([asked('python --in p --out o --say x'), asked('python --in p --out o --say x --twice')]).toMatchObject([{ is: 'python', twice: false }, { is: 'python', twice: true }]);
  for (const own of ['--run a.py', '--show img', '--guide']) expect(() => asked(`python ${own} --out o --twice`)).toThrow(/asks nobody and spends nothing/u);
  for (const ladder of ['--ladder', '--start opus']) expect(() => asked(`python --in p --out o --say x --twice ${ladder}`)).toThrow(/Take one of them/u);
});

describe.runIf(canTestDesk()).concurrent('a wish done twice by the command', { timeout: 90_000 }, () => {
  it('goes over a Claude plan only: with a key, a relay or any other sign-in it sends nothing', async () => {
    const { asked, hands } = fresh(), paid = { ...WISH, mostUsd: 1, yes: true };
    for (const over of [{ way: 'key' as const }, { relay: 'http://127.0.0.1:8080' }]) await expect(askPython({ ...paid, ...over }, hands)).rejects.toThrow(/your Claude plan only/u);
    for (const paidBy of ['billed', null] as const) await expect(askPython(paid, { ...hands, paidBy: () => Promise.resolve(paidBy) })).rejects.toThrow(/your Claude plan only/u);
    expect(asked.askers).toBe(0);
  });

  it('says before the yes that the plan is used twice and how much longer it takes, hands over the better result with the other beside it, and says what it took', async () => {
    const programs = [programOf('wide', ''), programOf('narrow', '[:, 40:200]')], questions: string[] = [];
    const answer = (words: string): string => {
      if (!words.includes('RESULT 2:\n')) return programs.shift()!;
      const narrow = words.split('RESULT 2:\n')[1]!.includes('a picture, 160 wide') ? 2 : 1;
      return JSON.stringify({ parts: [], why: `Result ${narrow} is narrow.`, better: narrow });
    };
    const asker: Asker = { asks: 2, trouble: () => null, cost: () => 'It cost nothing.', usd: () => 0, ask: ({ model, words }) => Promise.resolve({ usd: 0, ms: 1, text: model === 'small' ? '{"answers": [{"q": "wish", "see": "all there", "grade": "fine"}, {"q": "words", "see": "none", "grade": "fine"}]}' : answer(words) }) };
    const { asked, hands, here, rows, said } = fresh({ askerFor: () => asker, paidBy: () => Promise.resolve('plan'), terminal: { ask: (question) => { questions.push(question); return Promise.resolve('y'); } } });
    // Nobody looks at a list, so the result is told as one to look at.
    expect(await askPython(WISH, hands)).toEqual({ good: 0, check: 1, left: 0 });
    expect(questions).toEqual([expect.stringMatching(/uses your plan about twice\. .*about twice as long as one, at most 45 min in all\./u)]);
    expect([readdirSync(join(here, 'out')).sort(), readdirSync(join(here, 'out/other try')).sort()]).toEqual([['.ask', 'narrow.csv', 'narrow.png', 'other try'], ['wide.csv', 'wide.png']]);
    // What is only kept beside it is written anew for the person, too.
    expect(readFileSync(join(here, 'out/other try/wide.csv'), 'utf8')).toBe("mug,'=1+1");
    expect(said).toEqual(expect.arrayContaining([expect.stringMatching(/^Two tries were made, and the (?:first|second) is kept\. The one kept is narrow\.$/u), expect.stringMatching(/^Together they took .* more than one alone\.$/u), `The other result, to look at: ${join(here, 'out/other try')}`]));
    expect(rows.at(-1)).toMatchObject({ is: 'python', files: ['narrow.png', 'narrow.csv'], twice: { other: 'other try' } });
    // The kept program can be gone on with by hand, and no cut-out is made again for it.
    const { cuts } = asked;
    writeFileSync(join(here, 'mended.py'), readFileSync(join(here, 'out/.ask/python/program.py'), 'utf8').replace('= 240', '= 250'));
    expect(await carryOut(askedIn(['python', '--run', join(here, 'mended.py'), '--out', join(here, 'out')]) as Parameters<typeof carryOut>[0], hands)).toEqual({ good: 1, check: 0, left: 0 });
    expect([cuts, asked.cuts]).toEqual([1, 1]);
  });

  it.each([['one try', false], ['two', true]] as const)('names a damaged photo once with %s, and sends nothing where all are damaged', async (_, twice) => {
    for (const damaged of [['jar.jpg'], ['jar.jpg', 'more-1.jpg', 'mug.jpg']]) {
      const words: string[] = [], looked = '{"answers": [{"q": "wish", "see": "all there", "grade": "fine"}, {"q": "words", "see": "none", "grade": "fine"}]}';
      const asker: Asker = { asks: 2, trouble: () => null, cost: () => 'It cost nothing.', usd: () => 0, ask: (one) => { words.push(one.words); return Promise.resolve({ usd: 0, ms: 1, text: one.model === 'small' ? looked : one.words.includes('RESULT 2:\n') ? '{"parts": [], "why": "They are alike.", "better": 0}' : programOf('gray', '') }); } };
      const { hands, here, said } = fresh({ photos: 3, askerFor: () => asker, paidBy: () => Promise.resolve('plan'), terminal: { ask: () => Promise.resolve('y') } });
      for (const name of damaged) writeFileSync(join(here, 'photos', name), 'bad');
      const done = askPython({ ...WISH, given: 'photos', twice }, hands);
      if (damaged.length === 3) { await expect(done).rejects.toThrow('None of the photos can be read.'); expect(words).toEqual([]); continue; }
      expect(await done).toMatchObject({ left: 1 });
      expect(said.filter((line) => line.startsWith('jar.jpg cannot be read'))).toHaveLength(1);
    }
  });
});
