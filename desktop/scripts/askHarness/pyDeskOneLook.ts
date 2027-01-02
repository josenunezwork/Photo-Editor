/**
 * The seven sample photos in one look, and 50 cards from a list, with the real tools: where the things stand, and the seconds, first and out of the store. One line of JSON.
 *   npx vite-node desktop/scripts/askHarness/pyDeskOneLook.ts -- [--keep <folder>] [--plain] [--check]
 * --plain: without the finder by words, as on a Mac that has none.
 */
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { openPyDesk } from '../pydesk/pyDesk';
import { deskTools } from './pyDeskTools';
import { finderByWordsHere } from './shellModels';

const SAMPLES = resolve(import.meta.dirname, '../../../src/ui/hub/samples');

const BEGIN = `
import csv, json, time
def timed(work):
    began = time.perf_counter(); out = work()
    return out, round(time.perf_counter() - began, 2)
def look(): return cg.same(cg.photos(), ground='#2f9e6e', size=(1200, 1200), fills=0.7, foot=0.86, shadow=0)
`;
/** The place is read off the finished picture, by what differs from its one ground. */
const lookCell = (isCheck: boolean): string => `
made, first = timed(look)
${isCheck ? 'again = shaded = sheet = 0' : `_, again = timed(look)
soft, shaded = timed(lambda: cg.same(cg.photos(), ground='#f4f1ec', size=(1200, 1200), fills=0.7, foot=0.86))
page, sheet = timed(lambda: cg.sheet(soft))
cg.save(page, 'sheet.png')`}
photos = []
for one in made:
    img = one.img
    x, y, wide, high = cv2.boundingRect((np.abs(img[..., :3].astype(int) - img[0, 0, :3]).max(-1) > 40).astype(np.uint8))
    cut = cg.photos([one.name])[0].cut
    photos.append({'photo': one.name, 'edge': 'drawn' if cut.is_drawn else cut.why, 'fills': round(max(wide / img.shape[1], high / img.shape[0]), 4), 'foot': y + high, 'ground': img[0, 0].tolist()})
print('\\n' + json.dumps({'photos': photos, 'left': [one.name for one in made.left], 'seconds': {'first': first, 'again': again, 'with shadows': shaded, 'sheet': sheet}}))
`;
const cardsCell = (isCheck: boolean): string => `
${isCheck ? `page, ground = cg.doc(540, 675), np.full((675, 540, 4), (239, 233, 223, 255), np.uint8)
page.add(ground, 'Ground')
mug, at = cg.fit(cg.photos(['sample-product-mug.jpg'])[0].cut, (70, 140, 470, 470), at=(0.5, 1)); page.add(mug, 'Photo', at=at)
page.add(cg.text('Speckled mug', 40, '#2b2622', font='Georgia'), 'Title', at=(45, 515)); page.add(cg.text('$24', 30, '#2b2622', bold=True), 'Price', at=(45, 580))` : `page, ground = cg.doc(1080, 1350), np.full((1350, 1080, 4), (239, 233, 223, 255), np.uint8)
page.add(ground, 'Ground')
mug, at = cg.fit(cg.photos(['sample-product-mug.jpg'])[0].cut, (140, 280, 940, 940), at=(0.5, 1)); page.add(mug, 'Photo', at=at)
page.add(cg.text('Speckled mug', 80, '#2b2622', font='Georgia'), 'Title', at=(90, 1030)); page.add(cg.text('$24', 60, '#2b2622', bold=True), 'Price', at=(90, 1160))`}
page.save('card.psd')
names = [one.name for one in cg.photos() if 'product' in one.name]
rows = [{'sku': f'A-{n + 1}', 'title': f'{names[n % 6].split("-")[-1].split(".")[0].title()} no. {n + 1}', 'price': f'\${n + 12}', 'photo': names[n % 6]} for n in range(50)]
rows[16]['title'], rows[33]['photo'] = 'This name goes on and on, ' * 12, 'teapot.jpg'
with open('list.csv', 'w', newline='') as file:
    out = csv.DictWriter(file, list(rows[0])); out.writeheader(); out.writerows(rows)
made, first = timed(lambda: cg.variants('card.psd', 'list.csv'))
${isCheck ? 'again = sheet = 0' : `_, again = timed(lambda: cg.variants('card.psd', 'list.csv'))
page, sheet = timed(lambda: cg.sheet(made))
cg.save(page, 'cards.png')`}
print('\\n' + json.dumps({'made': len(made), 'files': sum(len(one.files) for one in made), 'left': [[one.name, one.why] for one in made.left], 'seconds': {'first': first, 'again': again, 'sheet': sheet}}))
`;

