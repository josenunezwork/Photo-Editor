import { describe, expect, it } from 'vitest';

import { createSvgExport } from '@/lib/project/svgExport';
import { vectorCodeLogoRect } from '@/lib/vector/vector';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import {
  cloneVectorContent,
  validateVectorContent,
  type QrEcLevel,
  type VectorCodeSpec,
} from '@/model/VectorContent';

import {
  CODE128_PATTERNS,
  ean13CheckDigit,
  encodeBarcode,
  encodeCode128,
  encodeEan13,
  encodeUpca,
  formatQrPayload,
  upcaCheckDigit,
} from './barcodes';
import { buildCodeVectorContent, effectiveQrEcLevel, sourceBoxFromCodeVector } from './codeVector';
import {
  QR_EC_LEVELS,
  encodeQr,
  qrAlignmentCenters,
  qrBlockInfo,
  qrFormatBits,
  qrTotalCodewords,
  qrVersionBits,
} from './qrEncode';
import {
  applyMildBlur,
  applySlant,
  decodeBarcodeFromPixels,
  decodeQrFromPixels,
  scanCheckRenderSize,
  verifyRenderedCode,
  type RgbaImage,
} from './scanCheck';

/** Fast pure-JS rasterizer for QR/barcode matrices in Node tests (no canvas required). */
function rasterizeQrMatrix(
  matrix: ReturnType<typeof encodeQr>,
  scale: number,
  quiet = 4,
  fg: [number, number, number] = [0, 0, 0],
  bg: [number, number, number] = [255, 255, 255],
  logoFrac = 0,
): RgbaImage {
  if (!matrix) throw new Error('null matrix');
  const totalMods = matrix.size + 2 * quiet;
  const side = totalMods * scale;
  const data = new Uint8ClampedArray(side * side * 4);
  for (let p = 0; p < data.length; p += 4) {
    data[p] = bg[0];
    data[p + 1] = bg[1];
    data[p + 2] = bg[2];
    data[p + 3] = 255;
  }
  const logoSpan = logoFrac > 0 ? Math.floor(matrix.size * logoFrac) : 0;
  const logoMin = Math.floor((matrix.size - logoSpan) / 2);
  const logoMax = logoMin + logoSpan - 1;

  for (let r = 0; r < matrix.size; r += 1) {
    for (let c = 0; c < matrix.size; c += 1) {
      if (!matrix.modules[r * matrix.size + c]) continue;
      if (logoSpan > 0 && r >= logoMin && r <= logoMax && c >= logoMin && c <= logoMax) continue;
      const y0 = (r + quiet) * scale;
      const x0 = (c + quiet) * scale;
      for (let dy = 0; dy < scale; dy += 1) {
        for (let dx = 0; dx < scale; dx += 1) {
          const p = ((y0 + dy) * side + (x0 + dx)) * 4;
          data[p] = fg[0];
          data[p + 1] = fg[1];
          data[p + 2] = fg[2];
        }
      }
    }
  }
  return { width: side, height: side, data };
}

function rasterizeBarcodeBars(
  bars: string,
  quietLeft: number,
  quietRight: number,
  scaleX: number,
  height: number,
  fg: [number, number, number] = [0, 0, 0],
  bg: [number, number, number] = [255, 255, 255],
): RgbaImage {
  const width = (quietLeft + bars.length + quietRight) * scaleX;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < data.length; p += 4) {
    data[p] = bg[0];
    data[p + 1] = bg[1];
    data[p + 2] = bg[2];
    data[p + 3] = 255;
  }
  const barTop = Math.floor(height * 0.1);
  const barBot = Math.floor(height * 0.78);
  for (let i = 0; i < bars.length; i += 1) {
    if (bars[i] !== '1') continue;
    const x0 = (quietLeft + i) * scaleX;
    for (let y = barTop; y < barBot; y += 1) {
      for (let dx = 0; dx < scaleX; dx += 1) {
        const p = (y * width + x0 + dx) * 4;
        data[p] = fg[0];
        data[p + 1] = fg[1];
        data[p + 2] = fg[2];
      }
    }
  }
  return { width, height, data };
}

