import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

import { forModel, forTerminal, namesPlace, rowText, withoutPlaces, type Own } from './askPlain';

vi.mock('node:os', async (original) => ({ ...await original<object>(), hostname: () => 'Mac.local' }));

it('shows nothing that moves in a terminal', () => {
  expect(forTerminal('\u001b[31mred\u001b[0m\u009b2J\tone\rtwo\r\nthree\u0007\u202e \u{1f469}\u200d\u{1f4bb}')).toBe('red one\ntwo\nthree \u{1f469}\u200d\u{1f4bb}');
  expect(forTerminal('a'.repeat(9000)).length).toBeLessThan(4100);
  const row = { name: 'a\u001b\u009b\u202e\n.png' };
  expect([/[\p{Cc}\p{Cf}]/u.test(rowText(row)), JSON.parse(rowText(row))]).toEqual([false, row]);
});

const SHOP = '/Volumes/Anna B/My Shöp/out.v2', FONTS = "glob.glob('/System/Library/Fonts/Supplemental/Georgia*.ttf')";
it('takes out the places that a program can know, each by its whole real path, and nothing that only looks like one', () => {
  for (const [text, left] of [
    [`'${SHOP}/work/a b.png' in ${SHOP}.`, "'work/a b.png' in a folder."], ["[PosixPath('/Volumes/Anna B/My Shöp'), PosixPath('/Volumes/Anna B')]", "[PosixPath('a folder'), PosixPath('a folder')]"], ['na B/My Shöp/out.v2/x.png and more', 'x.png and more'],
    [`file://${encodeURI(SHOP)}/x.png ${JSON.stringify(SHOP).replace('ö', String.raw`\u00f6`)}`, 'file://x.png "a folder"'],
    [`'${homedir()}/Pictures/a b.png', ${homedir()}`, "'~/Pictures/a b.png', ~"], [`${homedir()}2/x.png`, `${homedir()}2/x.png`], [join(tmpdir(), 'run/x.png'), 'tmp/run/x.png'],
    ['Mac & Cheese, Mac, big.Mac.local.shop, Mac.local', 'Mac & Cheese, Mac, big.Mac.local.shop, this-mac.local'],
    ...[FONTS, 'left/right, 3/4, ~/Old/c.png, https://a.shop/home/x.png', '/usr/lib /opt/homebrew/lib/a.py /Library/Fonts/B.ttf'].map((same) => [same, same] as const),
  ] as const) expect([text, withoutPlaces(text, [SHOP])]).toEqual([text, left]);
});

it('knows a folder in the ways in which Python prints its path', () => {
  const folder = "/Volumes/Anna B/Anna's shöp (old) 1/out", at = `${folder}/.ask/python`, left = (text: string): string => withoutPlaces(text, [at, folder]);
  // Each as Python 3.12 printed it.
  for (const [how, text] of [
    ['as_uri()', 'file:///Volumes/Anna%20B/Anna%27s%20sh%C3%B6p%20%28old%29%201/out/.ask/python/work/a.png'], ['quote_plus()', '%2FVolumes%2FAnna+B%2FAnna%27s+sh%C3%B6p+%28old%29+1%2Fout%2F.ask%2Fpython%2Fwork%2Fa.png'],
    ['ascii()', String.raw`"/Volumes/Anna B/Anna's sh\xf6p (old) 1/out/.ask/python/work/a.png"`], ['json', String.raw`"/Volumes/Anna B/Anna's sh\u00f6p (old) 1/out/.ask/python/work/a.png"`], ['bytes', String.raw`b"/Volumes/Anna B/Anna's sh\xc3\xb6p (old) 1/out/.ask/python/work/a.png"`],
    ['both quotes', String.raw`'/Volumes/Anna B/Anna\'s shöp (old) 1/out/.ask/python/work/"a".png'`], ['parts', `('/', 'Volumes', 'Anna B', "Anna's shöp (old) 1", 'out', '.ask', 'python', 'work', 'a.png')`], ['parts, a line each', "/\nVolumes\nAnna B\nAnna's shöp (old) 1\nout\n.ask\npython\nwork"],
    ["relpath(here, '/')", "Volumes/Anna B/Anna's shöp (old) 1/out/.ask/python/work"], ["relpath(here, '/tmp')", "../Volumes/Anna B/Anna's shöp (old) 1/out/.ask/python/work"], ["relpath(here, '/Volumes')", "lies in Anna B/Anna's shöp (old) 1/out/.ask/python/work"], ["relpath(here, '/Volumes/Anna B')", "lies in Anna's shöp (old) 1/out/.ask/python/work"],
    ['upper()', "/VOLUMES/ANNA B/ANNA'S SHÖP (OLD) 1/OUT/.ASK/PYTHON/WORK"], ['a file beside it', "/Volumes/Anna B/Anna's shöp (old) 1/other.png"], ['a folder above it', String.raw`PosixPath("/Volumes/Anna B/Anna's shöp (old) 1")`],
  ] as const) expect([how, /anna|sh(?:ö|o|\\|%)|\bold\b|Volumes/iu.exec(left(text))?.[0], /work|other\.png|a folder/iu.test(left(text))]).toEqual([how, undefined, true]);
  expect(left(`{'PWD': '${at}', 'LANG': 'de'} ('/', 'Volumes', 'Other')`)).toBe("{'PWD': 'a folder', 'LANG': 'de'} ('/', 'Volumes', 'Other')");
});

