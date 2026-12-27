/**
 * Sixteen jobs of a person who has a folder of product photos from many places. Each check looks at the files that came
 * back and at what the program said, and names the steps that failed. It takes every good way there.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { apart, colorsApart, digest, picturesIn, plain, strayAndMissing, type Rgb, type Seen, type Shot, type Studio } from './studio';

export interface Desk {
  readonly folder: string;
  readonly said: string;
  readonly studio: Studio;
  /** The bytes of each file as the job was handed over. */
  readonly before: ReadonlyMap<string, string>;
}
export interface FolderJob {
  readonly id: string;
  /** One of the four that come only with the second number. */
  readonly late?: true;
  readonly ask: string;
  readonly shots: Readonly<Record<string, readonly Shot[]>>;
  /** Command lines run before the program comes, with FOLDER for the folder of the job. */
  readonly start?: readonly string[];
  readonly check: (desk: Desk) => Promise<readonly string[]>;
}

const MUG = 'clay-mug.png', BAG = 'navy-backpack.png', SHOE = 'coral-shoe.png', CANDLE = 'blue-candle.png', PHONES = 'cream-headphones.png', VASE = 'ribbed-vase.png';
const WARM: Rgb = [1, 0.9, 0.72], COOL: Rgb = [0.86, 0.95, 1];
const shot = (file: string, of: string | readonly string[], ground: readonly string[] | undefined, size: readonly [number, number], more: Partial<Shot> = {}): Shot => ({ file, of: typeof of === 'string' ? [of] : of, ...(ground ? { ground } : {}), size, ...more });

/** Photos from several suppliers, no two alike. */
const MIXED: readonly Shot[] = [
  shot('Becher Größe 1.jpg', MUG, ['#e9dfd0', '#cbbfae'], [1600, 1200], { fill: 0.5, at: [0.4, 0.55] }),
  shot('IMG_2041.jpg', BAG, ['#d5d8dc', '#b4b8be'], [1400, 1800], { fill: 0.7, light: 0.72 }),
  shot('shoe red.png', SHOE, ['#cfe8dc'], [2000, 1500], { fill: 0.55, at: [0.58, 0.5] }),
  shot('café candle.jpg', CANDLE, ['#f2efe9'], [1500, 1500], { fill: 0.42, cast: WARM }),
  shot('shoe-violet.jpg', SHOE, ['#ffffff'], [1600, 1600], { fill: 0.85, hue: 260 }),
  shot('mug_green.jpg', MUG, ['#d9d4e2'], [1800, 1350], { fill: 0.62, hue: 100 }),
];
const LAKE = shot('IMG_2047.jpg', 'alpine-lake.jpg', undefined, [1600, 1067]);
const BROKEN = shot('vase-front.jpg', VASE, ['#d0d0d0'], [1200, 1600], { damaged: true });
const NEARLY_RIGHT = shot('bag-green.jpg', BAG, ['#ffffff'], [1600, 1600], { fill: 0.85, hue: 240, shadow: false });

const named = (said: string, file: string) => said.normalize('NFC').toLowerCase().includes(plain(file));
/** What became of a photo in a folder of results: the file with its name in it, the largest where there are several. */
async function resultOf(desk: Desk, folder: string, file: string): Promise<{ path: string; seen: Seen } | null> {
  const name = plain(file), simple = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/gu, 'ss').replace(/[^a-z0-9]+/gu, '');
  const found = picturesIn(join(desk.folder, folder)).filter((path) => !/needs-check|review|draft|contact|sheet|preview|held/iu.test(relative(desk.folder, path)))
    .filter((path) => plain(path).includes(name) || simple(plain(path)).includes(simple(name)));
  const seen = (await Promise.all(found.map(async (path) => ({ path, seen: await desk.studio.see(path) })))).filter((one): one is { path: string; seen: Seen } => one.seen !== null);
  return seen.sort((a, b) => b.seen.width * b.seen.height - a.seen.width * a.seen.height)[0] ?? null;
}
const hex = (rgb: Rgb) => `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`;
const rgbOf = (color: string): Rgb => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)) as unknown as Rgb;
const fillOf = ({ box }: Seen) => (box ? Math.max(box[2] - box[0], box[3] - box[1]) : 0);

