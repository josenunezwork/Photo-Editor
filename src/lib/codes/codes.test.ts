import { describe, expect, it } from 'vitest';

import { vectorContentShifted } from '@/lib/vector/shapeSourcePlan';
import type { VectorCodeKind, VectorCodeSpec } from '@/model/VectorCode';
import { validateVectorContent, type VectorContent } from '@/model/VectorContent';

import { encodeBarcode, formatQrPayload } from './barcodes';
import { codeProblem } from './codeProblem';
import { readCode, seenByHand, type RgbaImage } from './codeReader';
import { buildCode, codePlaceOf } from './codeVector';
import { encodeQr, QR_EC_LEVELS, QR_MAX_VERSION, qrFormatBits } from './qrEncode';

const PLAIN = { background: '#ffffff', backgroundEnabled: true, foreground: '#000000' };
const qr = (more: Partial<VectorCodeSpec> = {}): VectorCodeSpec => ({ kind: 'qr', qrType: 'url', fields: { url: 'https://example.com/menu' }, ...PLAIN, ...more });
const barcode = (kind: VectorCodeKind, value: string, more: Partial<VectorCodeSpec> = {}): VectorCodeSpec => ({ kind, fields: { value }, ...PLAIN, ...more });

function paper(width: number, height: number, color = '#ffffff'): RgbaImage {
  const image = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  paint(image, 0, 0, width, height, color);
  return image;
}

function paint({ data, height, width }: RgbaImage, left: number, top: number, right: number, bottom: number, color: string) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
  for (let y = Math.max(0, Math.round(top)); y < Math.min(height, Math.round(bottom)); y += 1) {
    for (let x = Math.max(0, Math.round(left)); x < Math.min(width, Math.round(right)); x += 1) data.set([r!, g!, b!, 255], (y * width + x) * 4);
  }
}

/** The square shapes of a code on a photo of one color; a box drawn the other way round is a hole. */
function drawn({ shapes }: VectorContent, width: number, height: number, photo = '#ffffff'): RgbaImage {
  const image = paper(width, height, photo);
  for (const { fill, path } of shapes) {
    if (!fill.enabled) continue;
    for (const { anchors } of path.subpaths) {
      const xs = anchors.map(({ x }) => x), ys = anchors.map(({ y }) => y), [a, b, c] = anchors;
      const isHole = (b!.x - a!.x) * (c!.y - b!.y) - (b!.y - a!.y) * (c!.x - b!.x) < 0;
      paint(image, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), isHole ? '#ffffff' : fill.color);
    }
  }
  return image;
}