describe('QR Code ISO/IEC 18004 compliance', () => {
  it('matches published format info, version info, alignment and codeword tables', () => {
    // ISO/IEC 18004 Annex C Table C.1 format bits.
    expect(qrFormatBits('L', 0)).toBe(0x77c4);
    expect(qrFormatBits('M', 0)).toBe(0x5412);
    expect(qrFormatBits('M', 2)).toBe(0x5e7c);
    expect(qrFormatBits('Q', 6)).toBe(0x2eda);
    expect(qrFormatBits('H', 4)).toBe(0x0762);

    // ISO/IEC 18004 Annex D Table D.1 version bits.
    expect(qrVersionBits(7)).toBe(0x07c94);
    expect(qrVersionBits(10)).toBe(0x0a4d3);
    expect(qrVersionBits(14)).toBe(0x0e60d);
    expect(qrVersionBits(20)).toBe(0x149a6);

    // ISO/IEC 18004 Annex E alignment coordinates.
    expect(qrAlignmentCenters(1)).toEqual([]);
    expect(qrAlignmentCenters(2)).toEqual([6, 18]);
    expect(qrAlignmentCenters(7)).toEqual([6, 22, 38]);
    expect(qrAlignmentCenters(14)).toEqual([6, 26, 46, 66]);
    expect(qrAlignmentCenters(20)).toEqual([6, 34, 62, 90]);

    // ISO/IEC 18004 Table 1/9 total & data codeword capacities.
    expect(qrTotalCodewords(1)).toBe(26);
    expect(qrTotalCodewords(7)).toBe(196);
    expect(qrTotalCodewords(20)).toBe(1085);
    expect(qrBlockInfo(1, 'M').dataCodewords).toBe(16);
    expect(qrBlockInfo(5, 'Q').dataCodewords).toBe(62);
    expect(qrBlockInfo(10, 'H').dataCodewords).toBe(122);
    expect(qrBlockInfo(20, 'L').dataCodewords).toBe(861);
    expect(qrBlockInfo(20, 'H').dataCodewords).toBe(385);
  });

  it('matches ISO/IEC 18004 Annex I reference symbol ("01234567", v1-M, mask 2)', () => {
    const qr = encodeQr('01234567', { ecLevel: 'M', version: 1, mask: 2 });
    expect(qr).not.toBeNull();
    // Exact ISO/IEC 18004:2015 Annex I row 0 (EC bytes A5 24 under mask 2 -> cols 9..12 = 1011),
    // fixed dark module at (13, 8), and exact format word 0x5e7c, then round-trip decode.
    expect(qrFormatBits('M', 2)).toBe(0x5e7c);
    const actual = Array.from(qr!.modules).join('');
    expect(actual.slice(0, 21)).toBe('111111100101101111111');
    expect(qr!.modules[13 * 21 + 8]).toBe(1);
    const img = rasterizeQrMatrix(qr, 6);
    expect(decodeQrFromPixels(img)).toBe('01234567');
  });

  it('encodes and decodes every version 1..20 across all 4 EC levels (80/80 combinations)', () => {
    for (let version = 1; version <= 20; version += 1) {
      for (const ecLevel of QR_EC_LEVELS) {
        const payload = version === 1
          ? `V1-${ecLevel} 99`
          : version === 2
            ? `Café #2 ${ecLevel}`
            : version % 3 === 0
              ? String(100000 + version * 37 + ecLevel.charCodeAt(0))
              : version % 3 === 1
                ? `V${version}-${ecLevel} HTTPS://EXAMPLE.COM/${version}`
                : `Menu item #${version} (${ecLevel}) — café`;
        const qr = encodeQr(payload, { version, ecLevel });
        expect(qr, `v${version}-${ecLevel}`).not.toBeNull();
        expect(qr!.version).toBe(version);
        expect(qr!.size).toBe(17 + 4 * version);

        const scale = version <= 10 ? 5 : 4;
        const img = rasterizeQrMatrix(qr, scale);
        expect(decodeQrFromPixels(img), `direct decode v${version}-${ecLevel}`).toBe(payload);

        // Also prove blur + slant resilience across low, medium, and high versions.
        if (version === 1 || version === 7 || version === 14 || version === 20) {
          const stressed = applySlant(applyMildBlur(img), 0.12);
          expect(decodeQrFromPixels(stressed), `stressed decode v${version}-${ecLevel}`).toBe(payload);
        }
      }
    }
  });

  it('recovers payload with a centered logo occlusion via H-level Reed-Solomon error correction', () => {
    const payload = 'https://example.com/shop/mug';
    const qr = encodeQr(payload, { ecLevel: 'H' });
    expect(qr).not.toBeNull();
    // Clear ~20% center square (simulating an opaque center logo).
    const img = rasterizeQrMatrix(qr, 8, 4, [0, 0, 0], [255, 255, 255], 0.2);
    expect(decodeQrFromPixels(img)).toBe(payload);
    expect(effectiveQrEcLevel({ ecLevel: 'L', logo: { dataUrl: 'data:image/png;base64,AA==', ratio: 1, scale: 0.2 } })).toBe('H');
  });
});