it('takes the real path of a folder that was named by a link, and not the middle of it', () => {
  const here = realpathSync(mkdtempSync(join(tmpdir(), 'places-'))), at = join(here, 'Anna/real/out/.ask/python'), link = join(here, 'Anna/a-link-with-a-much-longer-name'), folders = [join(link, 'out/.ask/python'), join(link, 'out')];
  mkdirSync(at, { recursive: true }); symlinkSync(join(here, 'Anna/real'), link);
  try {
    for (const text of [at, folders[0]!, 'lies in ../../Anna/real/out/.ask/python', 'lies in Anna/real/out/.ask/python']) expect([text, withoutPlaces(`${text}/work/none.txt`, folders)]).toEqual([text, expect.stringMatching(/^(?:lies in (?:\.\.\/\.\.)?)?\/?work\/none\.txt$/u)]);
  } finally { rmSync(here, { recursive: true }); }
});

it('never changes the words of the person, their files of words, or code that the model wrote', () => {
  const wish = 'lay ~/Desktop/logo.png on the left/right side. Write: Mac & Cheese $5 from Mac.local\tas in /Volumes/me/b.png', code = `# stage: a\nfonts = ${FONTS}\nlogo = '${SHOP}/logo.png'`, text = `mug,${SHOP}/mug.jpg,Mac.local\n`;
  const own: Own = { wish, folders: [SHOP], texts: [{ name: 'prices.csv', text }], answers: [`Here it is:\n\`\`\`python\n${code}\n\`\`\``] }, sent = (words: string): string => forModel(words, own);
  for (const words of [`The wish:\n${wish}`, `The wish: ${JSON.stringify(wish)}`, `Given: prices.csv, in ../given:\n${text}\n\nThe wish:\n${wish}`, `The code of this stage:\n\`\`\`python\n${code}\n\`\`\`\n\nIt stopped:`, `\`\`\`python\n# stage: put before by this side\n${code}\n\`\`\``]) expect(sent(words)).toBe(words);
  // Put together of two answers: a stage of its own, and changes that were laid in.
  const both: Own = { ...own, answers: [...own.answers, `\`\`\`python\n<<<<<<< OLD\nlogo = 1\n=======\nlogo = '${SHOP}/new.png'\n>>>>>>> NEW\n\`\`\``] }, mended = `\`\`\`python\n${code}\n\n# stage: b\nlogo = '${SHOP}/new.png'\n\`\`\``;
  expect(forModel(mended, both)).toBe(mended);
  expect(forModel(mended.replace('# stage: b', `print('${SHOP}/c.png')`), both)).not.toContain('Anna');
  // What a program prints is none of these, whatever it looks like.
  expect(sent(`The wish:\n${SHOP}/a.png`)).toBe('The wish:\na.png');
  expect(sent(`It printed:\n\`\`\`python\nx = '${SHOP}/a.png'\n\`\`\`\n${wish}`)).toBe(`It printed:\n\`\`\`python\nx = 'a.png'\n\`\`\`\n${wish.replace('from Mac.local', 'from this-mac.local')}`);
  expect(['lay ~/Desktop/logo.png', 'as “/Volumes/Card/a.png”', 'file:///Volumes/me/a.png', 'mug;/Volumes/me/a.png', 'name,photo\nmug,~/Pictures/mug.jpg'].map(namesPlace)).toEqual([true, true, true, true, true]);
  expect(['on the left/right side', 'Mac & Cheese $5, 3/4', 'see https://a.shop/Volumes/x', '~ 5 cm'].map(namesPlace)).toEqual([false, false, false, false]);
});
