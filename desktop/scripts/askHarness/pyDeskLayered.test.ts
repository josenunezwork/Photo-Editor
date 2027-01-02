/** What cg.layered, cg.variants and the words of cg.fit make of a small card, with the app's own box behind them, which starts Electron. */
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readPsd, writePsdUint8Array, type Layer } from 'ag-psd';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { canTestDesk } from '../pydesk/lockedPython';
import { openPyDesk, type CellResult, type PyDesk } from '../pydesk/pyDesk';
import { thisMac } from './fineEdge/edgeHost';
import { deskBoxes } from './pyDeskBoxes';
import { edgeTool } from './pyDeskEdge';
import { layeredTools } from './pyDeskLayered';
import { lettersInBox } from './pyDeskLetters';
import { inRounds } from './pyDeskRounds';
import { setTools } from './pyDeskSets';
import { moreTools } from './pyDeskToolsMore';
import { knowBy, standsOut } from './seenByColor.harness';

const SAMPLES = resolve(import.meta.dirname, '../../../src/ui/hub/samples');
const BEGIN = `
import csv, json
from psd_tools import PSDImage
def say(**facts): print(json.dumps(facts, default=float))
for name in ('mug', 'bowl'): cg.save(cv2.resize(cg.open(f'sample-product-{name}.jpg'), None, fx=0.15, fy=0.15, interpolation=cv2.INTER_AREA), f'{name}.png')
page, ground, plate = cg.doc(360, 440), np.full((440, 360, 4), (240, 233, 222, 255), np.uint8), np.zeros((50, 90, 4), np.uint8)
cv2.rectangle(plate, (0, 0), (89, 49), (200, 60, 50, 255), -1)
page.add(ground, 'Ground')
thing, at = cg.fit(cg.photos(['mug.png'])[0].cut, (60, 60, 300, 260), at=(0.5, 1)); page.add(thing, 'Photo', at=at)
below, at = page.add(plate, 'Plate', at=(250, 20)), (262, 34)
page.group([below, page.add(cg.text('New', 26, '#ffffff'), 'Badge', at=at)], 'Offer')
page.add(cg.text('Speckled mug', 30, '#2b2622', font='Georgia'), 'Title', at=(30, 300)); page.add(cg.text('$24', 24, '#2b2622'), 'Price', at=(30, 360))
page.save('card.psd')
def read(name): return {one.name: one for one in PSDImage.open(name).descendants()}
def alike(one, two): return one.bbox == two.bbox and one.visible == two.visible and all(a.data == b.data for a, b in zip(one._channels, two._channels))
def refused(work):
    try: work()
    except cg.WrongCall as error: return str(error)
`;

const LOGO = '20953ddb-9391-11ec-b4f1-c15674f50bc4';
/** The small card with what only Photoshop makes: a layer that the app cannot draw, a smart object that holds a layered file, and the file in the kind for large ones. */
function asPhotoshopHasIt(card: Buffer): Readonly<Record<string, Uint8Array>> {
  const given = readPsd(card, { useImageData: true, skipThumbnail: true }), layers = given.children!, red = { width: 36, height: 44, data: Uint8ClampedArray.from({ length: 36 * 44 * 4 }, (_, at) => [200, 60, 50, 255][at % 4]!) };
  const tint: Layer = { name: 'Tint', adjustment: { type: 'hue/saturation', master: { a: 0, b: 0, c: 0, d: 0, hue: 40, saturation: 10, lightness: 0 } } };
  const logo: Layer = { name: 'Logo', left: 20, top: 20, imageData: red, placedLayer: { id: LOGO, type: 'raster', transform: [20, 20, 56, 20, 56, 64, 20, 64], width: 360, height: 440, resolution: { units: 'Density', value: 72 } } };
  const inner = writePsdUint8Array({ width: 360, height: 440, children: [{ name: 'in', left: 0, top: 0, imageData: { width: 360, height: 440, data: new Uint8ClampedArray(360 * 440 * 4).map((_, at) => red.data[at % 4]!) } }] }, { noBackground: true });
  const withMore = (...more: readonly Layer[]): Uint8Array => writePsdUint8Array({ ...given, children: [...layers, ...more], linkedFiles: [{ id: LOGO, name: 'logo.psd', type: '8BPS', creator: '8BIM', data: inner }] }, { noBackground: true });
  return { 'tint.psd': withMore(tint), 'smart.psd': withMore(logo), 'large.psb': writePsdUint8Array(given, { noBackground: true, psb: true }) };
}