describe('QR codes and barcodes', () => {
  it('draws the example of the standard dot for dot', () => {
    const { modules, size } = encodeQr('01234567', { ecLevel: 'M', version: 1, mask: 2 })!;
    expect([size, qrFormatBits('M', 2)]).toEqual([21, 0x5e7c]);
    expect(modules.slice(0, 21).join('')).toBe('111111100101101111111');
  });

  it('reads back every size of code at every level', () => {
    for (let version = 1; version <= QR_MAX_VERSION; version += 1) {
      for (const ecLevel of QR_EC_LEVELS) {
        const text = version === 1 ? `V1 ${ecLevel}` : version % 2 ? `${version * 1_234_567}` : `Café ${version} ${ecLevel}`;
        const { modules, size } = encodeQr(text, { ecLevel, version })!;
        const image = paper((size + 8) * 4, (size + 8) * 4);
        modules.forEach((dark, at) => {
          const x = ((at % size) + 4) * 4, y = (Math.floor(at / size) + 4) * 4;
          if (dark) paint(image, x, y, x + 4, y + 4, '#000000');
        });
        expect(readCode('qr', image), `${version} ${ecLevel}`).toBe(text);
      }
    }
  });

  it('reads back what it draws, also out of focus and at a slant', () => {
    const logo = (ratio: number) => ({ logo: { dataUrl: 'data:image/png;base64,AA==', ratio } });
    const codes: [VectorCodeSpec, string][] = [
      [qr(), 'https://example.com/menu'],
      [qr({ fields: { url: 'shop.com:8080/a' } }), 'https://shop.com:8080/a'],
      [qr({ qrType: 'wifi', fields: { ssid: 'Guest; net', password: 'pa:ss' } }), 'WIFI:S:Guest\\; net;T:WPA;P:pa\\:ss;;'],
      [qr(logo(1)), 'https://example.com/menu'], [qr(logo(4)), 'https://example.com/menu'], [qr({ ...logo(0.3), qrType: 'text', fields: { text: 'Hi' } }), 'Hi'],
      [barcode('ean13', '200000000001'), '2000000000015'], [barcode('upca', '40000000001'), '400000000015'],
      [barcode('code128', 'SKU-1042 b'), 'SKU-1042 b'],
    ];
    for (const [spec, text] of codes) {
      const { content, dots, payload, tall } = buildCode(spec, { x: 0, y: 0, w: 600 })!;
      const width = dots * 5, height = Math.round(width * tall), image = drawn(buildCode(spec, { x: 0, y: 0, w: width })!.content, width, height);
      expect(validateVectorContent(JSON.parse(JSON.stringify(content)))).toEqual(content);
      expect([payload, readCode(spec.kind, image), readCode(spec.kind, seenByHand(spec.kind, image))]).toEqual([text, text, text]);
    }
  });

  it('adds the check digit, and says when the one that was typed is wrong', () => {
    expect(encodeBarcode('ean13', '2000000000015')).toMatchObject({ checkDigit: '5', checkDigitWarning: null });
    expect(encodeBarcode('ean13', '2000000000010')?.checkDigitWarning).toContain('5');
    expect(encodeBarcode('upca', '400000000015')).toMatchObject({ checkDigit: '5', checkDigitWarning: null });
    expect([encodeBarcode('ean13', '123'), encodeBarcode('code128', 'é'), formatQrPayload('contact', { org: '' })]).toEqual([null, null, '']);
  });

  it('finds a kept code again, and refuses one that is not as it should be', () => {
    for (const spec of [qr({ backgroundEnabled: false }), barcode('code128', 'A1')]) {
      const { content } = buildCode(spec, { x: 40, y: 60, w: 300 })!;
      const place = codePlaceOf(vectorContentShifted(content, { x: -16, y: 8 }))!;
      expect([place.x, place.y, place.w].map((value) => Math.round(value * 100) / 100)).toEqual([24, 68, 300]);
    }
    const { content } = buildCode(qr(), { x: 0, y: 0, w: 300 })!;
    for (const wrong of [{ kind: 'aztec' }, { fields: { url: 5 } }, { foreground: 'red' }, { logo: { dataUrl: 'https://example.com/x.png', ratio: 1 } }]) {
      expect(validateVectorContent({ ...content, code: { ...content.code, ...wrong } })).toBeNull();
    }
  });

  it('names what would keep a code from being scanned, and each fix leads to one that scans', () => {
    const cases: [VectorCodeSpec, number, string][] = [
      [qr({ foreground: '#ffffff', background: '#202020' }), 400, 'dark background'],
      [qr({ foreground: '#777777', background: '#999999' }), 400, 'dark background|too alike'],
      [qr({ backgroundEnabled: false }), 400, 'photo shows'],
      [qr(), 60, 'Too small'], [barcode('ean13', '200000000001'), 120, 'Too small'],
    ];
    for (const [start, wide, words] of cases) {
      let spec = start, width = wide;
      const said: string[] = [];
      for (let step = 0; step < 4; step += 1) {
        const built = buildCode(spec, { x: 0, y: 0, w: Math.round(width) })!;
        const across = Math.round(width), down = Math.round(width * built.tall), beneath = spec.backgroundEnabled ? null : paper(across, down, '#3a4a40');
        const found = codeProblem({ spec, built, width, room: 900, dpi: 72, cutOff: false, beneath, drawn: drawn(built.content, across, down, beneath ? '#3a4a40' : undefined) });
        if (!found) break;
        said.push(found.message);
        spec = { ...spec, ...found.fix!.look };
        width = found.fix!.width ?? width;
        expect(step, said.join(' | ')).toBeLessThan(3);
      }
      expect(said[0]).toMatch(new RegExp(words));
    }
  });

  it('skips rasterizing a lazy code image when an early photo or size check already catches the fault', () => {
    let drawnCalls = 0;
    const spec = qr({ backgroundEnabled: false });
    const built = buildCode(spec, { x: 0, y: 0, w: 360 })!;
    const beneath = paper(360, 360, '#2a3530');
    const problem = codeProblem({
      spec, built, width: 360, room: 900, dpi: 72, cutOff: false, beneath,
      drawn: () => { drawnCalls += 1; return drawn(built.content, 360, 360); },
    });
    expect(problem?.message).toMatch(/photo shows/);
    expect(drawnCalls).toBe(0);
  });
});