describe('1D Barcodes and structured QR payloads', () => {
  it('computes EAN-13 and UPC-A check digits and decodes EAN-13, UPC-A, and Code 128 from pixels', () => {
    // Published GS1 EAN-13 test vector: 400638133393 -> check digit 1.
    expect(ean13CheckDigit('400638133393')).toBe(1);
    const ean = encodeEan13('400638133393');
    expect(ean?.displayText).toBe('4006381333931');
    expect(ean?.bars.length).toBe(95);
    expect(ean?.checkDigitWarning).toBeNull();
    expect(encodeEan13('4006381333939')?.checkDigitWarning).toContain('1');

    // Published UPC-A test vector: 03600029145 -> check digit 2.
    expect(upcaCheckDigit('03600029145')).toBe(2);
    const upc = encodeUpca('03600029145');
    expect(upc?.displayText).toBe('036000291452');
    expect(upc?.bars.length).toBe(95);

    // Code 128 mixed alphanumeric + dense digit run, including symbol 66 ('b' and '66').
    for (const sample of ['SKU-20261226', 'SKU-6600', 'box-123', 'a@b&c=1!']) {
      const c128 = encodeCode128(sample);
      expect(c128, sample).not.toBeNull();
      const img = rasterizeBarcodeBars(c128!.bars, c128!.quietLeft, c128!.quietRight, 4, 140);
      expect(decodeBarcodeFromPixels(img, 'code128'), `direct ${sample}`).toBe(sample);
      const stressed = applySlant(applyMildBlur(img), 0.05);
      expect(decodeBarcodeFromPixels(stressed, 'code128'), `stressed ${sample}`).toBe(sample);
    }

    for (const bc of [ean!, upc!]) {
      const img = rasterizeBarcodeBars(bc.bars, bc.quietLeft, bc.quietRight, 4, 140);
      expect(decodeBarcodeFromPixels(img, bc.kind)).toBe(bc.displayText);
      const stressed = applySlant(applyMildBlur(img), 0.05);
      expect(decodeBarcodeFromPixels(stressed, bc.kind)).toBe(bc.displayText);
    }
  });

  it('satisfies ISO/IEC 15417 width and parity invariants for all 107 Code 128 patterns and renders every printable ASCII glyph', () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    const seen = new Set<string>();
    for (let v = 0; v < 106; v += 1) {
      const pat = CODE128_PATTERNS[v]!;
      expect(pat, `symbol ${v}`).toMatch(/^[1-4]{6}$/);
      const widths = [...pat].map(Number);
      const total = widths.reduce((a, b) => a + b, 0);
      const bars = widths[0]! + widths[2]! + widths[4]!;
      const spaces = widths[1]! + widths[3]! + widths[5]!;
      expect(total, `symbol ${v} width`).toBe(11);
      expect(bars % 2, `symbol ${v} even bars`).toBe(0);
      expect(spaces % 2, `symbol ${v} odd spaces`).toBe(1);
      expect(seen.has(pat), `symbol ${v} duplicate`).toBe(false);
      seen.add(pat);
    }
    expect(CODE128_PATTERNS[106]).toBe('2331112');
    expect([...CODE128_PATTERNS[106]!].map(Number).reduce((a, b) => a + b, 0)).toBe(13);

    // Every visible printable ASCII char (33..126) renders distinct non-empty vector caption strokes.
    for (let code = 33; code <= 126; code += 1) {
      const ch = String.fromCharCode(code);
      const built = buildCodeVectorContent(
        { kind: 'code128', fields: { value: ch }, foreground: '#000000', background: '#ffffff', backgroundEnabled: true },
        { x: 0, y: 0, w: 240, h: 120 },
      );
      const digits = built?.content.shapes.find((s) => s.id === 'code-digits');
      expect(digits && digits.path.subpaths.length > 0, `ASCII ${code} (${ch})`).toBe(true);
    }
    const lower = buildCodeVectorContent(
      { kind: 'code128', fields: { value: 'a' }, foreground: '#000000', background: '#ffffff', backgroundEnabled: true },
      { x: 0, y: 0, w: 240, h: 120 },
    )!.content.shapes.find((s) => s.id === 'code-digits')!;
    const upper = buildCodeVectorContent(
      { kind: 'code128', fields: { value: 'A' }, foreground: '#000000', background: '#ffffff', backgroundEnabled: true },
      { x: 0, y: 0, w: 240, h: 120 },
    )!.content.shapes.find((s) => s.id === 'code-digits')!;
    expect(lower.path).not.toEqual(upper.path);
  });

  it('formats all six QR content kinds cleanly', () => {
    expect(formatQrPayload('url', { url: 'example.com/menu' })).toBe('https://example.com/menu');
    expect(formatQrPayload('text', { text: 'Table 4' })).toBe('Table 4');
    expect(formatQrPayload('wifi', { ssid: 'Cafe;Guest', password: 'warm:cup', security: 'WPA' }))
      .toBe('WIFI:T:WPA;S:Cafe\\;Guest;P:warm\\:cup;;');
    expect(formatQrPayload('contact', { name: 'Ada Lovelace', phone: '+15551234', email: 'ada@example.com' }))
      .toContain('FN:Ada Lovelace');
    expect(formatQrPayload('email', { to: 'hello@example.com', subject: 'Order' }))
      .toBe('mailto:hello@example.com?subject=Order');
    expect(formatQrPayload('phone', { phone: '+1 (555) 010-9900' })).toBe('tel:+1(555)010-9900');
  });
});

