/** SVGs drawn in the closed window, by the Electron that lies here, and those that were made to do harm. */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { crc32 } from 'node:zlib';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import { drawSvg } from './svgDrawing';

const svg = (inside: string, page = 'viewBox="0 0 40 20"'): string => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${page}>${inside}</svg>`;
const drawn = async (text: string, width: number | null = 200) => {
  const one = await drawSvg({ text, width });
  if ('why' in one) throw new Error(one.why);
  return { ...one, at: (x: number, y: number): number[] => [...one.data.subarray((y * one.width + x) * 4, (y * one.width + x) * 4 + 4)] };
};
const whyNot = async (text: string, width: number | null = 200, mostMs = 15_000): Promise<string> => {
  const one = await drawSvg({ text, width, mostMs });
  return 'why' in one ? one.why : `drawn, ${one.width} by ${one.height}: ${one.notes.join(' ')}`;
};

describe('an SVG in the closed window', () => {
  it('is drawn at the asked width, in its colors, with a see-through ground and soft edges', async () => {
    const { at, data, height, notes, width } = await drawn(svg('<rect x="10" y="5" width="20" height="10" fill="#c02040"/><circle cx="5" cy="10" r="4" fill="#0a7" fill-opacity=".5"/>'));
    expect({ width, height, notes }).toEqual({ width: 200, height: 100, notes: [] });
    expect([at(100, 50), at(1, 1), at(25, 50)[3]]).toEqual([[192, 32, 64, 255], [0, 0, 0, 0], 128]);
    expect(data.some((one, n) => n % 4 === 3 && one > 0 && one < 128)).toBe(true);
  }, 60_000);

  it('is as wide as asked when it stands upright or says no size, and has a good size of its own', async () => {
    const upright = await drawn(svg('<rect width="9" height="30"/>', 'width="3mm" height="10mm" viewBox="0 0 9 30"'), 33), own = await drawn(svg('<rect width="40" height="20"/>'), null), sizeless = await drawn(svg('<rect x="100" y="50" width="80" height="20"/>', ''), 160);
    expect([[upright.width, upright.height], [own.width, own.height], [sizeless.width, sizeless.height], sizeless.at(1, 1)[3]]).toEqual([[33, 110], [1024, 512], [160, 40], 255]);
  }, 60_000);

  it('is handed on without what somebody noted in the file', async () => {
    const { clean } = await drawn(svg('<!-- by Ann --><title>secret</title><metadata><who>Ann</who></metadata><i:view i:path="/Volumes/ann"/><g i:name="ann.svg" onload="x()"><rect id="a" width="9" height="9"/><use href="#a" x="20"/></g><script>x()</script>', 'viewBox="0 0 40 20" xmlns:i="http://i.example/"'));
    expect(clean).not.toMatch(/ann|secret|script|onload|x\(\)/iu);
    expect((await drawn(clean)).at(110, 10)[3]).toBe(255);
  }, 60_000);

  it('leaves out a web page inside of it and draws the rest, as Illustrator writes it', async () => {
    const { at, notes } = await drawn(svg('<switch><foreignObject requiredExtensions="&ns_ai;" x="0" y="0" width="1" height="1"><i:aipgfRef xmlns:i="&ns_ai;" href="#x"/></foreignObject><g i:extraneous="self" xmlns:i="&ns_ai;"><rect width="20" height="20" fill="#c02040"/></g></switch><foreignObject width="40" height="20"><p xmlns="http://www.w3.org/1999/xhtml">page</p></foreignObject>').replace(/^/u, '<!DOCTYPE svg [<!ENTITY ns_ai "http://ns.adobe.com/AdobeIllustrator/10.0/">]>'));
    expect([at(50, 50), at(150, 50)[3], notes]).toEqual([[192, 32, 64, 255], 0, [expect.stringMatching(/web page.*was left out, and the rest is drawn/u)]]);
  }, 60_000);

  it('takes the notes out of a picture that lies in it, also in a drawing inside of it', async () => {
    const red = new PNG({ width: 4, height: 4 });
    for (let at = 0; at < 64; at += 4) red.data.set([200, 30, 60, 255], at);
    const plain = PNG.sync.write(red), note = Buffer.from('tEXtPlace\0Anna, 48.13 N', 'latin1'), chunk = Buffer.alloc(note.length + 8);
    chunk.writeUInt32BE(note.length - 4); note.copy(chunk, 4); chunk.writeUInt32BE(crc32(note), note.length + 4);
    const link = `data:image/png;base64,${Buffer.concat([plain.subarray(0, 33), chunk, plain.subarray(33)]).toString('base64')}`, inner = `data:image/svg+xml;base64,${Buffer.from(svg(`<!-- Anna --><image href="${link}" width="40" height="20" preserveAspectRatio="none"/>`)).toString('base64')}`;
    const { at, clean, notes } = await drawn(svg(`<image href="${link}" width="20" height="20"/><image xlink:href="${inner}" x="20" width="20" height="10"/><image href="data:image/png;base64,AAAA" width="5" height="5"/>`));
    expect([at(50, 50), at(150, 25), notes]).toEqual([[200, 30, 60, 255], [200, 30, 60, 255], ['A picture inside of it cannot be read, or is too large, and was left out.']]);
    const opened = (text: string): string => text.replace(/data:[^"]*?base64,([\w+/=]+)/gu, (_, held: string) => opened(Buffer.from(held, 'base64').toString('latin1')));
    expect(opened(svg(`<image href="${link}"/><image href="${inner}"/>`)).match(/Anna/gu)).toHaveLength(3);
    expect(opened(clean)).not.toContain('Anna');
  }, 60_000);

  it('names no place of this Mac any more, and draws the same', async () => {
    const { at, clean } = await drawn(svg('<style>rect { stroke: none } @import "file:///Volumes/x/a.css"; text { background: url(file:///Volumes/x/b.png) }</style><a href="c-of-anna" xlink:href="file:///Volumes/x/d" xml:base="file:///Volumes/x/"><rect width="20" height="20" fill="url(file:///Volumes/x/e.svg#a) #c02040"/></a>'));
    expect([at(50, 50), clean.match(/Volumes|anna/u)]).toEqual([[192, 32, 64, 255], null]);
  }, 60_000);

  it('keeps a small picture beside one that is too large, and a fill of its own however it is written', async () => {
    const png = (width: number, height: number): string => `data:image/png;base64,${PNG.sync.write(Object.assign(new PNG({ width, height }), { data: Buffer.alloc(width * height * 4, 255) })).toString('base64')}`;
    const { at, notes } = await drawn(svg(`<linearGradient id="g"><stop stop-color="#c02040"/></linearGradient><image href="${png(5200, 5000)}" width="10" height="10"/><image href="${png(4, 4)}" x="10" width="10" height="10"/><rect x="20" width="20" height="20" fill="url( '#g' )"/>`));
    expect([at(25, 25)[3], at(75, 25)[3], at(150, 50), notes]).toEqual([0, 255, [192, 32, 64, 255], ['A picture inside of it cannot be read, or is too large, and was left out.']]);
  }, 60_000);

  it('follows no link, runs no script and tells what is missing', async () => {
    const asked: string[] = [], server = createServer((request, answer) => { asked.push(request.url!); answer.end(); });
    await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
    const net = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, onDisk = pathToFileURL(join(import.meta.dirname, '../../icon.png')).href;
    try {
      const { at, notes } = await drawn(svg(`<style>@import "${net}/a.css"; @font-face { font-family: far; src: url(${net}/b.woff2) }</style><script>fetch("${net}/c")</script><rect width="20" height="20" fill="#fff" onload="fetch('${net}/d')"/><image href="${net}/e.png" width="20" height="20"/><image xlink:href="${onDisk}" x="20" width="20" height="20"/><text x="2" y="12" font-size="6" font-family="far">A</text>`));
      expect([at(150, 50)[3], at(5, 5)]).toEqual([0, [255, 255, 255, 255]]);
      expect(notes.join(' ')).toMatch(/4 things from outside .* Nothing was fetched.*fonts of this Mac/u);
      expect(await whyNot(svg(`<image href="${onDisk}" width="40" height="20"/>`))).toMatch(/^It draws nothing that can be seen\. It asks for 1 thing/u);
      expect(asked).toEqual([]);
    } finally { server.close(); }
  }, 60_000);

  it('ends in a plain sentence where it was made to do harm', async () => {
    const ten = (id: string, of: string): string => `<g id="${id}">${`<use href="#${of}"/>`.repeat(10)}</g>`, laughs = svg(`<defs><rect id="a" width="1" height="1"/>${ten('b', 'a')}${ten('c', 'b')}${ten('d', 'c')}${ten('e', 'd')}${ten('f', 'e')}${ten('g', 'f')}${ten('h', 'g')}</defs><use href="#h"/>`);
    const slow = svg(`${Array.from({ length: 12 }, (_, n) => `<mask id="m${n}">${`<rect width="40" height="20" fill="#fff" ${n ? `mask="url(#m${n - 1})"` : ''}/>`.repeat(8)}</mask>`).join('')}<rect width="40" height="20" mask="url(#m11)"/>`);
    const inName = (entity: string): string => `<!DOCTYPE svg [${entity}]><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><text>&b;</text></svg>`, unread = 'It is no SVG that can be read.';
    const all: string[] = [];
    for (const [text, width, mostMs] of [[laughs], [inName('<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">')], [inName('<!ENTITY b SYSTEM "file:///etc/hosts">')], ['<html><body>no</body></html>'], [svg('<rect width="1" height="9"/>', 'viewBox="0 0 1 900000"')], [svg('')], [svg('<rect width="9" height="9"/>'), 9999], [slow, 200, 1000]] as const) all.push(await whyNot(text, width, mostMs));
    expect(all).toEqual([
      expect.stringMatching(/^It repeats its parts without end/u), unread, unread, unread,
      expect.stringMatching(/too large to be drawn/u), 'It draws nothing that can be seen.', expect.stringMatching(/^It would be 9999 wide and 5000 high, which is too large/u), expect.stringMatching(/^It took too (?:long|much memory) to draw/u),
    ]);
  }, 90_000);
});
