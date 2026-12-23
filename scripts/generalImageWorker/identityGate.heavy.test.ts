import { describe, expect, it } from 'vitest';
import { evaluateIdentityGate, IDENTITY_GATE_PERSON_WORK_MAX_LONG_EDGE, IDENTITY_GATE_SMALL_PERSON_MAX_LONG_EDGE, IDENTITY_GATE_SMALL_PERSON_MIN_SHORT_EDGE, type IdentityInstance } from './identityGate';

describe('identity gate', () => {

  it('evaluates large images above the bounded working size with matching verdicts for uniform edits, local person damage, and small people', () => {
    expect(IDENTITY_GATE_PERSON_WORK_MAX_LONG_EDGE).toBeGreaterThanOrEqual(1024);
    expect(IDENTITY_GATE_PERSON_WORK_MAX_LONG_EDGE).toBeLessThanOrEqual(1600);
    const lw = 1800, lh = 1200, ln = lw * lh;
    const src = new Uint8Array(ln * 4);
    const bigPerson = new Uint8Array(ln);
    const smallPerson = new Uint8Array(ln);
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
      const i = y * lw + x;
      let r = 158, g = 166, b = 176;
      if (x < 600 && y < 500) { r = 192; g = 92; b = 68; }
      else if (x >= 1200 && y >= 600) { r = 72; g = 120; b = 182; }
      if (x >= 700 && x < 1000 && y >= 150 && y < 1050) {
        bigPerson[i] = 1;
        r = y < 400 ? 214 : 52;
        g = y < 400 ? 170 : 78;
        b = y < 400 ? 140 : 108;
      } else if (x >= 250 && x < 262 && y >= 700 && y < 760) {
        smallPerson[i] = 1;
        r = 214; g = 170; b = 140;
      }
      src.set([r, g, b, 255], i * 4);
    }
    const inst: IdentityInstance[] = [
      { kind: 'person', id: 'p0', mask: bigPerson },
      { kind: 'person', id: 'p1', mask: smallPerson },
    ];
    // 1. Uniform warm edit -> PASS
    const warm = new Uint8Array(src.length);
    for (let i = 0; i < ln; i++) {
      const p = i * 4;
      warm[p] = Math.min(255, src[p]! + 12);
      warm[p + 1] = Math.min(255, src[p + 1]! + 3);
      warm[p + 2] = Math.max(0, src[p + 2]! - 10);
      warm[p + 3] = 255;
    }
    const warmRes = evaluateIdentityGate({ source: src, candidate: warm, width: lw, height: lh, instances: inst });
    expect(warmRes.pass, 'downscaled uniform warm edit must pass').toBe(true);

    // 2. Local cooling/greying on bigPerson -> FAIL
    const dmgBig = new Uint8Array(src);
    for (let y = 150; y < 400; y++) for (let x = 700; x < 1000; x++) {
      const p = (y * lw + x) * 4;
      dmgBig[p] = 188; dmgBig[p + 1] = 166; dmgBig[p + 2] = 158;
    }
    const dmgBigRes = evaluateIdentityGate({ source: src, candidate: dmgBig, width: lw, height: lh, instances: inst });
    expect(dmgBigRes.pass, 'downscaled local person damage must fail').toBe(false);
    expect(dmgBigRes.failures).toContain('person-identity');

    // 3. Local damage on small distant person -> FAIL (not lost to downscale)
    const dmgSmall = new Uint8Array(src);
    for (let y = 700; y < 760; y++) for (let x = 250; x < 262; x++) {
      const p = (y * lw + x) * 4;
      dmgSmall[p] = 185; dmgSmall[p + 1] = 165; dmgSmall[p + 2] = 160;
    }
    const dmgSmallRes = evaluateIdentityGate({ source: src, candidate: dmgSmall, width: lw, height: lh, instances: inst });
    expect(dmgSmallRes.pass, 'downscaled small distant person damage must fail').toBe(false);
    expect(dmgSmallRes.failures).toContain('person-identity');
  });

  it('evaluates small people (24 px, 40 px / 248 px, and 64 px tall) uneroded at native resolution on large photos without downscaling them', () => {
    expect(IDENTITY_GATE_SMALL_PERSON_MAX_LONG_EDGE).toBe(72);
    expect(IDENTITY_GATE_SMALL_PERSON_MIN_SHORT_EDGE).toBe(24);
    const lw = 2800, lh = 1600, ln = lw * lh;
    const clamp8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    // Shared large-photo background (>1400 px so the bounded working size path runs).
    const base = new Uint8Array(ln * 4);
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
      const p = (y * lw + x) * 4;
      let r = 158, g = 164, b = 172;
      if (x < 900 && y < 700) { r = 190; g = 96; b = 70; }
      else if (x >= 1900 && y >= 800) { r = 74; g = 118; b = 182; }
      else if (x >= 900 && x < 1900 && y < 400) { r = 196; g = 174; b = 96; }
      base[p] = r; base[p + 1] = g; base[p + 2] = b; base[p + 3] = 255;
    }

    const buildWorkerCase = (heightPx: number, widthPx: number, targetArea?: number) => {
      const src = new Uint8Array(base);
      const mask = new Uint8Array(ln);
      const x0 = 1350, y0 = 760;
      let count = 0;
      const headEnd = Math.max(4, Math.round(heightPx * 0.25));
      const torsoEnd = Math.max(headEnd + 4, Math.round(heightPx * 0.65));
      for (let dy = 0; dy < heightPx; dy++) {
        // Taper legs slightly to match a realistic silhouette and hit exact 248 px for the 40-px worker.
        const rowW = dy >= torsoEnd ? Math.max(4, Math.round(widthPx * 0.5)) : widthPx;
        const padL = Math.floor((widthPx - rowW) / 2);
        for (let dx = padL; dx < padL + rowW; dx++) {
          if (targetArea !== undefined && count >= targetArea) break;
          const x = x0 + dx, y = y0 + dy;
          const i = y * lw + x;
          mask[i] = 1;
          count++;
          const p = i * 4;
          if (dy < headEnd) { src[p] = 214; src[p + 1] = 170; src[p + 2] = 142; }
          else if (dy < torsoEnd) { src[p] = 186; src[p + 1] = 168; src[p + 2] = 132; }
          else { src[p] = 58; src[p + 1] = 72; src[p + 2] = 94; }
        }
      }
      // Subtle Attempt-B-derived cooling + desaturation (~4.0 Lab ab / ~18% chroma loss on skin/shirt).
      const applyBDamage = (inputRgba: Uint8Array) => {
        const out = new Uint8Array(inputRgba);
        for (let y = y0; y < y0 + heightPx; y++) for (let x = x0; x < x0 + widthPx; x++) {
          const i = y * lw + x;
          if (!mask[i]) continue;
          const p = i * 4;
          const r = out[p]!, g = out[p + 1]!, b = out[p + 2]!;
          const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          out[p] = clamp8(r * 0.78 + lum * 0.22 - 7);
          out[p + 1] = clamp8(g * 0.78 + lum * 0.22 - 2);
          out[p + 2] = clamp8(b * 0.78 + lum * 0.22 + 7);
        }
        return out;
      };
      const uniformWarm = new Uint8Array(src.length);
      for (let i = 0; i < ln; i++) {
        const p = i * 4;
        uniformWarm[p] = clamp8(src[p]! + 12);
        uniformWarm[p + 1] = clamp8(src[p + 1]! + 3);
        uniformWarm[p + 2] = clamp8(src[p + 2]! - 10);
        uniformWarm[p + 3] = 255;
      }
      return { src, mask, count, damaged: applyBDamage(src), uniformWarm, uniformDamaged: applyBDamage(uniformWarm) };
    };

    const cases: readonly (readonly [string, number, number, number | undefined])[] = [
      ['24-px worker', 24, 6, undefined],
      ['40-px worker (248 px)', 40, 8, 248],
      ['64-px worker', 64, 14, undefined],
    ];

    for (const [label, hPx, wPx, exactArea] of cases) {
      const c = buildWorkerCase(hPx, wPx, exactArea);
      if (exactArea !== undefined) expect(c.count, label).toBe(exactArea);
      const inst: IdentityInstance[] = [{ kind: 'person', id: label, mask: c.mask }];

      const unchangedRes = evaluateIdentityGate({ source: c.src, candidate: c.src, width: lw, height: lh, instances: inst });
      expect(unchangedRes.pass, `${label}: unchanged must pass`).toBe(true);
      expect(unchangedRes.measured, `${label}: unchanged must measure person-identity`).toContain('person-identity');

      const gradeRes = evaluateIdentityGate({ source: c.src, candidate: c.uniformWarm, width: lw, height: lh, instances: inst });
      expect(gradeRes.pass, `${label}: uniform grade must pass`).toBe(true);
      expect(gradeRes.measured, `${label}: uniform grade must measure person-identity`).toContain('person-identity');

      const dmgRes = evaluateIdentityGate({ source: c.src, candidate: c.damaged, width: lw, height: lh, instances: inst });
      expect(dmgRes.pass, `${label}: B-derived damage must fail`).toBe(false);
      expect(dmgRes.failures, `${label}: B-derived damage must fail person-identity`).toContain('person-identity');

      const gradeDmgRes = evaluateIdentityGate({ source: c.src, candidate: c.uniformDamaged, width: lw, height: lh, instances: inst });
      expect(gradeDmgRes.pass, `${label}: uniform grade + B-derived damage must fail`).toBe(false);
      expect(gradeDmgRes.failures, `${label}: uniform grade + B-derived damage must fail person-identity`).toContain('person-identity');
    }
  });
});