describe('Scanability self-check and vector metadata round-trip', () => {
  const baseSpec: VectorCodeSpec = {
    kind: 'qr',
    qrType: 'url',
    fields: { url: 'https://example.com/menu' },
    foreground: '#000000',
    background: '#ffffff',
    backgroundEnabled: true,
    ecLevel: 'M',
    dotStyle: 'square',
    eyeStyle: 'square',
    quietZone: 4,
  };

  function runCheck(spec: VectorCodeSpec, box: { x: number; y: number; w: number; h: number }, photoRgb?: [number, number, number]) {
    const built = buildCodeVectorContent(spec, box)!;
    const fg: [number, number, number] = [
      parseInt(spec.foreground.slice(1, 3), 16),
      parseInt(spec.foreground.slice(3, 5), 16),
      parseInt(spec.foreground.slice(5, 7), 16),
    ];
    const bg: [number, number, number] = spec.backgroundEnabled
      ? [
          parseInt(spec.background.slice(1, 3), 16),
          parseInt(spec.background.slice(3, 5), 16),
          parseInt(spec.background.slice(5, 7), 16),
        ]
      : (photoRgb ?? [255, 255, 255]);
    const scale = Math.max(2, Math.round(built.modulePx));
    const codePixels = rasterizeQrMatrix(built.qr!, scale, built.quietModulesLeft, fg, bg);
    const photoUnder = photoRgb
      ? {
          width: codePixels.width,
          height: codePixels.height,
          data: (() => {
            const d = new Uint8ClampedArray(codePixels.width * codePixels.height * 4);
            for (let p = 0; p < d.length; p += 4) {
              d[p] = photoRgb[0];
              d[p + 1] = photoRgb[1];
              d[p + 2] = photoRgb[2];
              d[p + 3] = 255;
            }
            return d;
          })(),
        }
      : null;
    return verifyRenderedCode({
      spec,
      built,
      box,
      documentSize: { width: 1200, height: 900 },
      dpi: 300,
      codePixels,
      photoUnder,
    });
  }

  it('flags light-on-dark, low contrast, covered quiet zone, and too-small print size, and fixes each', () => {
    const goodBox = { x: 100, y: 100, w: 320, h: 320 };
    expect(runCheck(baseSpec, goodBox).ok).toBe(true);

    // Light on dark
    const invSpec = { ...baseSpec, foreground: '#ffffff', background: '#111111' };
    const invRes = runCheck(invSpec, goodBox);
    expect(invRes.issues.some((i) => i.kind === 'inverted')).toBe(true);
    const fixedInv = invRes.issues.find((i) => i.kind === 'inverted')!;
    expect(runCheck({ ...invSpec, ...fixedInv.patch.spec }, goodBox).ok).toBe(true);

    // Too little contrast
    const lowSpec = { ...baseSpec, foreground: '#888888', background: '#cccccc' };
    const lowRes = runCheck(lowSpec, goodBox);
    expect(lowRes.issues.some((i) => i.kind === 'low-contrast')).toBe(true);
    const fixedLow = lowRes.issues.find((i) => i.kind === 'low-contrast')!;
    expect(runCheck({ ...lowSpec, ...fixedLow.patch.spec }, goodBox).ok).toBe(true);

    // Quiet zone covered by dark photo
    const qzSpec = { ...baseSpec, backgroundEnabled: false };
    const qzRes = runCheck(qzSpec, goodBox, [40, 45, 50]);
    expect(qzRes.issues.some((i) => i.kind === 'quiet-zone')).toBe(true);
    const fixedQz = qzRes.issues.find((i) => i.kind === 'quiet-zone')!;
    expect(runCheck({ ...qzSpec, ...fixedQz.patch.spec }, goodBox, [40, 45, 50]).ok).toBe(true);

    // Too small for print at 300 DPI (60 px = 5 mm)
    const smallBox = { x: 100, y: 100, w: 60, h: 60 };
    const smallRes = runCheck(baseSpec, smallBox);
    expect(smallRes.issues.some((i) => i.kind === 'too-small')).toBe(true);
    const fixedSmall = smallRes.issues.find((i) => i.kind === 'too-small')!;
    expect(runCheck(baseSpec, { ...smallBox, ...fixedSmall.patch.box }).ok).toBe(true);
  });

  it('builds valid VectorContent for all eye/dot styles and barcodes, round-tripping through validateVectorContent', () => {
    for (const dotStyle of ['square', 'round'] as const) {
      for (const eyeStyle of ['square', 'rounded', 'circle'] as const) {
        const built = buildCodeVectorContent({ ...baseSpec, dotStyle, eyeStyle }, { x: 20, y: 20, w: 280, h: 280 });
        expect(built).not.toBeNull();
        const validated = validateVectorContent(JSON.parse(JSON.stringify(built!.content)));
        expect(validated).toEqual(cloneVectorContent(built!.content));
      }
    }

    for (const [kind, value] of [['ean13', '400638133393'], ['upca', '03600029145'], ['code128', 'PRICE-19.95']] as const) {
      const spec: VectorCodeSpec = {
        kind,
        fields: { value },
        foreground: '#111111',
        background: '#ffffff',
        backgroundEnabled: true,
      };
      const built = buildCodeVectorContent(spec, { x: 40, y: 40, w: 360, h: 160 });
      expect(built).not.toBeNull();
      expect(encodeBarcode(kind, value)?.displayText).toBe(built!.payload);
      const validated = validateVectorContent(JSON.parse(JSON.stringify(built!.content)));
      expect(validated).toEqual(cloneVectorContent(built!.content));
    }

    // Rejects malformed code metadata
    expect(validateVectorContent({ shapes: [], code: { kind: 'bogus', fields: {}, foreground: '#000000', background: '#ffffff', backgroundEnabled: true } })).toBeNull();
    expect(validateVectorContent({ shapes: [], code: { ...baseSpec, foreground: 'not-a-color' } })).toBeNull();
    expect(validateVectorContent({ shapes: [], code: { ...baseSpec, logo: { dataUrl: 'http://evil', ratio: 1, scale: 0.2 } } })).toBeNull();
  });

  it('recovers exact source boxes for borderless QR codes and barcodes so repeated edits never shrink them', () => {
    const qrBox = { x: 42, y: 58, w: 280, h: 280 };
    for (const eyeStyle of ['square', 'rounded', 'circle'] as const) {
      const spec: VectorCodeSpec = { ...baseSpec, backgroundEnabled: false, eyeStyle };
      const first = buildCodeVectorContent(spec, qrBox)!;
      const recovered = sourceBoxFromCodeVector(first.content)!;
      expect(recovered.x).toBeCloseTo(qrBox.x, 2);
      expect(recovered.y).toBeCloseTo(qrBox.y, 2);
      expect(recovered.w).toBeCloseTo(qrBox.w, 2);
      expect(recovered.h).toBeCloseTo(qrBox.h, 2);
      const second = buildCodeVectorContent(spec, recovered)!;
      const recovered2 = sourceBoxFromCodeVector(second.content)!;
      expect(recovered2.w).toBeCloseTo(qrBox.w, 2);
      expect(recovered2.h).toBeCloseTo(qrBox.h, 2);
    }

    const bcBox = { x: 30, y: 40, w: 420, h: 180 };
    for (const [kind, value] of [['ean13', '400638133393'], ['upca', '03600029145'], ['code128', 'SKU-6600']] as const) {
      const spec: VectorCodeSpec = { kind, fields: { value }, foreground: '#000000', background: '#ffffff', backgroundEnabled: false };
      const first = buildCodeVectorContent(spec, bcBox)!;
      const recovered = sourceBoxFromCodeVector(first.content)!;
      expect(recovered.x).toBeCloseTo(bcBox.x, 1);
      expect(recovered.y).toBeCloseTo(bcBox.y, 1);
      expect(recovered.w).toBeCloseTo(bcBox.w, 1);
      expect(recovered.h).toBeCloseTo(bcBox.h, 1);
    }
  });

  it('scales scan-check render width for dense 24 MP barcodes, fixes 300 px barcodes without dead-end loops, and parses 3-digit hex', () => {
    const denseSpec: VectorCodeSpec = {
      kind: 'code128',
      fields: { value: 'PROD-2026-WAREHOUSE-A04291' },
      foreground: '#000',
      background: '#fff',
      backgroundEnabled: true,
    };
    const denseBox = { x: 3640, y: 2850, w: 2160, h: 950 };
    const denseBuilt = buildCodeVectorContent(denseSpec, denseBox)!;
    const renderSize = scanCheckRenderSize(denseBuilt, denseBox.w, denseBox.h);
    expect(renderSize.width).toBeGreaterThanOrEqual(denseBuilt.totalModulesX * 4);
    const scaleX = Math.max(4, Math.floor(renderSize.width / denseBuilt.totalModulesX));
    const denseImg = rasterizeBarcodeBars(
      denseBuilt.barcode!.bars,
      denseBuilt.barcode!.quietLeft,
      denseBuilt.barcode!.quietRight,
      scaleX,
      renderSize.height,
    );
    const denseRes = verifyRenderedCode({
      spec: denseSpec,
      built: denseBuilt,
      box: denseBox,
      documentSize: { width: 6000, height: 4000 },
      dpi: 300,
      codePixels: denseImg,
    });
    expect(denseRes.ok).toBe(true);
    expect(denseRes.contrast).toBeCloseTo(21, 1);

    // 300 px photo with EAN-13: 160 px is too small -> fix grows within 300 px and clears the warning.
    const eanSpec: VectorCodeSpec = {
      kind: 'ean13',
      fields: { value: '400638133393' },
      foreground: '#000000',
      background: '#ffffff',
      backgroundEnabled: true,
    };
    const tinyBox = { x: 70, y: 120, w: 160, h: 72 };
    const tinyBuilt = buildCodeVectorContent(eanSpec, tinyBox)!;
    const tinyImg = rasterizeBarcodeBars(tinyBuilt.barcode!.bars, tinyBuilt.barcode!.quietLeft, tinyBuilt.barcode!.quietRight, 2, 72);
    const tinyRes = verifyRenderedCode({
      spec: eanSpec,
      built: tinyBuilt,
      box: tinyBox,
      documentSize: { width: 300, height: 300 },
      dpi: 72,
      codePixels: tinyImg,
    });
    const growIssue = tinyRes.issues.find((i) => i.kind === 'too-small');
    expect(growIssue?.fixLabel).toBe('Make it larger');
    const grownBox = { ...tinyBox, ...growIssue!.patch.box };
    expect(grownBox.w).toBeLessThanOrEqual(300);
    const grownBuilt = buildCodeVectorContent(eanSpec, grownBox)!;
    const grownImg = rasterizeBarcodeBars(grownBuilt.barcode!.bars, grownBuilt.barcode!.quietLeft, grownBuilt.barcode!.quietRight, 3, Math.round(grownBox.h));
    const grownRes = verifyRenderedCode({
      spec: eanSpec,
      built: grownBuilt,
      box: grownBox,
      documentSize: { width: 300, height: 300 },
      dpi: 72,
      codePixels: grownImg,
    });
    expect(grownRes.ok).toBe(true);

    // Impossibly narrow 160 px photo at full width must not offer a dead-end "Make it larger" button.
    const fullTinyBox = { x: 0, y: 40, w: 160, h: 72 };
    const impossibleRes = verifyRenderedCode({
      spec: eanSpec,
      built: buildCodeVectorContent(eanSpec, fullTinyBox)!,
      box: fullTinyBox,
      documentSize: { width: 160, height: 160 },
      dpi: 72,
      codePixels: tinyImg,
    });
    expect(impossibleRes.issues.find((i) => i.kind === 'too-small')?.fixLabel).toBe('');

    // Unreadable fix on a bottom-right code must clamp inside documentSize rather than pushing past the edge.
    const blankPixels: RgbaImage = {
      width: 240,
      height: 120,
      data: new Uint8ClampedArray(240 * 120 * 4).fill(255),
    };
    const unreadableRes = verifyRenderedCode({
      spec: denseSpec,
      built: denseBuilt,
      box: denseBox,
      documentSize: { width: 6000, height: 4000 },
      dpi: 300,
      codePixels: blankPixels,
    });
    const issue = unreadableRes.issues.find((i) => i.kind === 'unreadable');
    expect(issue?.patch.box).toBeDefined();
    expect((issue!.patch.box!.x ?? denseBox.x) + (issue!.patch.box!.w ?? denseBox.w)).toBeLessThanOrEqual(6000);
    expect((issue!.patch.box!.y ?? denseBox.y) + (issue!.patch.box!.h ?? denseBox.h)).toBeLessThanOrEqual(4000);
  });

  it('exports the QR center logo as an <image> element in SVG export', async () => {
    const logoDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8b0AAAAASUVORK5CYII=';
    const spec: VectorCodeSpec = {
      ...baseSpec,
      logo: { dataUrl: logoDataUrl, ratio: 1, scale: 0.2 },
    };
    const built = buildCodeVectorContent(spec, { x: 20, y: 20, w: 280, h: 280 })!;
    expect(vectorCodeLogoRect(built.content)).not.toBeNull();
    const layer = { ...createRasterLayer({ name: 'QR', width: 320, height: 320 }), vector: built.content };
    const doc = createDocument({ name: 'Poster', width: 320, height: 320, layers: [layer], activeLayerId: layer.id });
    const exported = await createSvgExport({ document: doc });
    const svg = await exported.blob.text();
    expect(svg).toContain('<image ');
    expect(svg).toContain(logoDataUrl);
  });
});

// Keep type import exercised
const _ecCheck: QrEcLevel = 'H';
void _ecCheck;
