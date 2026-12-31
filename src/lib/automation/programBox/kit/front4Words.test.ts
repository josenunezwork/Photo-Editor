/** Words that a program lays into a layered file of its own stay words there, so that a list can fill them in. */
import { expect, it } from 'vitest';

import { splitPsd } from './container';
import type { KitFolder } from './folder';
import { Doc } from './kit';
import { made, named, names, type One } from './lines.harness';

const NEW = `const doc = newFile({width: 300, height: 300}); doc.add(fill(300, 300, '#f2eee6'), {name: 'Ground'});
doc.add(words("Pat's mug", {size: 20, color: '#203040', font: 'Georgia', bold: true}), {name: 'Title', left: 20, top: 220});
const plain = words('24', {size: 20}); doc.add(resize(plain, {width: plain.width * 2}), {name: 'Price', left: 20, top: 60}); doc.saveCopy('card.psd')`;
const opened = (one: One): Doc => new Doc(splitPsd(new Uint8Array(one.bytes)), null, {} as KitFolder);

it('is a text layer with its font, size and color, and what was resized since is a picture', async () => {
  for (const front of [3, 4] as const) {
    const [card] = await made(NEW, [], front), doc = opened(card!), title = doc.one('Title');
    expect([front, title.kind, title.text, title.fonts, title.fontSize, title.color, title.left, title.top]).toEqual([front, 'text', 'Pat’s mug', ['Georgia-Bold'], 20, '#203040', 20, 220]);
    expect([front, doc.one('Price').kind]).toEqual([front, 'picture']);
  }
});

it('a list beside it, as a file, fills the words in, one file for each row', async () => {
  const [card] = await made(NEW, [], 4), files = { 'card.psd': new Uint8Array(card!.bytes), 'list.csv': new TextEncoder().encode('sku;title\nM-1;Leek bowl\nM-2;Tall vase\n') };
  const all = await made("await layers('card.psd').each('list.csv', (row) => ({Title: row.title})).save('{sku}.psd')", [], { front: 4, files });
  expect(names(all).filter((name) => name.endsWith('.psd'))).toEqual(['M-1.psd', 'M-2.psd']);
  expect(['M-1.psd', 'M-2.psd'].map((name) => { const title = opened(named(all, name)).one('Title'); return [title.kind, title.text]; })).toEqual([['text', 'Leek bowl'], ['text', 'Tall vase']]);
});
