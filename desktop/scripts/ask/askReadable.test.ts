/** iPhone photos, Excel lists and SVG drawings on their way into the desk: made here, read by the app, and opened by the real Python in its lock. */
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DRAWING_TOOLS } from '../askHarness/pyDeskDrawings';
import { canTestDesk, deskEnv } from '../pydesk/lockedPython';
import { openPyDesk } from '../pydesk/pyDesk';
import { standIn } from './askHands.harness';
import { askPython } from './askPython';
import { readableFiles } from './askReadable';

const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><!-- by Ann --><rect x="10" width="20" height="20" fill="#c02040"/></svg>';
const LIST = zipSync(Object.fromEntries(Object.entries({
  '_rels/.rels': '<Relationships><Relationship Id="a" Type="x/officeDocument" Target="xl/workbook.xml"/></Relationships>', 'xl/workbook.xml': '<workbook><sheets><sheet name="Prices" r:id="s"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="s" Type="x/worksheet" Target="sheet.xml"/><Relationship Id="f" Type="x/styles" Target="styles.xml"/></Relationships>',
  'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="200" formatCode="&quot;$&quot;0000"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="200"/></cellXfs></styleSheet>',
  'xl/sheet.xml': '<worksheet><cols><col min="3" max="3" hidden="1"/></cols><sheetData><row><c t="inlineStr"><is><t>mug, blue</t></is></c><c s="1"><f>6*7</f><v>42</v></c><c><v>7</v></c></row></sheetData></worksheet>',
}).map(([name, text]) => [name, strToU8(text)])));
const signal = new AbortController().signal, no = (): Promise<never> => Promise.reject(new Error('Not asked here.'));