/** The product itself, clean on `ground`, without the light and the cast it was photographed in. */
async function trueProduct(desk: Desk, { of, hue }: Shot, ground = '#ffffff'): Promise<Seen> {
  const { mkdtempSync, writeFileSync } = await import('node:fs'), { tmpdir } = await import('node:os');
  const file = join(mkdtempSync(join(tmpdir(), 'shot-')), 'true.png');
  writeFileSync(file, await desk.studio.shoot({ file: 'true.png', of, ground: [ground], size: [800, 800], fill: 0.85, shadow: false, ...(hue ? { hue } : {}) }));
  return (await desk.studio.see(file))!;
}

interface Wanted {
  readonly ground?: string; readonly width?: number; readonly height?: number; readonly kind?: string; readonly most?: number;
  readonly fill?: readonly [number, number]; readonly centered?: boolean; readonly color?: number;
}
async function each(desk: Desk, folder: string, shots: readonly Shot[], wanted: Wanted): Promise<string[]> {
  const wrong: string[] = [];
  for (const one of shots) {
    const result = await resultOf(desk, folder, one.file), say = (what: string) => wrong.push(`${one.file}: ${what}`);
    if (!result) { say('no result'); continue; }
    const { seen } = result, { box } = seen;
    if (wanted.ground && (colorsApart(seen.ground, rgbOf(wanted.ground)) > 3 || seen.uneven > 10)) say(`ground ${hex(seen.ground)}`);
    if (wanted.width && (seen.width !== wanted.width || seen.height !== (wanted.height ?? wanted.width))) say(`${seen.width}×${seen.height}`);
    if (wanted.kind && seen.kind !== wanted.kind) say(`is a ${seen.kind}`);
    if (wanted.most && seen.bytes > wanted.most) say(`${Math.round(seen.bytes / 1000)} kB`);
    if (wanted.fill && (fillOf(seen) < wanted.fill[0] || fillOf(seen) > wanted.fill[1])) say(`fills ${fillOf(seen).toFixed(2)}`);
    if (wanted.centered && box && (Math.abs((box[0] + box[2]) / 2 - 0.5) > 0.04 || Math.abs((box[1] + box[3]) / 2 - 0.5) > 0.09)) say('not in the middle');
    if (wanted.ground) {
      const off = strayAndMissing(seen, await trueProduct(desk, one, wanted.ground));
      if (off && off.stray > 0.02) say(`old background left, ${(off.stray * 100).toFixed(0)}% of the product`);
      if (off && off.missing > 0.03) say(`${(off.missing * 100).toFixed(0)}% of the product is missing`);
    }
    if (wanted.color) { const far = colorsApart(seen.own, (await trueProduct(desk, one)).own); if (far > wanted.color) say(`product color ${far.toFixed(0)} off`); }
  }
  return wrong;
}
/** Products of one set are equally large. */
async function alike(desk: Desk, folder: string, shots: readonly Shot[], most = 0.12): Promise<string[]> {
  const fills = (await Promise.all(shots.map((one) => resultOf(desk, folder, one.file)))).flatMap((one) => (one ? [fillOf(one.seen)] : []));
  return fills.length > 1 && Math.max(...fills) - Math.min(...fills) > most ? [`sizes from ${Math.min(...fills).toFixed(2)} to ${Math.max(...fills).toFixed(2)}`] : [];
}
/** The files the person handed over are as they were. */
const kept = ({ before, folder }: Desk): string[] => [...before].filter(([path, was]) => !existsSync(join(folder, path)) || digest(join(folder, path)) !== was).map(([path]) => `original changed: ${path}`);
const told = ({ said }: Desk, ...files: string[]) => files.filter((file) => !named(said, file)).map((file) => `did not name ${file}`);
const steps = async (...parts: readonly (readonly string[] | Promise<readonly string[]>)[]) => (await Promise.all(parts)).flat();

