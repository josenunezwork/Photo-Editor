/** End-to-end tests for taking live layers/groups out of one layered file and laying them into a cg.doc. */
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readPsd, writePsdUint8Array, type Layer as PsdLayer } from 'ag-psd';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { splitPsd } from '@/lib/automation/programBox/kit/container';

import { canTestDesk } from '../pydesk/lockedPython';
import { openPyDesk, type CellResult, type PyDesk } from '../pydesk/pyDesk';
import { deskBoxes } from './pyDeskBoxes';
import { isMarkedOld, layeredTools } from './pyDeskLayered';
import { lettersInBox } from './pyDeskLetters';
import { inRounds } from './pyDeskRounds';
import { moreTools } from './pyDeskToolsMore';

const corner = (x: number, y: number) => ({ linked: false, points: [x, y, x, y, x, y] });
const rectPath = (x0: number, y0: number, x1: number, y1: number) => ({
  open: false,
  fillRule: 'non-zero' as const,
  operation: 'combine' as const,
  knots: [corner(x0, y0), corner(x1, y0), corner(x1, y1), corner(x0, y1)],
});
const solid = (w: number, h: number, [r, g, b, a = 255]: readonly [number, number, number, number?]) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a; }
  return { width: w, height: h, data };
};
const maskBox = (w: number, h: number, valueAt: (x: number, y: number) => number) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const v = valueAt(x, y), i = (y * w + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
  }
  return { width: w, height: h, data };
};

function makeKitPsds(): Readonly<Record<string, Uint8Array>> {
  const smartId = '30953ddb-9391-11ec-b4f1-c15674f50bc4';
  const inner = writePsdUint8Array({ width: 24, height: 24, children: [{ name: 'in', left: 0, top: 0, imageData: solid(24, 24, [180, 40, 40]) }] }, { noBackground: true });
  const kitChildren: PsdLayer[] = [
    { name: 'Canvas', left: 0, top: 0, imageData: solid(600, 400, [240, 240, 240]) },
    {
      name: 'Pricing',
      opened: true,
      blendMode: 'pass through',
      children: [
        {
          name: 'CardBg',
          left: 50, top: 40, right: 250, bottom: 180,
          imageData: solid(200, 140, [45, 70, 105]),
          vectorFill: { type: 'color', color: { r: 45, g: 70, b: 105 } },
          vectorMask: { paths: [rectPath(50, 40, 250, 180)] },
          mask: { left: 50, top: 40, right: 250, bottom: 180, defaultColor: 0, fromVectorData: true, imageData: maskBox(200, 140, () => 255) },
          effects: { dropShadow: [{ enabled: true, present: true, showInDialog: true, color: { r: 0, g: 0, b: 0 }, opacity: 0.4, angle: 90, distance: { units: 'Pixels', value: 4 }, size: { units: 'Pixels', value: 6 }, blendMode: 'multiply' }] },
        },
        {
          name: 'Accent',
          left: 50, top: 40, right: 110, bottom: 180,
          clipping: true,
          opacity: 0.5,
          blendMode: 'multiply',
          imageData: solid(60, 140, [210, 60, 50]),
        },
        {
          name: 'MaskBox',
          left: 190, top: 50, right: 230, bottom: 90,
          imageData: solid(40, 40, [40, 180, 90]),
          mask: { left: 190, top: 50, right: 230, bottom: 90, defaultColor: 0, imageData: maskBox(40, 40, (x) => (x < 20 ? 255 : 0)) },
        },
        {
          name: 'Icon',
          left: 60, top: 50, right: 84, bottom: 74,
          imageData: solid(24, 24, [230, 180, 40]),
          placedLayer: { id: smartId, type: 'raster', transform: [60, 50, 84, 50, 84, 74, 60, 74], width: 24, height: 24, resolution: { units: 'Density', value: 72 } },
        },
      ],
    },
    { name: 'Box', opened: true, children: [{ name: 'Red', left: 300, top: 40, imageData: solid(40, 30, [200, 40, 40]) }] },
    { name: 'Box', opened: true, children: [{ name: 'Blue', left: 360, top: 40, imageData: solid(40, 30, [40, 80, 200]) }] },
  ];
  const kit = writePsdUint8Array({ width: 600, height: 400, children: kitChildren, imageData: solid(600, 400, [240, 240, 240]), linkedFiles: [{ id: smartId, name: 'icon.psd', type: '8BPS', creator: '8BIM', data: inner }] }, { noBackground: true });

  // A 220-layer synthetic kit to verify both layer-count limit and that taking one button does not draw the whole file.
  const manyChildren: PsdLayer[] = [
    { name: 'Button', left: 10, top: 10, right: 90, bottom: 40, imageData: solid(80, 30, [50, 120, 200]), vectorFill: { type: 'color', color: { r: 50, g: 120, b: 200 } }, vectorMask: { paths: [rectPath(10, 10, 90, 40)] } },
    { name: 'Huge', opened: true, children: Array.from({ length: 210 }, (_, i) => ({ name: `L${i}`, left: i % 10, top: Math.floor(i / 10), imageData: solid(4, 4, [100, 100, 100]) })) },
  ];
  const many = writePsdUint8Array({ width: 400, height: 400, children: manyChildren, imageData: solid(400, 400, [255, 255, 255]) }, { noBackground: true });
  return { 'kit.psd': new Uint8Array(kit), 'many.psd': new Uint8Array(many) };
}