describe.runIf(canTestDesk())('files that Python cannot read by itself', () => {
  let home = '', at = (name: string): string => name;
  beforeAll(() => {
    home = realpathSync(mkdtempSync(join(tmpdir(), 'readable-')));
    at = (name) => join(home, name);
    // Lies on its side as a phone writes it, in the colors of its screen: red above and white below once it is upright.
    execFileSync(join(deskEnv(), 'bin/python'), ['-I', '-c', `
from PIL import Image
one = Image.new('RGB', (160, 96), (255, 255, 255)); one.paste((234, 51, 35), (0, 0, 80, 96))
notes = Image.Exif(); notes[0x0112] = 6; notes[0x010F] = 'Somebody'; notes.get_ifd(0x8825)[2] = (48.0, 8.0, 15.0)
one.save('${at('lying.jpg')}', quality=100, subsampling=0, exif=notes, icc_profile=open('/System/Library/ColorSync/Profiles/Display P3.icc', 'rb').read())`]);
    execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', '-s', 'formatOptions', '100', at('lying.jpg'), '--out', at('IMG_1.HEIC')], { stdio: 'ignore' });
    writeFileSync(at('IMG_2.jpg'), readFileSync(at('IMG_1.HEIC')));
    writeFileSync(at('logo.svg'), LOGO);
    writeFileSync(at('prices.xlsx'), LIST);
    writeFileSync(at('words.txt'), 'as it is');
  });
  afterAll(() => { rmSync(home, { recursive: true, force: true }); });

  it('leaves out a file that this Mac does not let it open, with why, and takes the others', async () => {
    const shut = ['shut.jpg', 'shut.csv'].map(at);
    for (const path of shut) { writeFileSync(path, 'x'); chmodSync(path, 0); }
    const { files, said } = await readableFiles([...shut, at('words.txt')], at('kept'), signal);
    expect(files.map(({ path }) => path)).toEqual([null, null, at('words.txt')]);
    expect(said).toEqual(['shut.jpg', 'shut.csv'].map((name) => expect.stringContaining(`${name} was left out: this Mac does not let`) as string));
  });

  it('open in the lock: the photo upright and in sRGB without its notes, the list as a table, the drawing at the asked size', async () => {
    const names = ['IMG_1.HEIC', 'IMG_2.jpg', 'logo.svg', 'prices.xlsx', 'words.txt', 'lying.jpg'], { files, said } = await readableFiles(names.map(at), at('kept'), signal), paths = files.map(({ path }) => path!);
    expect(paths.map((path) => basename(path))).toEqual(['IMG_1.HEIC', 'IMG_2.jpg', 'logo.svg', 'prices.xlsx.csv', 'words.txt', 'lying.jpg']);
    expect(paths.slice(4)).toEqual([at('words.txt'), at('lying.jpg')]);
    expect(readFileSync(paths[3]!, 'utf8')).toBe('"mug, blue",$0042\n');
    expect(readFileSync(paths[2]!, 'utf8')).not.toContain('Ann');
    expect([...readFileSync(paths[0]!).toString('latin1').matchAll(/eXIf|iTXt|tEXt|zTXt|Somebody/gu)]).toEqual([]);
    expect(said).toEqual([expect.stringMatching(/^IMG_1\.HEIC was opened by the app: 96 × 160 px, upright, its colors brought from Display P3 to sRGB\./u), expect.stringMatching(/^IMG_2\.jpg was opened/u), 'prices.xlsx is read as a table: its first sheet, “Prices”, 1 row and 2 columns, as Excel shows them. Not read: 1 hidden column.']);

    const desk = await openPyDesk({ folder: at('desk'), photos: paths, tools: { name: 'drawings', find: no, cutout: no, more: DRAWING_TOOLS, close: () => undefined } });
    try {
      const { printed, why } = await desk.run(`
for name in ('IMG_1.HEIC', 'IMG_2.jpg'):
    img = cg.open(name)
    print(img.shape, np.abs(img[10, 48].astype(int) - (255, 0, 0, 255)).max() < 9, img[150, 48].min() > 250)
logo = cg.open('logo.svg', width=400)
print(logo.shape, logo[100, 200].tolist(), logo[5, 5].tolist(), cg.open('logo.svg').shape)
logo[:] = 0
import csv
print(list(csv.reader(open('../given/prices.xlsx.csv'))))`);
      expect([why, printed.trim().split('\n')]).toEqual([null, ['(160, 96, 4) True True', '(160, 96, 4) True True', '(200, 400, 4) [192, 32, 64, 255] [0, 0, 0, 0] (512, 1024, 4)', "[['mug, blue', '$0042']]"]]);
      expect((await desk.run("cg.open('lying.jpg', width=40)")).why).toContain('width is for SVG alone');
      expect((await desk.run("cg.open('logo.svg', width=9999)")).why).toMatch(/logo\.svg cannot be drawn\. It would be 9999 wide/u);
      expect((await desk.run("cg.open('words.txt')")).why).toContain('is no picture that can be read here');
    } finally { await desk.close(); }

    // What was made once is there for the next run.
    const made = statSync(paths[0]!).mtimeMs, again = await readableFiles(names.map(at), at('kept'), signal);
    expect([again, statSync(again.files[0]!.path!).mtimeMs]).toEqual([{ files, said: [] }, made]);
  }, 60_000);

  it('go with a wish as the question before says: the photo without notes, and the list as its table', async () => {
    const questions: string[] = [], sent: string[] = [], { hands, here } = standIn({ terminal: { ask: (question) => { questions.push(question); return Promise.resolve('y'); } }, askerFor: () => ({ asks: 2, trouble: () => null, cost: () => 'It cost nothing.', usd: () => 0, ask: ({ model, words }) => {
      sent.push(words);
      return Promise.resolve({ usd: 0, ms: 1, text: model === 'small' ? '{"answers": [{"q": "wish", "see": "all there", "grade": "fine"}, {"q": "words", "see": "none", "grade": "fine"}]}' : "```python\nimg = cg.open('IMG_1.HEIC').copy()\nimg[:40, :, :3] = 240\ncg.finish(img, 'Lighter.')\n```" });
    } }) });
    try {
      mkdirSync(join(here, 'phone'));
      for (const name of ['IMG_1.HEIC', 'prices.xlsx']) writeFileSync(join(here, 'phone', name), readFileSync(at(name)));
      expect(await askPython({ is: 'python', given: 'phone', out: 'made', wish: 'lighter on top', relay: null, redo: null, json: false, way: 'key', mostUsd: 1, yes: false }, hands)).toMatchObject({ left: 0 });
      expect(questions).toEqual([expect.stringMatching(/^1 photo\. This goes to Claude: your words, the names of the files, what stands in prices\.xlsx, small pictures and close-ups of the photo and/u)]);
      expect([questions[0]!.includes('Notes inside'), sent[0]!.includes('Given: prices.xlsx.csv, in ../given:\n"mug, blue",$0042')]).toEqual([false, true]);
    } finally { rmSync(here, { recursive: true, force: true }); }
  }, 60_000);

  it('takes a small drawing with a photo in WebP, which the program opens, too', async () => {
    execFileSync(join(deskEnv(), 'bin/python'), ['-I', '-c', `
import numpy as np, base64, io
from PIL import Image, ImageFilter
noise = Image.fromarray(np.random.default_rng(1).integers(0, 255, (2600, 2600, 3), np.uint8)).filter(ImageFilter.GaussianBlur(1.2))
held = io.BytesIO(); noise.save(held, 'WEBP', quality=50)
open('${at('photo.svg')}', 'w').write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><image width="10" height="10" href="data:image/webp;base64,' + base64.b64encode(held.getvalue()).decode() + '"/></svg>')
big = Image.new('RGB', (2600, 5200)); held = io.BytesIO(); big.save(held, 'PNG'); one = base64.b64encode(held.getvalue()).decode(); big.putpixel((0, 0), (9, 9, 9)); held = io.BytesIO(); big.save(held, 'PNG')
open('${at('two.svg')}', 'w').write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><image width="5" height="10" href="data:image/png;base64,' + one + '"/><image x="5" width="5" height="10" href="data:image/png;base64,' + base64.b64encode(held.getvalue()).decode() + '"/></svg>')`]);
    const { files: [photo], said } = await readableFiles([at('photo.svg'), at('two.svg')], at('kept'), signal);
    // It grows over the 2 MB that a given file may have, and is not blown up to a PNG.
    const given = statSync(at('photo.svg')).size, made = statSync(photo!.path!).size;
    expect([given < 2_000_000, made > 2_000_000, made < 8_000_000]).toEqual([true, true, true]);
    // All of the pictures in one drawing together have a limit in pixels.
    expect(said).toEqual(['two.svg: A picture inside of it cannot be read, or is too large, and was left out.']);
    const desk = await openPyDesk({ folder: at('desk-2'), photos: [photo!.path!], tools: { name: 'drawings', find: no, cutout: no, more: DRAWING_TOOLS, close: () => undefined } });
    try { const { printed, why } = await desk.run("img = cg.open('photo.svg', width=300); print(img.shape, img[..., 3].min())"); expect([why, printed.trim()]).toEqual([null, '(300, 300, 4) 255']); } finally { await desk.close(); }
  }, 60_000);

  it('are left out with a plain sentence where they cannot be read', async () => {
    const bad = at('bad');
    mkdirSync(bad);
    writeFileSync(join(bad, 'half.heic'), readFileSync(at('IMG_1.HEIC')).subarray(0, 900));
    writeFileSync(join(bad, 'empty.heic'), '');
    writeFileSync(join(bad, 'words.HEIC'), 'no photo');
    writeFileSync(join(bad, 'old.xls'), new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 1, 1, 1]));
    writeFileSync(join(bad, 'evil.svg'), '<!DOCTYPE svg [<!ENTITY a SYSTEM "file:///etc/hosts">]><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><text>&a;</text></svg>');
    writeFileSync(join(bad, '~$prices.xlsx'), 'open');
    // A drawing of any shape that it can be drawn in goes through.
    writeFileSync(join(bad, 'line.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 300"><rect width="1" height="300"/></svg>');
    expect((await readableFiles([join(bad, 'line.svg')], at('kept'), signal)).said).toEqual([]);
    const { files, said } = await readableFiles(['half.heic', 'empty.heic', 'words.HEIC', 'old.xls', 'evil.svg', '~$prices.xlsx'].map((name) => join(bad, name)), at('kept'), signal);
    expect(files.map(({ path }) => path)).toEqual([null, null, null, null, null, null]);
    expect(said).toEqual(['half.heic was left out: the file is damaged or not whole.', 'empty.heic was left out: it is empty.', 'words.HEIC was left out: there is no photo in it.', expect.stringMatching(/^old\.xls was left out: it is locked with a password, or it is of the old kind/u), 'evil.svg was left out: it is no SVG that can be read.']);
  }, 60_000);
});