export interface OneLookResult {
  readonly look: { readonly photos: readonly { readonly photo: string; readonly edge: string; readonly fills: number; readonly foot: number; readonly ground: readonly number[] }[]; readonly left: readonly string[] };
  readonly 'in another request'?: Record<string, unknown>;
  readonly cards: { readonly made: number; readonly files: number; readonly left: readonly (readonly [string, string])[] };
}

export async function runOneLook({ check = false, keep, plain = false }: { readonly check?: boolean; readonly keep?: string; readonly plain?: boolean } = {}): Promise<OneLookResult> {
  const at = keep ? resolve(keep) : realpathSync(mkdtempSync(join(tmpdir(), 'py-desk-look-')));
  mkdirSync(at, { recursive: true });
  const photos = readdirSync(SAMPLES).filter((name) => name.endsWith('.jpg')).map((name) => join(SAMPLES, name));
  const facts = async (folder: string, ...cells: readonly string[]): Promise<Record<string, unknown>> => {
    const byWords = plain ? null : await finderByWordsHere(), desk = await openPyDesk({ folder: join(at, folder), store: join(at, 'store'), photos, tools: deskTools(join(at, 'cuts'), byWords), limits: { ms: 240_000 } });
    try {
      let said: Record<string, unknown> = {};
      for (const cell of cells) { const { printed, why } = await desk.run(cell); if (why !== null) throw new Error(`The cell in “${folder}” ended: ${why}`); said = JSON.parse(printed.trim().split('\n').at(-1) ?? '{}') as Record<string, unknown>; }
      return { 'by words': byWords !== null, ...said };
    } finally { await desk.close(); }
  };
  try {
    if (check) {
      const byWords = plain ? null : await finderByWordsHere(), desk = await openPyDesk({ folder: join(at, 'look'), store: join(at, 'store'), photos, tools: deskTools(join(at, 'cuts'), byWords), limits: { ms: 240_000 } });
      try {
        const runJson = async (cell: string): Promise<Record<string, unknown>> => {
          const { printed, why } = await desk.run(cell);
          if (why !== null) throw new Error(`The cell ended: ${why}`);
          return JSON.parse(printed.trim().split('\n').at(-1) ?? '{}') as Record<string, unknown>;
        };
        await runJson(`${BEGIN}\nprint('{}')`);
        const look = await runJson(lookCell(true));
        const cards = await runJson(cardsCell(true));
        return { look: { 'by words': byWords !== null, ...look } as unknown as OneLookResult['look'], cards: { 'by words': byWords !== null, ...cards } as unknown as OneLookResult['cards'] };
      } finally { await desk.close(); }
    }
    const look = await facts('look', `${BEGIN}\nprint('{}')`, lookCell(false)) as unknown as OneLookResult['look'];
    const anew = await facts('look anew', `${BEGIN}\nprint(json.dumps({'seconds': timed(look)[1]}))`);
    const cards = await facts('cards', `${BEGIN}\nprint('{}')`, cardsCell(false)) as unknown as OneLookResult['cards'];
    return { look, 'in another request': anew, cards };
  } finally { if (!keep) rmSync(at, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values: { check, keep, plain } } = parseArgs({ args: process.argv.slice(process.argv.indexOf('--') + 1 || 2), options: { check: { type: 'boolean' }, keep: { type: 'string' }, plain: { type: 'boolean' } } });
  console.log(JSON.stringify(await runOneLook({ check, keep, plain })));
}
