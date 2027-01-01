/** Words of cg.text set by the app's own box, which starts Electron, and laid into a layered file. */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { canTestDesk } from '../pydesk/lockedPython';
import { openPyDesk } from '../pydesk/pyDesk';
import { lettersInBox } from './pyDeskLetters';
import { moreTools } from './pyDeskToolsMore';

const no = (): Promise<never> => Promise.reject(new Error('Not asked here.'));

it.runIf(canTestDesk())('sets words in a font of this Mac, keeps them as text in the file, and tells of a font that is not here', async () => {
  const at = realpathSync(mkdtempSync(join(tmpdir(), 'py-letters-'))), letters = lettersInBox(), desk = await openPyDesk({ folder: at, tools: { name: 'the kit', find: no, cutout: no, more: moreTools(letters), close: letters.close } });
  try {
    const { printed, why } = await desk.run(`
words = cg.text('Fresh "today"', 60, '#c02020', font='Georgia', bold=True)
page = cg.doc(600, 200); page.add(words, 'Title', at=(40, 50)); page.save('page.psd')
from psd_tools import PSDImage
one = PSDImage.open('page.psd')[0]
fonts = [str(font['Name']) for font in one.resource_dict['FontSet']]
print(one.kind, one.text, one.left, one.top, any('Georgia-Bold' in font for font in fonts), 35 < words.shape[0] < 80, 300 < words.shape[1] < 600, words[words[..., 3] == 255][0].tolist())`);
    expect([why, printed.trim()]).toEqual([null, 'type Fresh “today” 40 50 True True True [192, 32, 32, 255]']);
    // The end check of a wish finds nothing against such a file (python/glance.py).
    expect((await desk.run("import glance; glance.file_words('page.psd', ['the words Fresh today'], True, [])")).printed.trim()).toBe('null');
    expect((await desk.run("cg.text('x', 60, font='No Such Font')")).why).toContain('The font “No Such Font” is not on this Mac');
  } finally { await desk.close(); rmSync(at, { recursive: true, force: true }); }
}, 60_000);