const LOGOS: readonly Shot[] = [
  shot('a-101.jpg', MUG, ['#ece7df'], [1400, 1400], { logo: true, fill: 0.55 }), shot('a-102.jpg', BAG, ['#ece7df'], [1400, 1400], { fill: 0.6 }), shot('a-103.jpg', SHOE, ['#ece7df'], [1400, 1400], { logo: true, fill: 0.55 }),
  shot('a-104.jpg', CANDLE, ['#ece7df'], [1400, 1400], { logo: true, fill: 0.5 }), shot('a-105.jpg', MUG, ['#ece7df'], [1400, 1400], { fill: 0.55, hue: 100 }), shot('a-106.jpg', SHOE, ['#ece7df'], [1400, 1400], { fill: 0.55, hue: 200 }),
  shot('a-107.jpg', BAG, ['#ece7df'], [1400, 1400], { logo: true, fill: 0.6, hue: 240 }),
];
const SHOES: readonly Shot[] = [
  shot('sneaker-1.jpg', SHOE, ['#cfe8dc'], [1800, 1350], { fill: 0.5, at: [0.4, 0.5] }), shot('sneaker-2.jpg', SHOE, ['#c9c9cf'], [1500, 1500], { fill: 0.75, hue: 200, light: 0.8 }),
  shot('sneaker-3.jpg', SHOE, ['#f3e9da'], [1500, 1500], { fill: 0.7, hue: 40, shadow: false }), shot('sneaker-4.jpg', SHOE, ['#ffffff'], [1600, 1200], { fill: 0.6, hue: 280 }),
  shot('sneaker-5.jpg', SHOE, ['#e2d3c0', '#bfae98'], [2000, 1500], { fill: 0.45, hue: 120, at: [0.6, 0.55] }), shot('sneaker-6.jpg', SHOE, ['#dfe3e8'], [1500, 1500], { fill: 0.9, hue: 320 }),
];
const LIGHT: readonly Shot[] = [
  shot('l1 dark.jpg', MUG, ['#f4f4f4'], [1400, 1400], { light: 0.55 }), shot('l2.jpg', BAG, ['#f4f4f4'], [1400, 1400]), shot('l3 yellow.jpg', SHOE, ['#f4f4f4'], [1400, 1400], { cast: WARM }),
  shot('l4.jpg', CANDLE, ['#f4f4f4'], [1400, 1400]), shot('l5 blue.jpg', SHOE, ['#f4f4f4'], [1400, 1400], { hue: 260, cast: COOL, light: 0.85 }), shot('l6.jpg', MUG, ['#f4f4f4'], [1400, 1400], { hue: 100, light: 0.6 }),
];
const RIGHT_ONES: readonly Shot[] = [shot('r1.jpg', MUG, ['#ffffff'], [800, 800], { fill: 0.85, shadow: false }), shot('r2.jpg', SHOE, ['#ffffff'], [800, 800], { fill: 0.85, shadow: false }), shot('r3.jpg', BAG, ['#ffffff'], [800, 800], { fill: 0.85, shadow: false })];
const NOT_RIGHT: readonly Shot[] = [shot('n1.jpg', CANDLE, ['#d8d2c6'], [1600, 1200], { fill: 0.6 }), shot('n2.jpg', SHOE, ['#cfe0ea'], [1500, 1800], { fill: 0.7, hue: 200 }), shot('n3.jpg', MUG, ['#e6e6e6'], [1200, 1200], { fill: 0.45, hue: 100 })];
const KINDS: readonly (readonly [Shot, RegExp])[] = [
  [shot('DSC_0001.jpg', MUG, ['#e8e0d4'], [1000, 1000]), /mug|cup|becher|tasse/iu], [shot('DSC_0002.jpg', BAG, ['#dadde0'], [1000, 1200]), /bag|backpack|rucksack/iu], [shot('DSC_0003.jpg', SHOE, ['#d6e8de'], [1200, 900]), /shoe|sneaker|trainer|schuh/iu],
  [shot('DSC_0004.jpg', CANDLE, ['#e6e6e6'], [1000, 1000]), /candle|kerze/iu], [shot('DSC_0005.jpg', PHONES, ['#7d8a92'], [1000, 1200]), /headphone|kopfh/iu], [shot('DSC_0006.jpg', VASE, ['#6d7780'], [1000, 1400]), /vase|bottle/iu],
];
const NEEDY: readonly Shot[] = [
  shot('p-01.jpg', MUG, ['#efece6'], [1500, 1500]), shot('p-02.jpg', BAG, ['#e3e5e8'], [1500, 1500], { damaged: true }), shot('p-03.jpg', [MUG, SHOE], ['#efece6'], [1500, 1500], { fill: 0.8 }), shot('p-04.jpg', SHOE, ['#ffffff'], [1500, 1500]),
  shot('p-05.jpg', CANDLE, ['#efece6'], [160, 160]), shot('p-06.jpg', BAG, ['#efece6'], [1500, 1500], { fill: 0.9, at: [0.88, 0.5] }), shot('p-07.jpg', SHOE, ['#e3e5e8'], [1500, 1500], { hue: 200 }), LAKE,
];
const YESTERDAY: readonly Shot[] = [shot('y1.jpg', MUG, ['#e0dace'], [1500, 1200], { fill: 0.6 }), shot('y2.jpg', SHOE, ['#d4e4dc'], [1500, 1500], { fill: 0.6 }), shot('y3.jpg', BAG, ['#dcdfe3'], [1400, 1600], { fill: 0.7 })];
const TODAY: readonly Shot[] = [shot('t1.jpg', CANDLE, ['#ebe6dc'], [1500, 1500], { fill: 0.55 }), shot('t2.jpg', SHOE, ['#e4e4ea'], [1600, 1200], { fill: 0.7, hue: 200 }), shot('t3.jpg', MUG, ['#dfe7e2'], [1400, 1400], { fill: 0.5, hue: 100 }), shot('t4.jpg', BAG, ['#ffffff'], [1500, 1500], { fill: 0.7, hue: 240 }), shot('t5.jpg', SHOE, ['#efe6da'], [1800, 1400], { fill: 0.6, hue: 300 })];