describe.runIf(canTestDesk())('a layered file that is there', () => {
  let at = '', desk: PyDesk;
  const run = async (code: string): Promise<CellResult> => { const result = await desk.run(code); expect(result.why).toBeNull(); return result; };
  const facts = async <T>(code: string): Promise<T> => JSON.parse((await run(code)).printed.trim().split('\n').at(-1)!) as T;
  beforeAll(async () => {
    at = realpathSync(mkdtempSync(join(tmpdir(), 'py-layered-')));
    const letters = lettersInBox(), boxes = deskBoxes(2), rounds = inRounds(), no = (): Promise<never> => Promise.reject(new Error('Not asked here.'));
    desk = await openPyDesk({
      folder: at, photos: ['mug', 'bowl'].map((name) => join(SAMPLES, `sample-product-${name}.jpg`)),
      tools: { name: 'cards', find: no, cutout: no, more: { ...moreTools(letters), ...setTools({ know: knowBy(standsOut), close: () => undefined }, rounds), ...layeredTools(boxes, rounds), edge: edgeTool({ ...thisMac, lacks: () => 'networks' }) }, close: () => { letters.close(); boxes.close(); } },
    });
    await run(BEGIN);
    for (const [name, bytes] of Object.entries(asPhotoshopHasIt(readFileSync(join(at, 'work', 'card.psd'))))) writeFileSync(join(at, 'given', name), bytes);
  }, 60_000);
  afterAll(async () => { await desk.close(); rmSync(at, { recursive: true, force: true }); });

  it('lists its layers, and with other words in one of them every other layer is as it was, to the byte', async () => {
    const said = await facts<{ layers: unknown[]; told: string; read: string; same: Record<string, boolean>; old: boolean }>(`
card, given = cg.layered('card.psd'), open('card.psd', 'rb').read()
layers = [(one.name, one.kind, one.text, one.group, one.hidden, one.place[:2]) for one in card.layers]
card.set({'Title': 'Clay bowl'}).save('bowl.psd')
was, now = read('card.psd'), read('bowl.psd')
say(layers=layers, told=card.find('Title').text, read=now['Title'].text, same={name: alike(was[name], now[name]) for name in was}, old=open('card.psd', 'rb').read() == given)`);
    expect(said.layers).toEqual([
      ['Price', 'text', '$24', null, false, [30, 360]], ['Title', 'text', 'Speckled mug', null, false, [30, 300]], ['Offer', 'group', null, null, false, [250, 20]], ['Badge', 'text', 'New', 'Offer', false, [262, 34]],
      ['Plate', 'picture', null, 'Offer', false, [250, 20]], ['Photo', 'picture', null, null, false, expect.any(Array)], ['Ground', 'picture', null, null, false, [0, 0]],
    ]);
    expect([said.told, said.read, said.old]).toEqual(['Clay bowl', 'Clay bowl', true]);
    expect(said.same).toEqual({ Ground: true, Photo: true, Offer: true, Plate: true, Badge: true, Title: false, Price: true });
  });

  it('puts the thing of another photo where the old one stood, hides a badge with its plate, and moves a layer', async () => {
    const said = await facts<{ clear: number; color: number[]; feet: number[]; hidden: string[]; title: number[]; same: boolean[]; shown: number[] }>(`
card = cg.layered('card.psd').set({'Photo': 'bowl.png', 'Badge': None}).move('Title', at=(40, 310))
photo, was = card.find('Photo'), cg.layered('card.psd')
x0, y0, x1, y1 = photo.place
now = card.find('Photo').img
say(clear=now[:6, :6, 3].max(), color=now[now[..., 3] == 255].mean(0).tolist(), feet=[y1, was.find('Photo').place[3]], hidden=[one.name for one in card.layers if one.hidden], title=card.find('Title').place[:2],
    same=[one.place == was.find(one.name).place for one in card.layers if one.name not in ('Photo', 'Title', 'Offer')], shown=card.img[40, 300].tolist())`);
    expect(said.clear).toBe(0);
    expect(said.color[0]! - said.color[2]!).toBeGreaterThan(60);
    expect(Math.abs(said.feet[0]! - said.feet[1]!)).toBeLessThanOrEqual(1);
    expect(said.hidden.sort()).toEqual(['Badge', 'Plate']);
    expect([said.title, said.shown]).toEqual([[40, 310], [240, 233, 222, 255]]);
    expect(said.same.every(Boolean)).toBe(true);
  });

  it('reaches each of two groups of one name by a number, hides one of them and moves the other', async () => {
    const said = await facts<{ names: string[]; hidden: string[]; places: number[][] }>(`
two = cg.doc(360, 440); two.add(ground, 'Ground')
for n in range(2): two.group([two.add(plate, f'Part {n}', at=(20 + 150 * n, 20))], 'Box')
two.save('twins.psd')
twins = cg.layered('twins.psd').set({'Box 1': None}).move('Box 2', at=(40, 60))
say(names=[(one.name, one.group) for one in twins.layers], hidden=[one.name for one in twins.layers if one.hidden], places=[one.place[:2] for one in twins.layers if one.kind == 'group'])`);
    expect(said.names).toEqual([['Box 1', null], ['Part 1', 'Box 1'], ['Box 2', null], ['Part 0', 'Box 2'], ['Ground', null]]);
    expect([said.hidden, said.places]).toEqual([['Box 1', 'Part 1'], [[170, 20], [40, 60]]]);
  });

  it('says what is to be looked at in a photo also where it went into a card or into the rows of a list', async () => {
    const start = "bowl, mug = cg.photos(['bowl.png', 'mug.png'])\nbowl.doubt = 'its rim may be cut off'\n", noteOf = async (code: string): Promise<string> => (await run(start + code)).finished?.note ?? 'nothing';
    const put = "card = cg.layered('card.psd').set({'Photo': bowl})\n";
    expect(await noteOf(`${put}cg.finish(card, 'A card.')`)).toMatch(/Look at: .*bowl\.png: its rim may be cut off/u);
    expect(await noteOf(`${put}cg.finish(card.set({'Photo': mug}), 'A card.')`)).not.toContain('rim');
    expect(await noteOf("cg.finish(cg.variants('card.psd', [{'Title': 'Bowl', 'Photo': bowl}, {'Title': 'Mug', 'Photo': mug}], name='{Title}', files='psd'), 'Two cards.')")).toMatch(/Look at: Bowl[^;]*its rim may be cut off/u);
  });

  it('makes one result for each of 50 rows, each with its own words, and names the two that cannot be made with why', async () => {
    const said = await facts<{ many: number; wrong: string[]; left: [string, string][]; sizes: number[][]; hidden: boolean[]; photos: number }>(`
rows = [{'sku': f'A-{n + 1}', 'title': f'{("Clay bowl", "Speckled mug")[n % 2]} no. {n + 1}', 'price': f'\${n + 12}', 'photo': ('bowl', 'mug.png')[n % 2], 'badge': 'New' if n % 3 else ''} for n in range(50)]
rows[16]['title'], rows[33]['photo'] = 'This name goes on and on, ' * 12, 'teapot.jpg'
with open('list.csv', 'w', newline='') as file:
    out = csv.DictWriter(file, list(rows[0])); out.writeheader(); out.writerows(rows)
made, wrong = cg.variants('card.psd', 'list.csv', files=('psd', 'jpg')), []
for one in made:
    layers, row = read(one.files[0]), rows[int(one.name.split('-')[1]) - 1]
    if [layers['Title'].text.replace('\\r', ' '), layers['Price'].text, layers['Badge'].is_visible(), one.row['sku']] != [row['title'], row['price'], bool(row['badge']), one.name]: wrong.append(one.name)
say(many=len(made), wrong=wrong, left=[(one.name, one.why) for one in made.left], sizes=[cg.open(made[n].files[1]).shape[:2] for n in (0, 47)], photos=float(np.abs(made[0].img.astype(int) - made[1].img)[60:260].mean()))`);
    expect([said.many, said.wrong]).toEqual([48, []]);
    expect(said.left).toEqual([['A-17', expect.stringContaining('too long for its place')], ['A-34', expect.stringContaining('teapot.jpg')]]);
    expect(said.sizes).toEqual([[440, 360], [440, 360]]);
    expect(said.photos).toBeGreaterThan(5);
  });

  it('hands all of them over with what was left out, tells of words that can hardly be read, and lays a card out in another size', async () => {
    const { finished, stepsEnd } = await desk.run(`
some = cg.variants(page, [{'Title': 'Dark', 'Ground': '#302a26', 'Photo': 'mug.png'}, {'Title': 'Light', 'Photo': 'mug.png'}, {'Title': 'None', 'Photo': 'none.jpg'}], name='{Title}', sizes=['360x440', '440x360'])
assert [one.img.shape[:2] for one in some] == [(440, 360), (360, 440)] * 2, [one.img.shape for one in some]
assert [bool(one.doubt) for one in some] == [True, True, False, False], [one.doubt for one in some]
cg.finish(some, 'Two cards.')`);
    expect(finished?.files.slice(0, 8)).toEqual(['Dark-360x440', 'Dark-440x360', 'Light-360x440', 'Light-440x360'].flatMap((name) => [`${name}.psd`, `${name}.jpg`]));
    expect(finished?.note).toMatch(/^Two cards\. .*Left out: .*None-360x440: .*none\.jpg.*; None-440x360: /u);
    expect(stepsEnd.map(({ certain, tool, went }) => [tool, went, certain]).at(-1)).toEqual(['variants', 'unknown', false]);
  });

  it('makes the other rows where the photo of one cannot be read, and says so of a card that cannot', async () => {
    const whole = readFileSync(join(SAMPLES, 'sample-product-mug.jpg')), bad = { 'cut.jpg': whole.subarray(0, 20_000), 'empty.jpg': '', 'notes.jpg': 'no picture', 'bad.psd': readFileSync(join(at, 'work', 'card.psd')).subarray(0, 900), 'void.psd': '' };
    for (const [name, bytes] of Object.entries(bad)) writeFileSync(join(at, 'given', name), bytes);
    try {
      const { finished } = await run("made = cg.variants('card.psd', [{'Title': name, 'Photo': f'{name}.{ending}'} for name, ending in (('mug', 'png'), ('cut', 'jpg'), ('empty', 'jpg'), ('notes', 'jpg'), ('bowl', 'png'))], name='{Title}', files='jpg')\nassert [one.name for one in made] == ['mug', 'bowl'], made\ncg.finish(made, 'Cards.')");
      expect(finished?.files.slice(0, 2)).toEqual(['mug.jpg', 'bowl.jpg']);
      expect(finished?.note).toMatch(/Left out: .*cut-new: the photo cut\.jpg is damaged or not whole; empty-new: the photo empty\.jpg is empty; notes-new: the photo notes\.jpg is no picture that can be read here\.$/u);
      for (const [name, said] of [['bad.psd', ': This Photoshop file is damaged or cut off\\.'], ['void.psd', ' is empty\\.']] as const) for (const call of [`cg.layered('${name}')`, `cg.variants('${name}', [{'Title': 'One'}])`]) expect((await desk.run(call)).why).toMatch(new RegExp(`cg\\.\\w+: '${name}'${said}`, 'u'));
    } finally { for (const name of Object.keys(bad)) rmSync(join(at, 'given', name)); }
  });

  it('tells the person and the program of a price that went nowhere, and no more once it has its place', async () => {
    const cards = (put: string) => desk.run(`
rows = [{'sku': 'A-1', 'Title': 'Clay bowl', 'Retail': '31.50', 'Stock': '4'}, {'sku': 'A-2', 'Title': 'Blue mug', 'Retail': '18.00', 'Stock': '9'}]
made = cg.variants('card.psd', rows, files='psd'${put})
print([read(one.files[0])['Price'].text for one in made])
cg.finish(made, 'Two cards.')`), first = await cards(''), last = (all: CellResult): unknown => all.stepsEnd.map(({ certain, tool, went, why }) => [tool, went, certain, why]).at(-1);
    expect(first.printed).toContain("['$24', '$24']");
    expect(first.finished?.note).toMatch(/^Two cards\..* “Price” says “\$24” on all of them, as in card\.psd\. In the list “Retail” may belong there, and went nowhere\. Not used from the list: “Stock”\. The same on all of them, as in card\.psd: “Badge” \(“New”\)\./u);
    expect(last(first)).toEqual(['variants', 'on', true, expect.stringContaining('put={"Price": lambda row: "$" + row["Retail"]}')]);
    const second = await cards(`, put={"Price": lambda row: "$" + row["Retail"]}`);
    expect(second.printed).toContain("['$31.50', '$18.00']");
    expect(second.finished?.note).not.toMatch(/“Price” says|Retail/u);
    const standing = ({ stepsEnd }: CellResult): readonly string[] => stepsEnd.filter(({ tool, went }) => tool === 'variants' && went !== 'gone').map(({ why }) => why.slice(0, 20));
    expect(standing(second)).toEqual(standing(first).slice(0, -1));
    // A list without the sign, and a layer that is to stay.
    expect((await cards(`, put={"Price": "Retail"}`)).finished?.note).toContain('“Price” had “$24” in card.psd, and the list has bare numbers, so it says “31.50”.');
    expect(standing(await cards(`, put={"Price": None}`))).toEqual(standing(second));
  });

  it('cuts no price at its comma, names a row that nobody can read, and tells where a row says nothing of a layer', async () => {
    const said = await facts<{ prices: Record<string, string>; left: string[][]; stays: string[] }>(`
with open('comma.csv', 'w') as file: file.write('sku,Title,Price\\nC-1,Clay bowl,1,299\\nC-2,Blue mug,899\\nC-3,Vase, tall,$30\\nC-4,Oak plate,2,450.00\\n')
made = cg.variants('card.psd', 'comma.csv', files='psd')
some = cg.variants('card.psd', [{'Title': 'One', 'Price': '$5', 'Body': 'long ' * 2000}, {'Title': 'Two'}], files='psd')
say(prices={one.name: read(one.files[0])['Price'].text for one in made}, left=[(one.name, one.why) for one in made.left], stays=[one.doubt for one in some])`);
    expect(said.prices).toEqual({ 'C-1': '1,299', 'C-2': '899', 'C-4': '2,450.00' });
    expect(said.left).toEqual([['C-3', expect.stringContaining('“Vase”, “tall”, “$30”')]]);
    expect(said.stays).toEqual(['', expect.stringContaining('“Price” says “$24” there, as in card.psd')]);
  });

  it('hands over no picture with the old words of a card that it cannot draw, and makes its layered files all the same', async () => {
    const said = await facts<{ text: string; same: boolean[]; told: string[]; inside: number[][]; made: string[][]; left: string[][]; pictures: string }>(`
from PIL import Image
def inside(name): return sorted({*np.unique(np.array(Image.open(name))).tolist()})
card = cg.layered('tint.psd').set({'Price': '$99'})
was, now = read('../given/tint.psd'), read(card.save('new.psd'))
made = cg.variants('tint.psd', [{'sku': 'T-1', 'Title': 'Clay bowl', 'Price': '$5', 'Photo': 'bowl.png'}, {'sku': 'T-2', 'Title': 'Blue mug', 'Price': ''}, {'sku': 'T-3', 'Title': 'x', 'Photo': 'none.jpg'}], files='psd')
say(text=now['Price'].text, same=[alike(was[name], now[name]) for name in was if name != 'Price'], told=[refused(lambda: card.img), refused(lambda: cg.open('new.psd'))], inside=[inside('new.psd'), inside(made[0].files[0])],
    made=[[read(one.files[0])['Title'].text, *[layer.name for layer in PSDImage.open(one.files[0]).descendants() if not layer.visible]] for one in made], left=[(one.name, one.why) for one in made.left], pictures=refused(lambda: cg.variants('tint.psd', [{'Title': 'x'}])))`);
    expect([said.text, said.same.every(Boolean), said.inside]).toEqual(['$99', true, [[255], [255]]]);
    expect(said.told).toEqual([expect.stringMatching(/cannot draw it: “Tint”.*\.img is not there/u), expect.stringContaining('no finished picture')]);
    expect(said.made).toEqual([['Clay bowl'], ['Blue mug', 'Price']]);
    expect(said.left).toEqual([['T-3', expect.stringContaining('none.jpg')]]);
    expect(said.pictures).toMatch(/cannot draw this card.*“Tint”.*files="psd"/u);
    const { finished } = await desk.run("cg.finish(card, 'It costs $99 now.')");
    expect(finished?.files.filter((name) => !name.endsWith('.psd'))).toEqual([]);
    expect(finished?.note).toMatch(/^It costs \$99 now\..* There is no finished picture of tint\.psd as it is now, for the app cannot draw it: “Tint”/u);
  });

  it('puts a picture into a smart object that holds a layered file, and opens the larger kind of file, and one without a ground, with its own colors', async () => {
    const said = await facts<{ place: number[]; color: number[]; large: number[][]; files: string[]; clear: number[][] }>(`
page = cg.doc(200, 120); page.add(np.full((60, 100, 4), (200, 60, 50, 128), np.uint8), 'Plate', at=(50, 30)); page.add(cg.text('$24', 30, '#102030'), 'Price', at=(60, 40)); page.save('clear.psd')
half = cg.variants('clear.psd', [{'Price': '$5'}], name=['half'], files=('psd', 'png'))[0]
card = cg.layered('smart.psd').set({'Logo': 'bowl.png'})
made, large = card.find('Logo'), cg.variants('large.psb', [{'Title': 'Clay bowl'}], name=['large one'])[0]
say(place=made.place, color=made.img[8:36, 8:28, :3].mean((0, 1)).tolist(), large=[large.img.shape[:2], cg.open(large.files[1]).shape[:2], cg.layered('large.psb').img.shape[:2]], files=large.files, clear=[one[35, 60].tolist() for one in (cg.open('clear.psd'), half.img, cg.open(half.files[1]))])`);
    expect(said.place).toEqual([20, 20, 56, 64]);
    expect(said.color[1]!).toBeGreaterThan(70);
    expect(said.large).toEqual([[440, 360], [440, 360], [440, 360]]);
    expect(said.files).toEqual(['large one.psb', 'large one.jpg']);
    for (const [red, green, blue, cover] of said.clear) expect(Math.max(Math.abs(red! - 200), Math.abs(green! - 60), Math.abs(blue! - 50), Math.abs(cover! - 128))).toBeLessThanOrEqual(4);
  });

  it('sets words as large as a place holds, in the lines that suit them, and refuses what has no room', async () => {
    const said = await facts<{ big: number[]; small: number[]; kind: string }>(`
place = (20, 20, 220, 120)
def ends(words, **how): img, (x, y) = cg.fit(words, place, **how); return [x, y, x + img.shape[1], y + img.shape[0]]
long = 'Fresh bread from our own oven every morning'
page = cg.doc(240, 140); img, spot = cg.fit(long, place, lines=3, at=(0, 0)); page.add(img, 'Words', at=spot); page.save('words.psd')
say(big=ends(long, lines=3), small=ends(long), kind=read('words.psd')['Words'].kind)`);
    for (const [x0, y0, x1, y1] of [said.big, said.small]) expect(x0! >= 20 && y0! >= 20 && x1! <= 220 && y1! <= 120).toBe(true);
    expect(said.big[3]! - said.big[1]!).toBeGreaterThan(3 * (said.small[3]! - said.small[1]!));
    expect(said.kind).toBe('type');
    for (const [code, why] of [['cg.fit(long * 9, (0, 0, 30, 12))', 'no room for these words'], ["cg.layered('card.psd').set({'Titel': 'x'})", 'no layer is called'], ["cg.layered('card.psd').set({'Title': 'much too long ' * 40})", 'too long for its place'], ["cg.variants('card.psd', [{'x': 'y'}])", 'no column goes to a layer'], ["cg.variants('card.psd', 'none.csv')", 'the name of a list']] as const) expect((await desk.run(code)).why).toContain(why);
  });
});