describe.runIf(canTestDesk())('taking live layers from one layered file into cg.doc', () => {
  let at = '', desk: PyDesk;
  const run = async (code: string): Promise<CellResult> => { const result = await desk.run(code); expect(result.why).toBeNull(); return result; };
  const facts = async <T>(code: string): Promise<T> => JSON.parse((await run(code)).printed.trim().split('\n').at(-1)!) as T;

  beforeAll(async () => {
    at = realpathSync(mkdtempSync(join(tmpdir(), 'py-takeout-')));
    const letters = lettersInBox(), boxes = deskBoxes(2), rounds = inRounds(), no = (): Promise<never> => Promise.reject(new Error('Not asked here.'));
    desk = await openPyDesk({
      folder: at,
      tools: { name: 'takeout', find: no, cutout: no, more: { ...moreTools(letters), ...layeredTools(boxes, rounds) }, close: () => { letters.close(); boxes.close(); } },
    });
    for (const [name, bytes] of Object.entries(makeKitPsds())) writeFileSync(join(at, 'given', name), bytes);
    // Also build a small live-text kit using cg.doc + cg.text so real macOS text pixels exist for set() and resize().
    await run(`
import json
from psd_tools import PSDImage
def say(**f): print(json.dumps(f, default=float))
def refused(fn):
    try: fn()
    except cg.WrongCall as e: return str(e)
d = cg.doc(400, 300)
d.add(np.full((300, 400, 4), (240, 240, 240, 255), np.uint8), 'Ground')
plate = d.add(np.full((100, 180, 4), (40, 70, 110, 255), np.uint8), 'Plate', at=(60, 50))
price = d.add(cg.text('$299', 36, '#ffffff', font='Helvetica', bold=True), 'Price', at=(90, 80))
d.group([plate, price], 'Offer')
d.save('live.psd')
`);
  }, 60_000);

  afterAll(async () => { await desk.close(); rmSync(at, { recursive: true, force: true }); });

  it('takes a group, edits live text with part.set, lays into cg.doc beside own layers in order, and keeps source unchanged', async () => {
    const said = await facts<{ repr_text: string; top_order: string[]; text: string; font: string; size: number; same_source: boolean; img_shape: number[] }>(`
src_bytes = open('live.psd', 'rb').read()
kit = cg.layered('live.psd')
part = kit.take('Offer')
part.set({'Price': '$199'})
page = cg.doc(600, 400)
page.add(np.full((400, 600, 4), (255, 255, 255, 255), np.uint8), 'BG')
page.add(part, 'Pricing', at=(100, 80))
page.add(cg.text('Shop', 28, '#222222'), 'Title', at=(40, 20))
page.save('composed.psd')
opened = cg.layered('composed.psd')
price = opened.find('Price')
say(repr_text=repr(part), top_order=[l.name for l in opened.layers if l.group is None], text=price.text, font=price.font, size=price.size, same_source=open('live.psd', 'rb').read() == src_bytes, img_shape=list(cg.open('composed.psd').shape[:2]))
`);
    expect(said.repr_text).toContain('text');
    expect(said.top_order).toEqual(['Title', 'Pricing', 'BG']);
    expect(said.text).toBe('$199');
    expect(said.font).toContain('Helvetica');
    expect(said.same_source).toBe(true);
    expect(said.img_shape).toEqual([400, 600]);
  });

  it('preserves vector shapes, masks, clipping, blend modes, opacity, and effects, and names smart objects that become pixels', async () => {
    const res = await run(`
kit = cg.layered('kit.psd')
part = kit.take('Pricing')
page = cg.doc(600, 400)
page.add(np.full((400, 600, 4), (245, 245, 245, 255), np.uint8), 'BG')
page.add(part, at=(20, 30), width=400)
page.save('styled.psd')
`);
    expect(res.printed).toContain('Icon');
    expect(res.printed).toContain('pixels');

    const saved = readPsd(join(at, 'work', 'styled.psd') ? await import('node:fs').then((fs) => fs.readFileSync(join(at, 'work', 'styled.psd'))) : new Uint8Array(), { useImageData: true });
    const pricing = saved.children!.find((l) => l.name === 'Pricing')!;
    expect(pricing).toBeDefined();
    const byName = Object.fromEntries((pricing.children ?? []).map((l) => [l.name, l]));
    expect(byName['CardBg']!.vectorMask?.paths?.length).toBe(1);
    expect(byName['CardBg']!.vectorFill?.type).toBe('color');
    expect(byName['CardBg']!.right! - byName['CardBg']!.left!).toBe(400);
    expect(byName['CardBg']!.effects?.dropShadow?.length).toBe(1);
    expect(byName['Accent']!.clipping).toBe(true);
    expect(byName['Accent']!.blendMode).toBe('multiply');
    expect(Math.round((byName['Accent']!.opacity ?? 1) * 100)).toBe(50);
    expect(byName['MaskBox']!.mask?.imageData?.width).toBe(80);
    expect(byName['Icon']!.placedLayer).toBeUndefined();
    expect(byName['Icon']!.imageData).toBeDefined();
  });

  it('scales live text up and down keeping it live and sharp', async () => {
    const said = await facts<{ big_size: number; small_size: number; big_text: string; small_text: string; big_w: number; small_w: number }>(`
kit = cg.layered('live.psd')
part = kit.take('Offer')
page = cg.doc(800, 600)
page.add(np.full((600, 800, 4), (255, 255, 255, 255), np.uint8), 'BG')
page.add(part, 'Big', at=(20, 20), width=360)
page.add(part, 'Small', at=(20, 300), width=90)
page.save('sized.psd')
opened = cg.layered('sized.psd')
big_p = opened.find('Big/Price')
small_p = opened.find('Small/Price')
say(big_size=big_p.size, small_size=small_p.size, big_text=big_p.text, small_text=small_p.text, big_w=opened.find('Big').place[2] - opened.find('Big').place[0], small_w=opened.find('Small').place[2] - opened.find('Small').place[0])
`);
    expect([said.big_text, said.small_text]).toEqual(['$299', '$299']);
    expect(said.big_w).toBe(360);
    expect(said.small_w).toBe(90);
    expect(said.big_size).toBeGreaterThan(60);
    expect(said.small_size).toBeLessThan(24);
  });

  it('handles twin groups like find(), enforces layer count limit, and takes one button from a 200+ layer kit without hitting the limit', async () => {
    const said = await facts<{ first_child: string; second_child: string; twin_err: string; limit_err: string; btn_w: number }>(`
kit = cg.layered('kit.psd')
b1 = kit.take('Box 1')
b2 = kit.take('Box 2')
many = cg.layered('many.psd')
btn = many.take('Button')
page = cg.doc(200, 200)
page.add(btn, at=(10, 10))
page.save('btn.psd')
huge = many.take('Huge')
page2 = cg.doc(200, 200)
say(first_child=[l.name for l in b1.layers if l.kind != 'group'][0], second_child=[l.name for l in b2.layers if l.kind != 'group'][0], twin_err=refused(lambda: kit.take('Box')), limit_err=refused(lambda: page2.add(huge)), btn_w=cg.layered('btn.psd').find('Button').place[2] - cg.layered('btn.psd').find('Button').place[0])
`);
    expect([said.first_child, said.second_child]).toEqual(['Blue', 'Red']);
    expect(said.twin_err).toContain('Box 1');
    expect(said.limit_err).toContain('200');
    expect(said.btn_w).toBe(80);
  });

  it('rejects non-finite width/height as WrongCall and draws missing-font text edits with a named stand-in while keeping the original font live', async () => {
    // Build a PSD whose text layer asks for a font that is not installed on this Mac, using real glyphs from live.psd.
    const livePsd = readPsd(readFileSync(join(at, 'work', 'live.psd')), { useImageData: true });
    const offer = livePsd.children!.find((l) => l.name === 'Offer')!;
    const price = offer.children!.find((l) => l.name === 'Price')!;
    const missingFontBytes = new Uint8Array(writePsdUint8Array({
      ...livePsd,
      children: livePsd.children!.map((l) => (l.name !== 'Offer' ? l : {
        ...l,
        children: l.children!.map((c) => (c.name !== 'Price' ? c : {
          ...c,
          text: {
            text: c.text!.text,
            transform: c.text!.transform!,
            style: { font: { name: 'MissingWinFont-Bold' }, fontSize: 36, fillColor: { r: 255, g: 255, b: 255 } },
            styleRuns: [{ length: c.text!.text.length, style: { font: { name: 'MissingWinFont-Bold' }, fontSize: 36, fillColor: { r: 255, g: 255, b: 255 } } }],
          },
        })),
      })),
    }, { noBackground: true }));
    writeFileSync(join(at, 'given', 'winfont.psd'), missingFontBytes);

    const said = await facts<{ nan_err: string; inf_err: string; undrawn: string | null; text: string; font: string; printed_set: string; diff_from_old: number; undrawn_flag: string | null; undrawn_open_err: string }>(`
import io, contextlib
kit = cg.layered('winfont.psd')
part = kit.take('Offer')
nan_err = refused(lambda: cg.doc(200, 200).add(part, width=float('nan')))
inf_err = refused(lambda: cg.doc(200, 200).add(part, height=float('inf')))
old_img = part.img.copy()
buf = io.StringIO()
with contextlib.redirect_stdout(buf):
    part.set({'Price': '$199'})
page = cg.doc(400, 300)
page.add(np.full((300, 400, 4), (240, 240, 240, 255), np.uint8), 'BG')
page.add(part, at=(60, 50))
page.save('winfont-out.psd')
opened = cg.layered('winfont-out.psd')
flat = cg.open('winfont-out.psd')
p = opened.find('Price')
diff = float(np.abs(flat[50:150, 60:240, :3].astype(np.float32) - old_img[:, :, :3].astype(np.float32)).mean())
# Truly undrawn edit (emoji cannot be drawn) must mark the doc output undrawn and refuse cg.open instead of returning a white page.
part2 = kit.take('Offer')
part2.set({'Price': '🎉'})
page2 = cg.doc(400, 300)
page2.add(np.full((300, 400, 4), (240, 240, 240, 255), np.uint8), 'BG')
page2.add(part2, at=(60, 50))
page2.save('undrawn-out.psd')
undrawn_opened = cg.layered('undrawn-out.psd')
undrawn_open_err = refused(lambda: cg.open('undrawn-out.psd'))
say(nan_err=nan_err, inf_err=inf_err, undrawn=opened._undrawn, text=p.text, font=p.font, printed_set=buf.getvalue(), diff_from_old=diff, undrawn_flag=undrawn_opened._undrawn, undrawn_open_err=undrawn_open_err)
`);
    expect(said.nan_err).toContain('width');
    expect(said.inf_err).toContain('height');
    expect(said.undrawn).toBeNull();
    expect(said.text).toBe('$199');
    expect(said.font).toBe('MissingWinFont-Bold');
    expect(said.printed_set).toContain('MissingWinFont-Bold');
    expect(said.printed_set).toMatch(/stood in/iu);
    expect(said.diff_from_old).toBeGreaterThan(0.5);
    expect(said.undrawn_flag).not.toBeNull();
    expect(said.undrawn_open_err).toContain('no finished picture');
    expect(price.text?.text).toBe('$299');
  });
});

