/** What a photo or a layered file holds beside its pixels stays out of the box, and the person's own copy keeps it. All files here are made up. */
import jpeg from 'jpeg-js';
import { expect, it } from 'vitest';

import { makeCommands } from './kit/commands';
import { joinPsd, splitPsd } from './kit/container';
import type { KitFolder } from './kit/folder';
import type { Doc } from './kit/kit';
import { bytesOf, gif, heic, layeredFile, photo, pixels, plainJpeg, SECRETS, secretsIn, wide } from './privatePlaces.harness';
import { packBoxFrame, readBoxFrame, type ProgramBoxResult } from './programBox';
import { runProgramInBox, type Answer } from './programBoxRun';

/** What the box is handed of a file, and what the app makes of it when a program gives it back as `result`. */
async function through(name: string, bytes: Uint8Array, result?: { readonly head: object; readonly of: (handed: Uint8Array) => Uint8Array }): Promise<{ readonly handed: Uint8Array<ArrayBuffer>; readonly results: readonly ProgramBoxResult[] }> {
  let handed = new Uint8Array();
  const say = (header: object, payload?: Uint8Array): Promise<Answer> => Promise.resolve({ frame: packBoxFrame(header, payload), failed: null });
  let count = 0;
  const { results } = await runProgramInBox({
    start: () => say({ say: 'want', file: name }),
    step: (frame) => {
      count += 1;
      if (count === 1) handed = readBoxFrame(frame).payload.slice();
      if (count > 1 || !result) return say({ say: 'done' });
      const out = result.of(handed);
      return say({ say: 'result', result: result.head, length: out.length, at: 0 }, out);
    },
    end: () => undefined,
  }, { folder: { files: [name], open: null }, program: '', readFile: () => Promise.resolve({ bytes }) });
  return { handed, results };
}
interface Names { readText(name: string): Promise<string>; openFile(name: string): Promise<Doc> }
const kitOver = (name: string, bytes: Uint8Array<ArrayBuffer>): Names => makeCommands({ names: [name], open: null, results: [], print: () => undefined, letters: () => null, read: () => Promise.resolve(bytes), readLayer: () => Promise.reject(new Error('none')) } satisfies KitFolder).names as unknown as Names;

it.each([['trip.heic', heic], ['trip.gif', gif], ['trip.txt', photo], ['notes.csv', heic], ['notes.md', gif], ['card.psd', photo]] as const)('reads no words out of a photo: %s', async (name, bytes) => {
  expect(secretsIn(bytes).length).toBeGreaterThan(0);
  const { handed } = await through(name, bytes);
  expect(secretsIn(handed)).toEqual([]);
  // The kit refuses by itself, too, whoever hands it the whole file, and says what to do.
  for (const given of [handed, bytes]) await expect(kitOver(name, given).readText(name)).rejects.toThrow(name === 'card.psd' ? /openFile/u : /Go on without it/u);
});

it('reads lists and notes as before, also old ones with letters of another time', async () => {
  for (const [name, bytes, text] of [['excel.txt', wide('Caf\u00e9\t3\r\n'), 'Caf\u00e9\t3\r\n'], ['prices.csv', bytesOf([0xef, 0xbb, 0xbf], 'name,price\r\nMug,12\r\n'), 'name,price\r\nMug,12\r\n'], ['empty.txt', bytesOf(), ''], ['old.TSV', bytesOf('Caf', [0xe9], '\t3\n', [0x1a]), 'Caf\ufffd\t3\n\u001a'], ['a.json', bytesOf('{"a": 1}'), '{"a": 1}']] as const) {
    const { handed } = await through(name, bytes);
    expect(await kitOver(name, handed).readText(name)).toBe(text);
  }
  const large = new Uint8Array(17 * 1024 * 1024).fill(97);
  await expect(kitOver('large.txt', large).readText('large.txt')).rejects.toThrow(/larger than 16 MB/u);
});

it('hands over a layered file without the notes in it and in the photos inside, as good to work with, and gives the person theirs back', async () => {
  const file = layeredFile(), before = file.slice();
  expect(secretsIn(file)).toEqual(SECRETS);
  const { handed, results } = await through('card.psd', file, { head: { kind: 'photoshop', name: 'card-new.psd', notes: [] }, of: (given) => given });
  expect(file).toEqual(before);
  expect(secretsIn(handed)).toEqual([]);
  const doc = await kitOver('card.psd', handed).openFile('card.psd'), inside = doc.linkedFiles();
  expect(inside.map(({ name }) => name)).toEqual(['mug.png', 'a.jpg', 'a.heic']);
  // Another picture goes into the smart object, for which its old one must be opened.
  await doc.one('Mug').replaceContents({ width: 16, height: 12, left: 0, top: 0, data: new Uint8ClampedArray(pixels).fill(255) });
  expect(jpeg.decode(inside[1]!.data!).data).toEqual(jpeg.decode(plainJpeg).data);
  expect(results[0]!.bytes).toEqual(before);
});

it('gives the notes back to a photo that was taken out of a layered file, and to no words that a program wrote', async () => {
  const file = layeredFile(), jpegOf = async (given: Uint8Array): Promise<Uint8Array> => (await kitOver('card.psd', new Uint8Array(given)).openFile('card.psd')).linkedFiles()[1]!.data!;
  const { handed } = await through('card.psd', file), inside = await jpegOf(handed);
  expect((await through('card.psd', file, { head: { kind: 'file', name: 'a.jpg' }, of: () => inside })).results[0]!.bytes).toEqual(photo);
  // Sixteen letters and a blanked note: once that came back as a file of an unknown kind with the note in it, and went on to the model as words.
  const note = splitPsd(handed).resources.find(({ id }) => id === 1060)!.data;
  for (const name of ['about.txt', 'about.pdf', 'about.jpg']) for (const made of [bytesOf('0123456789abcdef', note), note, bytesOf(inside, 'x')]) expect(secretsIn((await through('card.psd', file, { head: { kind: 'file', name }, of: () => made })).results[0]!.bytes)).toEqual([]);
  // Nor in another kind of place of a layered file, or under the name of a list.
  const elsewhere = new Uint8Array(joinPsd({ ...splitPsd(handed), blocks: [], records: [], resources: [{ sig: '8BIM', id: 4001, name: new Uint8Array(2), data: note }] }));
  expect(secretsIn((await through('card.psd', file, { head: { kind: 'photoshop', name: 'b.psd', notes: [] }, of: () => elsewhere })).results[0]!.bytes)).toEqual([]);
  expect(secretsIn((await through('card.psd', file, { head: { kind: 'file', name: 'a.txt' }, of: () => inside })).results[0]!.bytes)).toEqual([]);
});

it('hands over nothing of a layered file that is broken', async () => {
  const file = layeredFile(), { handed } = await through('card.psd', file.subarray(0, file.length - 2000));
  expect(secretsIn(handed)).toEqual([]);
  await expect(kitOver('card.psd', handed).openFile('card.psd')).rejects.toThrow('damaged or cut off');
});
