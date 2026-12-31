/** What cg.layered, cg.variants and the words of cg.fit make of a small card, with the app's own box behind them, which starts Electron. */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { canTestDesk } from '../pydesk/lockedPython';
import { openPyDesk, type CellResult, type PyDesk } from '../pydesk/pyDesk';
import { deskBoxes } from './pyDeskBoxes';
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
`;

describe.runIf(canTestDesk())('a layered file that is there', () => {
  let at = '', desk: PyDesk;
  const run = async (code: string): Promise<CellResult> => { const result = await desk.run(code); expect(result.why).toBeNull(); return result; };
  const facts = async <T>(code: string): Promise<T> => JSON.parse((await run(code)).printed.trim().split('\n').at(-1)!) as T;
  beforeAll(async () => {
    at = realpathSync(mkdtempSync(join(tmpdir(), 'py-layered-')));
    const letters = lettersInBox(), boxes = deskBoxes(2), rounds = inRounds(), no = (): Promise<never> => Promise.reject(new Error('Not asked here.'));
    desk = await openPyDesk({
      folder: at, photos: ['mug', 'bowl'].map((name) => join(SAMPLES, `sample-product-${name}.jpg`)),
      tools: { name: 'cards', find: no, cutout: no, more: { ...moreTools(letters), ...setTools({ know: knowBy(standsOut), close: () => undefined }, rounds), ...layeredTools(boxes, rounds) }, close: () => { letters.close(); boxes.close(); } },
    });
    await run(BEGIN);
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
some = cg.variants(page, [{'Title': 'Dark', 'Ground': '#302a26'}, {'Title': 'Light'}, {'Title': 'None', 'Photo': 'none.jpg'}], name='{Title}', sizes=['360x440', '440x360'])
assert [one.img.shape[:2] for one in some] == [(440, 360), (360, 440)] * 2, [one.img.shape for one in some]
assert [bool(one.doubt) for one in some] == [True, True, False, False], [one.doubt for one in some]
cg.finish(some, 'Two cards.')`);
    expect(finished?.files.slice(0, 8)).toEqual(['Dark-360x440', 'Dark-440x360', 'Light-360x440', 'Light-440x360'].flatMap((name) => [`${name}.psd`, `${name}.jpg`]));
    expect(finished?.note).toMatch(/^Two cards\. Left out: .*None-360x440: .*none\.jpg.*; None-440x360: /u);
    expect(stepsEnd.map(({ certain, tool, went }) => [tool, went, certain]).at(-1)).toEqual(['variants', 'unknown', false]);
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
