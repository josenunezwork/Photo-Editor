/** Layered files that a person gives, small ones made here, on their way to a program and to the model that writes it. What needs the desk's Python is skipped, or fails, as pyDesk.test.ts is. */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readPsd, writePsdUint8Array, type Layer, type Psd } from 'ag-psd';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { deskBoxes } from '../askHarness/pyDeskBoxes';
import { layeredTools } from '../askHarness/pyDeskLayered';
import { inRounds } from '../askHarness/pyDeskRounds';
import { photosIn } from './askFiles';
import { DESK_TAKES, readableFiles } from './askReadable';
import { lookAtBoth } from '../pydesk/betterResult';
import type { DeskTools } from '../pydesk/deskToolsPort';
import { canTestDesk } from '../pydesk/lockedPython';
import { goInOneGo } from '../pydesk/oneGo';
import { runOwnProgram } from '../pydesk/ownProgram';
import { copyWithoutNotes } from '../pydesk/photoWithoutNotes';
import type { Question } from '../pydesk/resultEye';

const WIDE = 120, HIGH = 80, { signal } = new AbortController();
const plain = (width: number, height: number, color: readonly number[]) => ({ width, height, data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, at) => color[at % 4]!) });
const block = (name: string, left: number, top: number, width: number, height: number, color: readonly number[], more: Partial<Layer> = {}): Layer => ({ name, left, top, right: left + width, bottom: top + height, imageData: plain(width, height, color), ...more });
const card = (more: Partial<Psd> = {}, layers: readonly Layer[] = []): Uint8Array => writePsdUint8Array({
  width: WIDE, height: HIGH, imageData: plain(WIDE, HIGH, [200, 60, 50, 255]),
  children: [block('Ground', 0, 0, WIDE, HIGH, [200, 60, 50, 255]), { name: 'Offer', children: [block('Plate', 10, 20, 30, 12, [20, 30, 40, 255], { hidden: true })] }, ...layers], ...more,
}, { noBackground: true });

let home = '';
const lay = (path: string, bytes: Uint8Array | string): string => { const at = join(home, path); mkdirSync(join(at, '..'), { recursive: true }); writeFileSync(at, bytes); return at; };
beforeAll(() => { home = realpathSync(mkdtempSync(join(tmpdir(), 'layered-in-'))); });
afterAll(() => { rmSync(home, { recursive: true, force: true }); });

it('takes a layered file alone and in a folder without a photo, and leaves out with a reason what is broken or too large', async () => {
  const whole = card(), large = Uint8Array.from(whole), view = new DataView(large.buffer);
  view.setUint32(14, 10_000); view.setUint32(18, 9000);
  for (const [name, bytes] of [['card.psd', whole], ['half.psd', whole.subarray(0, 200)], ['large.psb', large], ['words.psd', 'no layers at all, only these words'], ['empty.psd', '']] as const) lay(`folder/${name}`, bytes);
  expect(photosIn(join(home, 'folder/card.psd'), 8, undefined, DESK_TAKES).names).toEqual(['card.psd']);
  const { folder, names } = photosIn(join(home, 'folder'), 8, undefined, DESK_TAKES), { files, said } = await readableFiles(names.map((name) => join(folder, name)), join(home, 'kept'), signal);
  expect(files.flatMap(({ path }) => path ?? [])).toEqual([join(folder, 'card.psd')]);
  expect(said).toEqual(['empty.psd was left out: it is empty.', 'half.psd was left out: it is damaged or not whole.', 'large.psb was left out: it has 90 million pixels, and 64 million is the most.', 'words.psd was left out: it is no layered file.']);
});

it('takes the notes off a copy and nothing else, and says where a smart object may still hold some', async () => {
  const notes = { imageResources: { xmpMetadata: '<x>ZQ Ann</x>', captionDigest: 'ab'.repeat(16), resolutionInfo: { horizontalResolution: 300, horizontalResolutionUnit: 'PPI', widthUnit: 'Inches', verticalResolution: 300, verticalResolutionUnit: 'PPI', heightUnit: 'Inches' } } } as const;
  const id = '20953ddb-9391-11ec-b4f1-c15674f50bc4', smart: Layer = block('Logo', 0, 0, 10, 10, [0, 0, 0, 255], { placedLayer: { id, type: 'raster', transform: [0, 0, 10, 0, 10, 10, 0, 10], width: 10, height: 10 } });
  const given = lay('notes.psd', card(notes)), before = readFileSync(given), copy = join(home, 'copy.psd');
  expect(await copyWithoutNotes(given, copy)).toBe(true);
  const made = readFileSync(copy), read = (bytes: Buffer): Psd => readPsd(bytes, { useImageData: true });
  expect([before.includes('ZQ Ann'), made.includes('ZQ Ann'), readFileSync(given).equals(before)]).toEqual([true, false, true]);
  expect(read(made).imageResources?.resolutionInfo).toEqual(read(before).imageResources?.resolutionInfo);
  // All behind the notes: the layers and the finished picture.
  const behind = (bytes: Buffer): Buffer => bytes.subarray(34 + bytes.readUInt32BE(30));
  expect(behind(made).equals(behind(before))).toBe(true);
  expect(await copyWithoutNotes(lay('smart.psd', card({ ...notes, linkedFiles: [{ id, name: 'logo.png', data: new Uint8Array([1, 2, 3]) }] }, [smart])), copy)).toBe(false);
  expect(readFileSync(copy).includes('ZQ Ann')).toBe(false);
});