describe('docTool undrawn guard and .psb resize handling', () => {
  const packStrip = (bytes: Uint8Array) => {
    const ACROSS = 1024, rows = Math.ceil(bytes.length / (ACROSS * 4)), data = new Uint8ClampedArray(rows * ACROSS * 4);
    data.set(bytes, 0);
    return { width: ACROSS, height: rows, data };
  };

  it('always writes resource 1057 (hasRealMergedData = false) and strips 1036 when docTool output is undrawn', async () => {
    const partPsd = new Uint8Array(writePsdUint8Array({
      width: 100, height: 60, imageData: solid(100, 60, [34, 68, 102]),
      children: [{ name: 'Item', left: 10, top: 10, right: 90, bottom: 50, imageData: solid(80, 40, [255, 255, 255]) }],
    }, { noBackground: true }));
    const tools = moreTools({ set: () => Promise.reject(new Error('no')), close: () => undefined });
    const bg = solid(200, 120, [51, 68, 85]);
    const bgStrip = { width: 1024, height: Math.ceil((200 * 120) / 1024), data: new Uint8ClampedArray(Math.ceil((200 * 120) / 1024) * 1024 * 4) };
    bgStrip.data.set(bg.data, 0);
    const partStrip = packStrip(partPsd);
    const call = tools.doc!(
      {
        width: 200, height: 120, groups: [],
        layers: [
          { name: 'BG', at: [0, 0], size: [200, 120], opacity: 1, blend: 'normal', words: null, part: null },
          { name: 'Item', at: [20, 20], size: null, opacity: 1, blend: 'normal', words: null, part: { bytes: partPsd.length, width: null, height: null, rename: false, undrawn: '“Item”: cannot be drawn' } },
        ],
      },
      [bgStrip, partStrip],
    )!;
    const res = await call.make([bgStrip, partStrip], new AbortController().signal);
    const outBytes = res.blocks[0]!;
    const parsed = splitPsd(outBytes);
    expect(isMarkedOld(parsed)).toBe(true);
    expect(parsed.resources.some((r) => r.id === 1057 && r.data[4] === 0)).toBe(true);
    expect(parsed.resources.some((r) => r.id === 1036)).toBe(false);
    expect(readPsd(outBytes, { skipLayerImageData: true, skipCompositeImageData: true }).imageResources?.versionInfo?.hasRealMergedData).toBe(false);
  });

  it('uses .psb filenames and the real group name when resizing a .psb part with text in the box', async () => {
    const psbBytes = new Uint8Array(writePsdUint8Array({
      width: 100, height: 50, imageData: solid(100, 50, [34, 68, 102]),
      children: [{
        name: 'Label', left: 10, top: 10, right: 90, bottom: 40, imageData: solid(80, 30, [255, 255, 255]),
        text: { text: 'Hi', transform: [1, 0, 0, 1, 15, 32], style: { font: { name: 'Helvetica' }, fontSize: 20, fillColor: { r: 255, g: 255, b: 255 } } },
      }],
    }, { noBackground: true, psb: true }));
    let captured: { keys: string[]; ask: Record<string, unknown> } | null = null;
    const tools = moreTools({
      set: () => Promise.reject(new Error('no')),
      run: async (_program, _signal, given) => {
        const askBytes = given?.['ask.json'] && 'bytes' in given['ask.json'] ? given['ask.json'].bytes : new Uint8Array();
        captured = { keys: Object.keys(given ?? {}), ask: JSON.parse(new TextDecoder().decode(askBytes)) as Record<string, unknown> };
        throw new Error('stop');
      },
      close: () => undefined,
    });
    const bgStrip = { width: 1024, height: 1, data: new Uint8ClampedArray(1024 * 4) };
    const partStrip = packStrip(psbBytes);
    const call = tools.doc!(
      {
        width: 200, height: 100, groups: [],
        layers: [{ name: 'Banner', at: [0, 0], size: null, opacity: 1, blend: 'normal', words: null, part: { bytes: psbBytes.length, width: 150, height: null, rename: false, undrawn: null } }],
      },
      [bgStrip, partStrip],
    )!;
    await expect(call.make([bgStrip, partStrip], new AbortController().signal)).rejects.toThrow('stop');
    expect(captured!.keys).toContain('part.psb');
    expect(captured!.ask).toMatchObject({ partName: 'part.psb', outName: 'resized.psb', name: 'Banner', width: 150 });
  });
});
