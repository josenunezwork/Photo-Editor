import { afterEach, describe, expect, it, vi } from 'vitest';
import { fontFamilyListIsThere, pageFontIsReady } from './fontPresence';

const TEXT_DEFAULT = 'Inter, system-ui, sans-serif';

/** A page whose canvas draws a missing family as the fallback behind it, and whose `check` says true to everything. */
function page(installed: string[], faces: { family: string; status: string }[] = []) {
  const measured: string[] = [];
  const context = { font: '', measureText() {
    measured.push(context.font);
    const families = context.font.replace(/^72px /, '').split(', ');
    const first = families.find(family => family === 'serif' || family === 'monospace' || installed.includes(family))!;
    const drawn = first === 'Courier' ? 'monospace' : first === 'Times' ? 'serif' : first;
    return { width: drawn.length, fontBoundingBoxAscent: drawn.charCodeAt(1), fontBoundingBoxDescent: 0 };
  } };
  vi.stubGlobal('document', {
    createElement: () => ({ getContext: () => context }),
    fonts: { check: (font: string) => !faces.some(face => font.includes(face.family) && face.status !== 'loaded'), [Symbol.iterator]: () => faces[Symbol.iterator]() },
  });
  return { measured, installed, faces };
}

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
const load = async () => { vi.resetModules(); return import('./fontPresence'); };

describe('fontFamilyListIsThere', () => {
  const only = (...names: string[]) => (family: string) => names.includes(family);

  it('does not let a closing generic stand in for a font that is not there', () => {
    expect(fontFamilyListIsThere('"Acme", sans-serif', only())).toBe(false);
    expect(fontFamilyListIsThere('"Acme"', only())).toBe(false);
    expect(fontFamilyListIsThere('"Acme", sans-serif', only('"Acme"'))).toBe(true);
    expect(fontFamilyListIsThere('Georgia, "Times New Roman", serif', only('"Times New Roman"'))).toBe(true);
  });

  it('counts generic and platform fonts, so the default text list stays ready without Inter', () => {
    for (const list of ['serif', 'Sans-Serif', 'system-ui', TEXT_DEFAULT, '"JetBrains Mono", ui-monospace, monospace']) {
      expect(fontFamilyListIsThere(list, only()), list).toBe(true);
    }
    expect(fontFamilyListIsThere('"sans-serif"', only()), 'quoted, it names a font').toBe(false);
    expect(fontFamilyListIsThere(' , ', only())).toBe(false);
  });

  it('hands on each family as written, with commas, quotes and escapes in names', () => {
    const asked: string[] = [];
    fontFamilyListIsThere(String.raw`"A, B", 'It"s', "C\", D", "\3c E", Plain Name, serif`, family => { asked.push(family); return false; });
    expect(asked).toEqual(['"A, B"', `'It"s'`, String.raw`"C\", D"`, String.raw`"\3c E"`, 'Plain Name']);
  });
});

describe('page fonts', () => {
  it('finds an installed font, including one that is itself a fallback, and not an invented one', async () => {
    const { pageFontIsReady: ready } = await load();
    page(['Arial', 'Courier', 'Times']);
    expect(ready('16px Courier', 'Courier'), 'drawn as this page draws monospace').toBe(true);
    expect(ready('16px Times, serif', 'Times, serif'), 'drawn as this page draws serif').toBe(true);
    expect(ready('16px Arial, sans-serif', 'Arial, sans-serif')).toBe(true);
    expect(document.fonts.check('16px Nope, sans-serif')).toBe(true);
    expect(ready('16px Nope, sans-serif', 'Nope, sans-serif')).toBe(false);
  });

  it('is not ready while a page font is loading, though its list ends in a platform font', () => {
    page([], [{ family: 'Shipped', status: 'loading' }]);
    expect(pageFontIsReady('16px Shipped, system-ui', 'Shipped, system-ui')).toBe(false);
  });

  it('measures a found font once, looks again for a missing one, and forgets when the page fonts change', async () => {
    const { pageFontIsReady } = await load();
    const there = (family: string) => pageFontIsReady(`16px ${family}`, family);
    const now = page(['Arial']);
    expect(there('Arial')).toBe(true);
    const once = now.measured.length;
    expect(there('Arial')).toBe(true);
    expect(now.measured.length).toBe(once);
    expect(there('Later')).toBe(false);
    expect(there('Later'), 'still missing when asked again').toBe(false);
    now.installed.push('Later');
    expect(there('Later')).toBe(true);
    now.installed.length = 0;
    now.faces.push({ family: 'Other', status: 'loaded' });
    expect(there('Later')).toBe(false);
  });
});

describe('a text whose font is missing', () => {
  // Together: the record of what drew a text lives in the module that the scaling asks.
  const modules = async () => { vi.resetModules(); return Promise.all([import('@/state/textUniformScale'), import('@/model/Layer'), import('./fontPresence')]); };

  it('from a file, is not set again for a new size: Image Size and its Undo would draw it in another font', async () => {
    page(['"Harbor Script"', 'Georgia']);
    const [{ planUniformTextScale }, { createRasterLayer, createTextContent }] = await modules();
    const layerIn = (fontFamily: string, runFont?: string) => ({ ...createRasterLayer({ name: 'Words', width: 200, height: 50 }), hasMask: true, text: { ...createTextContent(200, 50), content: 'Sale', fontFamily,
      ...(runFont ? { runs: [{ start: 0, end: 2, style: { fontFamily: runFont } }] } : {}) } });
    const plan = (...fonts: Parameters<typeof layerIn>) => planUniformTextScale(layerIn(...fonts), 2, { x: 0, y: 0 }, true, true);

    expect(plan('"Harbor Script", sans-serif')?.sourceSize).toEqual({ w: 400, h: 100 });
    expect(plan(TEXT_DEFAULT)).not.toBeNull();
    expect(plan('"Gone Script", sans-serif')).toBeNull();
    expect(plan(TEXT_DEFAULT, '"Gone Script", sans-serif')).toBeNull();
    expect(plan('"Gone Script", Georgia, serif'), 'Georgia is there, but who knows whether it drew these').toBeNull();
  });

  it('drawn here, is set again exactly while the font that drew it still would', async () => {
    const now = page(['"Shop Script"', 'Georgia']);
    const [, { createTextContent }, { rememberTextFonts, textFontsAreThere }] = await modules();
    const drawn = (fontFamily: string) => { const text = { ...createTextContent(200, 50), content: 'Sale', fontFamily }; rememberTextFonts(text); return text; };
    const second = drawn('"Shop Script", Georgia, serif');
    const never = drawn('"Never Here", serif'), neverSecond = drawn('"Never Here", Georgia, serif');
    expect([second, never, neverSecond].map(textFontsAreThere)).toEqual([true, true, true]);

    now.installed.splice(0, 1);
    now.faces.push({ family: 'Other', status: 'loaded' });
    expect(textFontsAreThere(second), 'Georgia would draw it now').toBe(false);
    rememberTextFonts(second);
    expect(textFontsAreThere(second), 'a later drawing for a preview is not what stands on the layer').toBe(false);
    expect([never, neverSecond].map(textFontsAreThere)).toEqual([true, true]);

    now.installed.push('"Shop Script"', '"Never Here"');
    expect(textFontsAreThere(second), 'the font is back').toBe(true);
    expect(textFontsAreThere(never), 'installed only now, it never drew these').toBe(false);
  });
});