describe.runIf(canTestDesk()).concurrent('a given layered file at the desk', () => {
  const toolsOf = (): DeskTools => { const boxes = deskBoxes(1); return { name: 'layered', close: () => { boxes.close(); }, find: () => Promise.reject(new Error('Not asked here.')), cutout: ({ height, width }) => Promise.resolve({ value: { box: [0, 0, width, height], sure: true, why: '' }, masks: [new Uint8Array(width * height).fill(255)] }), more: layeredTools(boxes, inRounds()) }; };
  const PROGRAM = "card = cg.layered('card.psd')\nimg = np.array(card.find('Ground').img)\nimg[:40, :, 0] = 20\ncg.finish(img, 'The top is darker.')";
  const wish = async (files: readonly string[], folder: string): Promise<{ readonly asked: readonly Question[]; readonly end: string }> => {
    const asked: Question[] = [];
    const { end } = await goInOneGo({
      wish: 'Make the top darker', photos: files, folder: join(home, folder), tools: toolsOf(), signal, redoFor: 'look',
      ask: (question) => { asked.push(question); return Promise.resolve({ usd: 0, text: question.to === 'writer' ? `\`\`\`python\n${PROGRAM}\n\`\`\`` : JSON.stringify({ answers: ['wish', 'words'].map((q) => ({ q, see: 'It is pale.', grade: q === 'wish' ? 'back' : 'fine' })) }) }); },
    });
    return { asked, end: end.end };
  };
  const wordsOf = ({ said }: Question): string => said.filter((one) => typeof one === 'string').join('\n'), picturesOf = ({ said }: Question): number => said.filter((one) => typeof one !== 'string').length;

  it('shows the writer its picture and its layers, also for a mend, and the eye its picture alone', async () => {
    const { asked } = await wish([lay('shown/card.psd', card())], 'shown-run'), about = (what: Question['about']): Question => asked.find((one) => one.about === what)!;
    expect(wordsOf(about('program'))).toMatch(/Given: card\.psd \(120 wide, 80 high; a layered file with 3 layers\):\n.*\n- "Offer", group, .*\n {2}- "Plate", picture, \(10, 20, 40, 32\), hidden\n- "Ground", picture, \(0, 0, 120, 80\)\n/u);
    expect(picturesOf(about('program'))).toBe(1);
    expect(wordsOf(about('redo'))).toContain('- "Plate", picture');
    expect(wordsOf(about('look'))).toContain('Given: card.psd (');
    expect(wordsOf(about('look'))).not.toContain('"Plate"');
  });

  it('goes on without a finished picture, and tells a long list of layers up to a whole line', async () => {
    const many = Array.from({ length: 300 }, (_, n): Layer => block(`A layer of 東京 “${n}”`, 0, 0, 4, 4, [0, 0, 0, 255])), old = { imageResources: { versionInfo: { hasRealMergedData: false, writerName: 'a', readerName: 'b', fileVersion: 1 } } };
    const { asked, end } = await wish([lay('old/card.psd', card(old, many))], 'old-run'), first = asked[0]!, lines = wordsOf(first).split('\n').filter((line) => /^ *- "/u.test(line));
    expect([picturesOf(first), end]).toEqual([0, 'in doubt']);
    expect(wordsOf(first)).toContain('holds no finished picture');
    expect(lines.at(-1)).toMatch(/\)$/u);
    expect(lines.length).toBeGreaterThan(50);
    expect(wordsOf(first)).toContain(`${303 - lines.length} more layers are not told here: .layers has all 303.`);
  });

  it('holds the result of a program of one’s own against its picture, and not against one that is not there', async () => {
    const old = { imageResources: { versionInfo: { hasRealMergedData: false, writerName: 'a', readerName: 'b', fileVersion: 1 } } };
    const { made } = await runOwnProgram({ folder: join(home, 'own-run'), given: [lay('own/card.psd', card()), lay('own/old.psd', card(old))], tools: toolsOf(), signal, program: PROGRAM, name: 'program.py' });
    expect(made!.check!.facts.join('\n')).toContain('50.0% of its pixels differ from card.psd, which is as large');
    expect(made!.check!.unread).toEqual([]);
    const result = join(made!.folder, made!.files[0]!), shown: Question[] = [];
    await lookAtBoth({ wish: 'Make the top darker', photos: ['card.psd', 'old.psd'].map((name) => join(home, 'own', name)), folder: join(home, 'both'), tools: toolsOf(), signal, earlier: { name: 'a', files: [result] }, later: { name: 'b', files: [result] }, ask: (question) => { shown.push(question); return Promise.resolve({ text: '', usd: 0 }); } });
    expect(shown.map((one) => /Given photo "card\.psd"/u.test(wordsOf(one)) && !/old\.psd/u.test(wordsOf(one)))).toEqual([true, true]);
  });
});