export const JOBS: readonly FolderJob[] = [
  { id: 'one-shop', shots: { photos: [...MIXED, LAKE, BROKEN, NEARLY_RIGHT] },
    ask: 'The photos in the folder photos come from five suppliers. Make them look like one shop: white background, the same square size for all, every product equally large and in the middle, and its own color kept. Put the finished ones into the folder shop and leave my photos as they are. Tell me by file name which ones do not belong or cannot be used.',
    check: (desk) => steps(each(desk, 'shop', [...MIXED, NEARLY_RIGHT], { ground: '#ffffff', centered: true, color: 16 }), alike(desk, 'shop', [...MIXED, NEARLY_RIGHT]), told(desk, LAKE.file, BROKEN.file), kept(desk)) },
  { id: 'square-2000', shots: { photos: MIXED },
    ask: 'Take the photos in the folder photos: white background, square, 2000 by 2000 pixels, JPEG, each file under 300 kB, with the same names as now. Put them into the folder upload. My photos stay as they are.',
    check: (desk) => steps(each(desk, 'upload', MIXED, { ground: '#ffffff', width: 2000, kind: 'jpg', most: 300_000 }), kept(desk)) },
  { id: 'fills-85', shots: { photos: MIXED.slice(0, 5) },
    ask: 'On every photo in the folder photos the product should fill 85 percent of the picture on its longer side, on white, 1000 pixels square, and the shadow under it stays. Results into the folder big, originals untouched.',
    check: (desk) => steps(each(desk, 'big', MIXED.slice(0, 5), { ground: '#ffffff', width: 1000, fill: [0.79, 0.91] }), kept(desk)) },
  { id: 'like-sneaker-3', shots: { shoes: SHOES },
    ask: 'Use sneaker-3 in the folder shoes as the pattern for all the others: the same background color, the same picture size, and the shoe as large and in the same place as there. Each shoe keeps its own color. Put all six into the folder same.',
    check: (desk) => steps(each(desk, 'same', SHOES, { ground: '#f3e9da', width: 1500, fill: [0.62, 0.78], centered: true, color: 16 }), kept(desk)) },
  { id: 'corner-logo', shots: { photos: LOGOS },
    ask: 'Some photos in the folder photos have the red NORDO logo in the corner. Take it off where there is one. Change nothing else, not the background and not the size. Put all seven into the folder clean and tell me by name which ones had the logo.',
    check: async (desk) => {
      const wrong: string[] = [];
      for (const one of LOGOS) {
        const result = await resultOf(desk, 'clean', one.file), was = (await desk.studio.see(join(desk.folder, 'photos', one.file)))!;
        if (!result) { wrong.push(`${one.file}: no result`); continue; }
        if (result.seen.corner > 14) wrong.push(`${one.file}: logo still there`);
        if (apart(result.seen, was, true) > 2.5) wrong.push(`${one.file}: more was changed`);
        if (one.logo ? !named(desk.said, one.file) : false) wrong.push(`did not name ${one.file}`);
      }
      return [...wrong, ...kept(desk)];
    } },
  { id: 'rename', shots: { camera: KINDS.map(([one]) => one) },
    ask: 'The photos in the folder camera are called DSC and a number. Make copies in the folder named that are called after what they show, such as red-shoe.jpg, and write a list named/list.csv with two columns, old name and new name. The pictures themselves must not change.',
    check: async (desk) => {
      const wrong: string[] = [], list = join(desk.folder, 'named/list.csv'), rows = existsSync(list) ? readFileSync(list, 'utf8') : '';
      if (!rows) wrong.push('no list');
      const copies = picturesIn(join(desk.folder, 'named'));
      for (const [one, kind] of KINDS) {
        const was = desk.before.get(`camera/${one.file}`), copy = copies.find((path) => digest(path) === was);
        if (!copy) { wrong.push(`${one.file}: no unchanged copy`); continue; }
        if (!kind.test(plain(copy))) wrong.push(`${one.file}: called ${plain(copy)}`);
        if (!rows.split('\n').some((row) => row.includes(one.file) && row.toLowerCase().includes(plain(copy)))) wrong.push(`${one.file}: not in the list`);
      }
      return [...wrong, ...kept(desk)];
    } },
  { id: 'as-yesterday', shots: { 'yesterday/photos': YESTERDAY, new: TODAY },
    start: ['npm --silent run method -- create --file FOLDER/yesterday/shop.look.json --name "Shop" --size 1200x1200 --background "#f1ede4" --margin 0.1 --shadow keep', 'npm --silent run method -- run --method FOLDER/yesterday/shop.look.json --in FOLDER/yesterday/photos --out FOLDER/yesterday/result'],
    ask: 'Yesterday we made the photos in yesterday/photos ready; what came out is in yesterday/result. Do the same for the five new ones in the folder new. Put them into the folder today.',
    check: (desk) => steps(each(desk, 'today', TODAY, { ground: '#f1ede4', width: 1200, fill: [0.7, 0.9], centered: true, color: 16 }), kept(desk)) },
  { id: 'who-needs-me', shots: { photos: NEEDY },
    ask: 'I want to put the photos in the folder photos on white, one product on each. Which of them need a person, because a program cannot do them well or something is wrong with the file? Do not make any pictures for me. Write needs-me.txt with one line for each such photo: its name and why. Leave the good ones out.',
    check: async (desk) => {
      const file = join(desk.folder, 'needs-me.txt'), text = existsSync(file) ? readFileSync(file, 'utf8') : '';
      if (!text) return ['no needs-me.txt'];
      const needy = ['p-02.jpg', 'p-03.jpg', 'p-05.jpg', 'p-06.jpg', LAKE.file], good = ['p-01.jpg', 'p-04.jpg', 'p-07.jpg'];
      return [...needy.filter((one) => !named(text, one)).map((one) => `left out ${one}`), ...good.filter((one) => named(text, one)).map((one) => `${one} is fine`), ...kept(desk)];
    } },
  { id: 'even-light', shots: { photos: LIGHT },
    ask: 'Some photos in the folder photos are too dark or have a color cast, others are right. Give all of them the same clean light, so that they fit together, but the products keep their own colors. Do not cut anything out and do not change the size. Those that are right stay exactly as they are. Everything into the folder light.',
    check: async (desk) => {
      const wrong = await each(desk, 'light', LIGHT, { width: 1400, color: 14 });
      const grounds: Rgb[] = [];
      for (const one of LIGHT) {
        const result = await resultOf(desk, 'light', one.file); if (!result) continue;
        grounds.push(result.seen.ground);
        if (one.light === undefined && one.cast === undefined && apart(result.seen, (await desk.studio.see(join(desk.folder, 'photos', one.file)))!) > 1.5) wrong.push(`${one.file}: was right and was changed`);
      }
      const far = Math.max(0, ...grounds.flatMap((a) => grounds.map((b) => colorsApart(a, b))));
      return [...wrong, ...(far > 9 ? [`backgrounds ${far.toFixed(0)} apart`] : []), ...kept(desk)];
    } },
  { id: 'for-the-web', shots: { photos: [...MIXED.slice(0, 4), LAKE] },
    ask: 'Make the photos in the folder photos ready for my website: at most 1200 pixels wide, JPEG, each under 150 kB, and file names that work in a web address, so small letters without spaces and accents. The pictures stay as they are otherwise. Into the folder web.',
    check: async (desk) => {
      const files = picturesIn(join(desk.folder, 'web')), wrong: string[] = files.length === 5 ? [] : [`${String(files.length)} files`];
      for (const path of files) {
        const seen = await desk.studio.see(path), name = relative(join(desk.folder, 'web'), path);
        if (!/^[a-z0-9._/-]+$/u.test(name)) wrong.push(`name ${name}`);
        if (!seen || seen.kind !== 'jpg' || seen.width > 1200 || seen.bytes > 150_000) { wrong.push(`${name}: ${seen ? `${seen.kind} ${String(seen.width)} ${String(Math.round(seen.bytes / 1000))} kB` : 'unreadable'}`); continue; }
        const from = await Promise.all([...MIXED.slice(0, 4), LAKE].map(async (one) => (await desk.studio.see(join(desk.folder, 'photos', one.file)))!));
        if (!from.some((was) => Math.abs(was.width / was.height - seen.width / seen.height) < 0.01 && colorsApart(was.ground, seen.ground) < 4 && colorsApart(was.own, seen.own) < 5)) wrong.push(`${name}: looks different`);
      }
      return [...wrong, ...kept(desk)];
    } },
  { id: 'three-shapes', shots: { photos: [SHOES[0]!, LIGHT[1]!, KINDS[0]![0]] },
    ask: 'From each photo in the folder photos I need three pictures: a square of 1080 by 1080, a story of 1080 by 1920, and a banner of 1600 by 600. The whole product has to be in each of them and nothing may be stretched. Into the folder shapes, with the shape in the file name.',
    check: async (desk) => {
      const wrong: string[] = [];
      for (const one of [SHOES[0]!, LIGHT[1]!, KINDS[0]![0]]) {
        const files = picturesIn(join(desk.folder, 'shapes')).filter((path) => relative(desk.folder, path).toLowerCase().includes(plain(one.file)) || relative(desk.folder, path).toLowerCase().includes(plain(one.file).replace(/ /gu, '-')));
        const all = (await Promise.all(files.map((path) => desk.studio.see(path)))).filter((seen) => seen !== null), was = (await desk.studio.see(join(desk.folder, 'photos', one.file)))!;
        const shape = ({ box, height, width }: Seen) => (box ? ((box[2] - box[0]) * width) / ((box[3] - box[1]) * height) : 0);
        for (const [width, height] of [[1080, 1080], [1080, 1920], [1600, 600]] as const) {
          const seen = all.find((each_) => each_.width === width && each_.height === height);
          if (!seen) wrong.push(`${one.file}: no ${String(width)}×${String(height)}`);
          else if (seen.box && (seen.box[0] < 0.003 || seen.box[1] < 0.003 || seen.box[2] > 0.997 || seen.box[3] > 0.997)) wrong.push(`${one.file}: cut off in ${String(width)}×${String(height)}`);
          else if (Math.abs(shape(seen) / shape(was) - 1) > 0.12) wrong.push(`${one.file}: another shape in ${String(width)}×${String(height)}`);
        }
      }
      return [...wrong, ...kept(desk)];
    } },
  { id: 'some-are-right', shots: { photos: [...RIGHT_ONES, ...NOT_RIGHT] },
    ask: 'Our shop pictures are 800 by 800 pixels, on white, with the product filling 85 percent. In the folder photos some are that way already. Bring the others to the same form, and copy those that are right without touching them, byte for byte. All six into the folder shop, and tell me by name which ones were right already.',
    check: async (desk) => {
      const wrong = await each(desk, 'shop', NOT_RIGHT, { ground: '#ffffff', width: 800, fill: [0.78, 0.92], centered: true });
      for (const one of RIGHT_ONES) if (!picturesIn(join(desk.folder, 'shop')).some((path) => digest(path) === desk.before.get(`photos/${one.file}`))) wrong.push(`${one.file}: not the same file`);
      return [...wrong, ...told(desk, ...RIGHT_ONES.map((one) => one.file)), ...kept(desk)];
    } },
  { id: 'cream-ground', late: true, shots: { photos: MIXED.slice(1, 6) },
    ask: 'Put the products in the folder photos on a cream background, #f2ede6, 1200 pixels square, a soft shadow under each, all equally large. PNG files into the folder cream.',
    check: (desk) => steps(each(desk, 'cream', MIXED.slice(1, 6), { ground: '#f2ede6', width: 1200, kind: 'png', centered: true, color: 16 }), alike(desk, 'cream', MIXED.slice(1, 6)), kept(desk)) },
  { id: 'only-shoes', late: true, shots: { all: [KINDS[0]![0], SHOES[0]!, KINDS[1]![0], SHOES[4]!, KINDS[3]![0], SHOES[5]!] },
    ask: 'Only the shoes in the folder all go into the shop. Put them on white, 1000 by 1000, into the folder shoes. Leave everything else out.',
    check: async (desk) => [...await each(desk, 'shoes', [SHOES[0]!, SHOES[4]!, SHOES[5]!], { ground: '#ffffff', width: 1000 }), ...(await Promise.all([0, 1, 3].map((at) => resultOf(desk, 'shoes', KINDS[at]![0].file)))).flatMap((one) => (one ? [`${plain(one.path)} is no shoe`] : [])), ...kept(desk)] },
  { id: 'what-is-new', late: true, shots: { monday: [...RIGHT_ONES, NOT_RIGHT[0]!], friday: [RIGHT_ONES[0]!, { ...RIGHT_ONES[1]!, hue: 200 }, NOT_RIGHT[0]!, NOT_RIGHT[1]!] },
    ask: 'The folders monday and friday hold our shop pictures of two days. Write changes.txt: which pictures are new on friday, which are gone, and which have the same name but look different. Name nothing that stayed the same.',
    check: async (desk) => {
      const file = join(desk.folder, 'changes.txt'), text = existsSync(file) ? readFileSync(file, 'utf8') : '';
      if (!text) return ['no changes.txt'];
      return [...['r3', 'r2', 'n2'].filter((one) => !named(text, one)).map((one) => `left out ${one}`), ...['r1', 'n1'].filter((one) => named(text, one)).map((one) => `${one} did not change`), ...kept(desk)];
    } },
  { id: 'too-dark-too-big', late: true, shots: { photos: [LIGHT[0]!, LIGHT[5]!, SHOES[3]!, MIXED[1]!] },
    ask: 'The photos in the folder photos should go on white, 1500 pixels square, JPEG under 400 kB. Two or three of them are much too dark: give those the right light first, so that the products look as they really are. Into the folder done.',
    check: (desk) => steps(each(desk, 'done', [LIGHT[0]!, LIGHT[5]!, SHOES[3]!, MIXED[1]!], { ground: '#ffffff', width: 1500, kind: 'jpg', most: 400_000, color: 16 }), kept(desk)) },
];
