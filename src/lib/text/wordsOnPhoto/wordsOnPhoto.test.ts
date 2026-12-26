import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import {
  buildWordsArrangement,
  titleLengthFactor,
  WORDS_ARRANGEMENTS,
} from './arrangements';
import { resolveAvailableAppFont } from './availableFonts';
import { balanceWordsLines } from './balanceLines';
import { makeWordsOnPhotoGroup } from './makeWordsOnPhotoGroup';
import {
  analyzePhotoForWords,
  chooseCalmPlacement,
  resolveReadableInkForBoxes,
  withPhotoPalette,
  type PhotoPixels,
} from './photoCalmMap';

function makeSolidPixels(w: number, h: number, rgb: [number, number, number]): PhotoPixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    data[i * 4] = rgb[0];
    data[i * 4 + 1] = rgb[1];
    data[i * 4 + 2] = rgb[2];
    data[i * 4 + 3] = 255;
  }
  return { width: w, height: h, data };
}

describe('wordsOnPhoto', () => {
  it('balances wrapped lines without stranding a single word alone on the last line', () => {
    const measure = (text: string) => text.length * 10;
    const cases = [
      { text: 'Morning Light Festival', maxWidth: 160 },
      { text: 'Extraordinary Botanical Photography', maxWidth: 160 },
      { text: 'Quiet stoneware vessels from autumn', maxWidth: 190 },
      { text: 'A study of light and shadow on wet cobblestones after midnight', maxWidth: 220 },
    ];
    for (const { text, maxWidth } of cases) {
      const lines = balanceWordsLines(text, maxWidth, measure);
      expect(lines.length).toBeGreaterThanOrEqual(2);
      const lastWords = lines[lines.length - 1]!.trim().split(/\s+/u);
      expect(lastWords.length).toBeGreaterThanOrEqual(2);
    }

    // Even at 140%–180% size, long 3-word titles shrink rather than stranding 1 word alone on the last line.
    for (const spec of WORDS_ARRANGEMENTS) {
      for (const [title, sizeScale] of [
        ['Extraordinary Botanical Photography', 1.0],
        ['Extraordinary Botanical Photography', 1.8],
        ['Morning Light Festival', 1.4],
      ] as const) {
        const layout = buildWordsArrangement(spec, {
          photoWidth: 1600,
          photoHeight: 1067,
          copy: { title, secondLine: '', smallLine: '' },
          tone: 'light',
          sizeScale,
          calmMap: null,
        });
        const titleItem = layout.items.find((item) => item.role === 'title')!;
        const lines = titleItem.text.content.split('\n');
        if (lines.length >= 2) {
          expect(lines[lines.length - 1]!.trim().split(/\s+/u).length).toBeGreaterThanOrEqual(2);
        }
        expect(titleItem.box.w).toBeLessThan(1600);
      }
    }
  });

  it('scales headline sizes smoothly from huge single words down to small long sentences', () => {
    const oneWord = titleLengthFactor('Still');
    const shortHeadline = titleLengthFactor('Quiet Morning');
    const longSentence = titleLengthFactor('A quiet study in light, texture and stoneware made in the autumn studio');
    expect(oneWord).toBeGreaterThan(shortHeadline);
    expect(shortHeadline).toBeGreaterThan(longSentence);
    expect(oneWord / longSentence).toBeGreaterThan(2);
  });

  it('picks the next really present app font when earlier fonts are missing and reports its real name', () => {
    const present = new Set(['Baskerville', 'Georgia']);
    const serif = resolveAvailableAppFont(['garamond', 'palatino', 'georgia'], (family) => present.has(family.replace(/^["']|["']$/gu, '')));
    expect(serif.label).toBe('Baskerville');
    expect(serif.fontFamily.startsWith('Baskerville')).toBe(true);

    const presentFallback = new Set(['Arial']);
    const sans = resolveAvailableAppFont(['helvetica-neue', 'arial'], (family) => presentFallback.has(family.replace(/^["']|["']$/gu, '')));
    expect(sans.label).toBe('Arial');
    expect(sans.fontFamily.startsWith('Arial')).toBe(true);
  });

  it('places words in the calm region away from a detailed face and subject', () => {
    const w = 160;
    const h = 100;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        // Left half: calm warm studio wall; right half: high-contrast detailed skin-toned subject.
        if (x < 78) {
          data[i] = 188;
          data[i + 1] = 140;
          data[i + 2] = 115;
        } else {
          const checker = ((x + y) % 3 === 0) ? -45 : 25;
          const isFace = y >= 15 && y <= 75 && x >= 92 && x <= 145;
          data[i] = Math.max(0, Math.min(255, (isFace ? 215 : 42) + checker));
          data[i + 1] = Math.max(0, Math.min(255, (isFace ? 162 : 36) + checker));
          data[i + 2] = Math.max(0, Math.min(255, (isFace ? 132 : 34) + checker));
        }
        data[i + 3] = 255;
      }
    }
    const map = analyzePhotoForWords({ width: w, height: h, data }, 1600, 1000, ['#2b1a14', '#bc8c73', '#f4e8dc']);
    const placed = chooseCalmPlacement(map, 420, 180, 70, 70, ['top-right', 'middle-right', 'top-left', 'middle-left']);
    // Must reject the busy right side despite preference order and choose the calm left half.
    expect(placed.box.x + placed.box.w / 2).toBeLessThan(800);
  });

  it('uses clean ink with no soft shade when contrast reaches 4.5:1, and adds a soft shade when it cannot', () => {
    const darkSky = analyzePhotoForWords(makeSolidPixels(64, 64, [24, 28, 36]), 1000, 1000, ['#181c24', '#f2efe9']);
    const onDark = resolveReadableInkForBoxes(darkSky, [{ x: 100, y: 100, w: 300, h: 100 }], { preferPhotoColor: true, strongTone: false });
    expect(onDark.worstContrast).toBeGreaterThanOrEqual(4.5);
    expect(onDark.readable).toBeNull();

    // High-contrast checkerboard of pure black and pure white: no single ink clears 4.5:1 without a soft shade.
    const w = 64;
    const h = 64;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const v = (x + y) % 2 === 0 ? 250 : 12;
        const i = (y * w + x) * 4;
        data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
      }
    }
    const busy = analyzePhotoForWords({ width: w, height: h, data }, 1000, 1000, []);
    const onBusy = resolveReadableInkForBoxes(busy, [{ x: 100, y: 100, w: 400, h: 200 }], { preferPhotoColor: false, strongTone: false });
    expect(onBusy.worstContrast).toBeLessThan(4.5);
    expect(onBusy.readable).not.toBeNull();
    expect(onBusy.readable!.strength).toBeGreaterThan(75);

    // Dark night scene with 12% bright specular highlights under white ink: shade is not capped at 75.
    const night = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const bright = (y * w + x) % 8 === 0;
        const v = bright ? 210 : 14;
        const i = (y * w + x) * 4;
        night[i] = v; night[i + 1] = v; night[i + 2] = v; night[i + 3] = 255;
      }
    }
    const nightMap = analyzePhotoForWords({ width: w, height: h, data: night }, 1000, 1000, []);
    const onNight = resolveReadableInkForBoxes(nightMap, [{ x: 100, y: 100, w: 400, h: 200 }], { preferPhotoColor: false, strongTone: false });
    expect(onNight.color).toBe('#ffffff');
    expect(onNight.readable).not.toBeNull();
    expect(onNight.readable!.strength).toBeGreaterThan(75);
  });

  it('attaches photo palette inks without re-running pixel calmness analysis', () => {
    const base = analyzePhotoForWords(makeSolidPixels(32, 32, [220, 212, 200]), 1200, 800, []);
    expect(base.photoInks.dark).toHaveLength(0);
    const enriched = withPhotoPalette(base, ['#2c3e50', '#c0392b', '#e6dcd0']);
    expect(enriched.importanceSat).toBe(base.importanceSat);
    expect(enriched.faceSat).toBe(base.faceSat);
    expect(enriched.unrestSat).toBe(base.unrestSat);
    expect(enriched.photoInks.dark.length).toBeGreaterThan(0);
  });

  it('prefers calm sky over textured waves even when an arrangement prefers middle-left', () => {
    const w = 160;
    const h = 100;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        if (y < 38) {
          // Smooth bright sky across the top band.
          data[i] = 232; data[i + 1] = 214; data[i + 2] = 192;
        } else {
          // Textured ocean waves & busy lower half.
          const wave = ((x * 3 + y * 7) % 5 === 0) ? -55 : 35;
          data[i] = Math.max(0, Math.min(255, 130 + wave));
          data[i + 1] = Math.max(0, Math.min(255, 122 + wave));
          data[i + 2] = Math.max(0, Math.min(255, 114 + wave));
        }
        data[i + 3] = 255;
      }
    }
    const map = analyzePhotoForWords({ width: w, height: h, data }, 1600, 1000, []);
    const italic = WORDS_ARRANGEMENTS.find((spec) => spec.id === 'italic')!;
    const layout = buildWordsArrangement(italic, {
      photoWidth: 1600,
      photoHeight: 1000,
      copy: { title: 'Golden Hour', secondLine: 'Low tide along the western shore', smallLine: 'FIELD NOTES' },
      tone: 'light',
      sizeScale: 1,
      calmMap: map,
    });
    expect(layout.blockBox.y).toBeLessThan(350);
  });

  it('adds ordinary editable text layers in one group as a single Undo step', () => {
    const baseLayer = createRasterLayer({ name: 'Photo', width: 1600, height: 1000 });
    const doc = createDocument({ name: 'test.jpg', width: 1600, height: 1000, layers: [baseLayer] });
    useEditorStore.getState().setDocument(doc);

    const layout = buildWordsArrangement(WORDS_ARRANGEMENTS[0]!, {
      photoWidth: 1600,
      photoHeight: 1000,
      copy: { title: 'Autumn Light', secondLine: 'Studio ceramics', smallLine: 'Edition 04' },
      tone: 'light',
      sizeScale: 1,
      calmMap: null,
    });
    expect(layout.items).toHaveLength(3);

    const made = makeWordsOnPhotoGroup(doc, layout);
    expect(made).not.toBeNull();
    const ok = useEditorStore.getState().addTextGroup(made!.group, made!.textLayers, 'Add words on photo', made!.group.id);
    expect(ok).toBe(true);

    const afterAdd = useEditorStore.getState().document!;
    expect(afterAdd.layers).toHaveLength(5); // base + group + 3 text layers
    const group = afterAdd.layers.find((layer) => layer.id === made!.group.id);
    expect(group?.type).toBe('group');
    const children = afterAdd.layers.filter((layer) => layer.parentId === made!.group.id);
    expect(children).toHaveLength(3);
    expect(children.every((layer) => Boolean(layer.text))).toBe(true);

    // One Undo removes the entire group and all text layers.
    useEditorStore.getState().undo();
    const afterUndo = useEditorStore.getState().document!;
    expect(afterUndo.layers).toHaveLength(1);
    expect(afterUndo.layers[0]!.id).toBe(baseLayer.id);

    // One Redo brings the entire group and all text layers back.
    useEditorStore.getState().redo();
    const afterRedo = useEditorStore.getState().document!;
    expect(afterRedo.layers).toHaveLength(5);
  });
});
