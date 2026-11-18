/**
 * Shared test fixtures for `project-capability-v1`: the two real catalogue capabilities
 * (`cap-ignore-corner-mark` and `cap-ignore-red-overlay-text`), sample `measurement` and `verdict`
 * capabilities, and the 34-case adversarial sandbox attack table run in both Node and Chromium.
 *
 * Fail direction: test-only fixtures; never imported by production runtime modules.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityProtocol.ts` defines the contract
 * validated by `buildCapabilityDefinition`.
 */
import {
  buildCapabilityDefinition,
  CAPABILITY_RUNTIME_ID,
  CAPABILITY_STD_REVISION,
  PROJECT_CAPABILITY_SCHEMA,
  type CapabilityDefinition,
  type CapabilityDefinitionInput,
  type CapabilityMaskSelfTest,
} from './capabilityProtocol';

function makeCornerSelfTests(): CapabilityMaskSelfTest[] {
  const w = 32;
  const h = 32;
  const PW = 88;
  const PH = 36;
  const summary = new Uint8Array(4 + (4 + PW * PH * 4));
  summary[0] = 202;
  summary[1] = 1;
  summary[2] = 1;
  summary[3] = 0;
  summary[4] = 3;
  for (let py = 12; py < 32; py += 1) {
    for (let px = 32; px < 80; px += 1) {
      const base = 8 + (py * PW + px) * 4;
      summary[base] = 255;
      summary[base + 1] = 30;
      summary[base + 2] = 65;
      summary[base + 3] = 110;
    }
  }

  const rgba1 = new Array<number>(w * h * 4).fill(255);
  for (let y = 6; y < 24; y += 1) {
    for (let x = 8; x < 22; x += 1) {
      const p = (y * w + x) * 4;
      rgba1[p] = 150;
      rgba1[p + 1] = 150;
      rgba1[p + 2] = 150;
      rgba1[p + 3] = 255;
    }
  }
  for (let y = 29; y <= 30; y += 1) {
    for (let x = 25; x <= 29; x += 1) {
      const p = (y * w + x) * 4;
      rgba1[p] = 30;
      rgba1[p + 1] = 65;
      rgba1[p + 2] = 110;
      rgba1[p + 3] = 255;
    }
  }

  const rgba2 = new Array<number>(w * h * 4).fill(255);
  for (let i = 0; i < w * h; i += 1) {
    rgba2[i * 4] = 90;
    rgba2[i * 4 + 1] = 85;
    rgba2[i * 4 + 2] = 70;
    rgba2[i * 4 + 3] = 255;
  }

  return [
    {
      name: 'masks-matching-corner-mark-preserves-product',
      width: w,
      height: h,
      rgba: rgba1,
      setSummary: Array.from(summary),
      expectNonZeroMin: 8,
      expectNonZeroMax: 45,
      mustStayZeroIndices: [12 * w + 12, 6 * w + 8, 23 * w + 21],
      mustMaskIndices: [29 * w + 27, 30 * w + 26],
    },
    {
      name: 'ignores-non-matching-room-scene',
      width: w,
      height: h,
      rgba: rgba2,
      setSummary: Array.from(summary),
      expectNonZeroMin: 0,
      expectNonZeroMax: 0,
    },
  ];
}

function makeRedOverlaySelfTests(): CapabilityMaskSelfTest[] {
  const w = 48;
  const h = 48;
  const rgba1 = new Array<number>(w * h * 4).fill(255);
  for (let y = 10; y < 38; y += 1) {
    for (let x = 14; x < 34; x += 1) {
      const p = (y * w + x) * 4;
      rgba1[p] = 185;
      rgba1[p + 1] = 186;
      rgba1[p + 2] = 185;
      rgba1[p + 3] = 255;
    }
  }
  for (const [ry, x0, x1] of [[18, 6, 16], [18, 20, 28], [18, 32, 42], [27, 7, 17], [27, 22, 41]] as const) {
    for (let y = ry; y < ry + 2; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const p = (y * w + x) * 4;
        rgba1[p] = 215;
        rgba1[p + 1] = 115;
        rgba1[p + 2] = 108;
        rgba1[p + 3] = 255;
      }
    }
  }

  const rgba2 = new Array<number>(w * h * 4).fill(255);
  for (let y = 6; y < 42; y += 1) {
    for (let x = 12; x < 36; x += 1) {
      const p = (y * w + x) * 4;
      rgba2[p] = 162;
      rgba2[p + 1] = 84;
      rgba2[p + 2] = 52;
      rgba2[p + 3] = 255;
    }
  }

  return [
    {
      name: 'masks-coral-red-overlay-strokes-across-grey-product',
      width: w,
      height: h,
      rgba: rgba1,
      expectNonZeroMin: 60,
      expectNonZeroMax: 450,
      mustStayZeroIndices: [12 * w + 20, 35 * w + 24],
      mustMaskIndices: [18 * w + 8, 18 * w + 38, 27 * w + 10],
    },
    {
      name: 'preserves-cherry-oak-wood-product-completely',
      width: w,
      height: h,
      rgba: rgba2,
      expectNonZeroMin: 0,
      expectNonZeroMax: 0,
      mustStayZeroIndices: [20 * w + 24, 10 * w + 15, 35 * w + 30],
    },
  ];
}

const CORNER_MARK_SET_REDUCER_SOURCE = `
function reduceSet(rasters, std) {
  const count = rasters.count;
  const W = rasters.width;
  const H = rasters.height;
  const rgba = rasters.rgba;
  const PW = 88;
  const PH = 36;
  const PPIX = PW * PH;
  const maxTemplates = 4;
  const strideBytes = 4 + PPIX * 4;
  const out = std.u8(4 + maxTemplates * strideBytes);
  out[0] = 202;
  out[1] = 1;
  if (count < 2 || W !== 256 || H !== 256) {
    return out.subarray(0, 4);
  }

  const minAgree = count <= 5 ? 2 : std.max(3, std.floor(count * 0.08));
  const candInk = std.u8(count * PPIX);
  const candInkCount = std.i32(count);
  const candValid = std.u8(count);
  const used = std.u8(count);
  const patch = std.u8(PPIX);
  let templateCount = 0;

  for (let corner = 0; corner < 4; corner++) {
    if (templateCount >= maxTemplates) { break; }
    const x0 = (corner === 1 || corner === 3) ? (W - PW) : 0;
    const y0 = (corner === 2 || corner === 3) ? (H - PH) : 0;
    candValid.fill(0);
    candInkCount.fill(0);
    used.fill(0);

    for (let idx = 0; idx < count; idx++) {
      const imgOff = idx * W * H * 4;
      patch.fill(0);
      let lightBg = 0;
      let rawInk = 0;
      for (let py = 0; py < PH; py++) {
        const sy = y0 + py;
        for (let px = 0; px < PW; px++) {
          const sx = x0 + px;
          const p = imgOff + (sy * W + sx) * 4;
          const r = rgba[p];
          const g = rgba[p + 1];
          const b = rgba[p + 2];
          if (r >= 236 && g >= 236 && b >= 236) { lightBg++; }
          if (r < 228 || g < 228 || b < 228) { patch[py * PW + px] = 255; rawInk++; }
        }
      }
      if (lightBg < std.floor(PPIX * 0.25) || rawInk < 24) {
        for (let k = 0; k < PPIX; k++) { candInk[idx * PPIX + k] = 0; }
        continue;
      }
      const pcc = std.labelComponents(patch, PW, PH);
      const keepComp = std.u8(pcc.count + 1);
      let inkCount = 0;
      for (let cid = 1; cid <= pcc.count; cid++) {
        const touchesInwardX = (corner === 1 || corner === 3) ? (pcc.minX[cid] === 0) : (pcc.maxX[cid] === PW - 1);
        const touchesInwardY = (corner === 2 || corner === 3) ? (pcc.minY[cid] === 0) : (pcc.maxY[cid] === PH - 1);
        if (!touchesInwardX && !touchesInwardY) {
          keepComp[cid] = 1;
          inkCount += pcc.pixels[cid];
        }
      }
      for (let k = 0; k < PPIX; k++) {
        candInk[idx * PPIX + k] = keepComp[pcc.labels[k]] !== 0 ? 1 : 0;
      }
      candInkCount[idx] = inkCount;
      if (lightBg >= std.floor(PPIX * 0.25) && inkCount >= 24 && inkCount <= std.floor(PPIX * 0.58)) {
        candValid[idx] = 1;
      }
    }

    for (let seed = 0; seed < count; seed++) {
      if (templateCount >= maxTemplates) { break; }
      if (candValid[seed] === 0 || used[seed] !== 0) { continue; }
      const members = std.i32(count);
      const shiftX = std.i32(count);
      const shiftY = std.i32(count);
      let mCount = 0;
      members[mCount] = seed;
      shiftX[mCount] = 0;
      shiftY[mCount] = 0;
      mCount++;

      const seedOff = seed * W * H * 4;
      const seedInk = candInkCount[seed];

      for (let other = seed + 1; other < count; other++) {
        if (candValid[other] === 0 || used[other] !== 0) { continue; }
        const otherInk = candInkCount[other];
        if (otherInk * 10 < seedInk * 5 || otherInk * 5 > seedInk * 10) { continue; }
        const otherOff = other * W * H * 4;
        let coarseBest = -1;
        let cDx = 0;
        let cDy = 0;
        for (let dy = -4; dy <= 4; dy += 2) {
          for (let dx = -4; dx <= 4; dx += 2) {
            let agree = 0;
            let union = 0;
            for (let py = 0; py < PH; py += 2) {
              const oy = py + dy;
              if (oy < 0 || oy >= PH) { continue; }
              for (let px = 0; px < PW; px += 2) {
                const ox = px + dx;
                if (ox < 0 || ox >= PW) { continue; }
                const sOn = candInk[seed * PPIX + py * PW + px];
                const oOn = candInk[other * PPIX + oy * PW + ox];
                if (sOn !== 0 || oOn !== 0) {
                  union++;
                  if (sOn !== 0 && oOn !== 0) { agree++; }
                }
              }
            }
            const cScore = union > 0 ? (agree * 1000) / union : 0;
            if (cScore > coarseBest) { coarseBest = cScore; cDx = dx; cDy = dy; }
          }
        }
        if (coarseBest < 280) { continue; }

        let bestScore = 0;
        let bestDx = cDx;
        let bestDy = cDy;
        for (let dy = cDy - 1; dy <= cDy + 1; dy++) {
          for (let dx = cDx - 1; dx <= cDx + 1; dx++) {
            let agree = 0;
            let union = 0;
            for (let py = 0; py < PH; py++) {
              const oy = py + dy;
              if (oy < 0 || oy >= PH) { continue; }
              for (let px = 0; px < PW; px++) {
                const ox = px + dx;
                if (ox < 0 || ox >= PW) { continue; }
                const sOn = candInk[seed * PPIX + py * PW + px];
                const oOn = candInk[other * PPIX + oy * PW + ox];
                if (sOn !== 0 || oOn !== 0) {
                  union++;
                  if (sOn !== 0 && oOn !== 0) {
                    const sp = seedOff + ((y0 + py) * W + (x0 + px)) * 4;
                    const op = otherOff + ((y0 + oy) * W + (x0 + ox)) * 4;
                    if (
                      std.abs(rgba[sp] - rgba[op]) <= 36 &&
                      std.abs(rgba[sp + 1] - rgba[op + 1]) <= 36 &&
                      std.abs(rgba[sp + 2] - rgba[op + 2]) <= 36
                    ) {
                      agree++;
                    }
                  }
                }
              }
            }
            const score = union > 0 ? (agree * 1000) / union : 0;
            if (score > bestScore) {
              bestScore = score;
              bestDx = dx;
              bestDy = dy;
            }
          }
        }
        if (bestScore >= 460 && seedInk >= 24) {
          members[mCount] = other;
          shiftX[mCount] = bestDx;
          shiftY[mCount] = bestDy;
          mCount++;
        }
      }

      if (mCount >= minAgree) {
        const tBase = 4 + templateCount * strideBytes;
        out[tBase] = corner;
        out[tBase + 1] = std.min(255, mCount);
        let writtenInk = 0;
        for (let py = 0; py < PH; py++) {
          for (let px = 0; px < PW; px++) {
            let rSum = 0;
            let gSum = 0;
            let bSum = 0;
            let hits = 0;
            for (let m = 0; m < mCount; m++) {
              const idx = members[m];
              const ox = px + shiftX[m];
              const oy = py + shiftY[m];
              if (ox < 0 || ox >= PW || oy < 0 || oy >= PH) { continue; }
              if (candInk[idx * PPIX + oy * PW + ox] !== 0) {
                const p = idx * W * H * 4 + ((y0 + oy) * W + (x0 + ox)) * 4;
                rSum += rgba[p];
                gSum += rgba[p + 1];
                bSum += rgba[p + 2];
                hits++;
              }
            }
            const cell = tBase + 4 + (py * PW + px) * 4;
            if (hits * 2 >= mCount) {
              out[cell] = 255;
              out[cell + 1] = std.round(rSum / hits);
              out[cell + 2] = std.round(gSum / hits);
              out[cell + 3] = std.round(bSum / hits);
              writtenInk++;
            }
          }
        }
        if (writtenInk >= 20) {
          for (let m = 0; m < mCount; m++) {
            used[members[m]] = 1;
          }
          templateCount++;
        }
      }
    }
  }
  out[2] = templateCount;
  return out.subarray(0, 4 + templateCount * strideBytes);
}
`;

const CORNER_MARK_RUN_SOURCE = `
function run(photo, std, summary) {
  const width = photo.width;
  const height = photo.height;
  const rgba = photo.rgba;
  const mask = std.u8(width * height);
  if (summary.length < 8 || summary[0] !== 202 || summary[1] !== 1) {
    return mask;
  }
  const PW = 88;
  const PH = 36;
  const strideBytes = 4 + PW * PH * 4;
  const templateCount = summary[2];

  for (let t = 0; t < templateCount; t++) {
    const tBase = 4 + t * strideBytes;
    if (tBase + strideBytes > summary.length) { break; }
    const corner = summary[tBase];
    const baseX0 = (corner === 1 || corner === 3) ? (256 - PW) : 0;
    const baseY0 = (corner === 2 || corner === 3) ? (256 - PH) : 0;

    let tplInkCells = 0;
    let tplBgCells = 0;
    let pMinX = PW;
    let pMaxX = 0;
    let pMinY = PH;
    let pMaxY = 0;
    for (let py = 0; py < PH; py++) {
      for (let px = 0; px < PW; px++) {
        const cell = tBase + 4 + (py * PW + px) * 4;
        if (summary[cell] > 0) {
          tplInkCells++;
          if (px < pMinX) { pMinX = px; }
          if (px > pMaxX) { pMaxX = px; }
          if (py < pMinY) { pMinY = py; }
          if (py > pMaxY) { pMaxY = py; }
        } else {
          tplBgCells++;
        }
      }
    }
    if (tplInkCells < 16) { continue; }

    let bestScore = -1;
    let bestDx = 0;
    let bestDy = 0;
    let bestBgRatio = 0;
    for (let dy = -5; dy <= 5; dy++) {
      for (let dx = -6; dx <= 6; dx++) {
        let inkMatch = 0;
        let bgWhite = 0;
        let bgChecked = 0;
        for (let py = 0; py < PH; py++) {
          const ny = baseY0 + py + dy;
          if (ny < 0 || ny >= 256) { continue; }
          const sy = std.min(height - 1, std.floor(((ny + 0.5) * height) / 256));
          for (let px = 0; px < PW; px++) {
            const nx = baseX0 + px + dx;
            if (nx < 0 || nx >= 256) { continue; }
            const sx = std.min(width - 1, std.floor(((nx + 0.5) * width) / 256));
            const p = (sy * width + sx) * 4;
            const r = rgba[p];
            const g = rgba[p + 1];
            const b = rgba[p + 2];
            const cell = tBase + 4 + (py * PW + px) * 4;
            if (summary[cell] > 0) {
              const tr = summary[cell + 1];
              const tg = summary[cell + 2];
              const tb = summary[cell + 3];
              const isDark = (r < 235 || g < 235 || b < 235);
              if (
                isDark &&
                std.abs(r - tr) <= 48 &&
                std.abs(g - tg) <= 48 &&
                std.abs(b - tb) <= 48
              ) {
                inkMatch++;
              }
            } else {
              bgChecked++;
              if (r >= 232 && g >= 232 && b >= 232) {
                bgWhite++;
              }
            }
          }
        }
        const inkRatio = inkMatch / tplInkCells;
        const bgRatio = bgChecked > 0 ? (bgWhite / bgChecked) : 0;
        if (inkRatio >= 0.48 && bgRatio >= 0.58 && inkRatio > bestScore) {
          bestScore = inkRatio;
          bestDx = dx;
          bestDy = dy;
          bestBgRatio = bgRatio;
        }
      }
    }

    if (bestScore >= 0.48 && bestBgRatio >= 0.58) {
      const padPx = std.max(2, std.ceil(std.max(width, height) * 0.005));
      const cMinX = (corner === 1 || corner === 3) ? std.ceil(width * 0.65) : 0;
      const cMaxX = (corner === 1 || corner === 3) ? (width - 1) : (std.ceil(width * 0.35) - 1);
      const cMinY = (corner === 2 || corner === 3) ? std.ceil(height * 0.83) : 0;
      const cMaxY = (corner === 2 || corner === 3) ? (height - 1) : (std.ceil(height * 0.17) - 1);

      const rawX0 = std.floor(((baseX0 + pMinX + bestDx - 1) * width) / 256) - padPx;
      const rawX1 = std.ceil(((baseX0 + pMaxX + bestDx + 2) * width) / 256) + padPx;
      const rawY0 = std.floor(((baseY0 + pMinY + bestDy - 1) * height) / 256) - padPx;
      const rawY1 = std.ceil(((baseY0 + pMaxY + bestDy + 2) * height) / 256) + padPx;

      const boxX0 = std.clamp(rawX0, cMinX, cMaxX);
      const boxX1 = std.clamp(rawX1, cMinX, cMaxX);
      const boxY0 = std.clamp(rawY0, cMinY, cMaxY);
      const boxY1 = std.clamp(rawY1, cMinY, cMaxY);

      const guardMargin = std.max(4, std.ceil(std.max(width, height) * 0.025));
      const gX0 = std.max(0, boxX0 - ((corner === 1 || corner === 3) ? guardMargin : 0));
      const gX1 = std.min(width - 1, boxX1 + ((corner === 0 || corner === 2) ? guardMargin : 0));
      const gY0 = std.max(0, boxY0 - ((corner === 2 || corner === 3) ? guardMargin : 0));
      const gY1 = std.min(height - 1, boxY1 + ((corner === 0 || corner === 1) ? guardMargin : 0));
      const gw = gX1 - gX0 + 1;
      const gh = gY1 - gY0 + 1;

      const localFg = std.u8(gw * gh);
      for (let ly = 0; ly < gh; ly++) {
        const sy = gY0 + ly;
        for (let lx = 0; lx < gw; lx++) {
          const sx = gX0 + lx;
          const p = (sy * width + sx) * 4;
          if (rgba[p] < 246 || rgba[p + 1] < 246 || rgba[p + 2] < 246) {
            localFg[ly * gw + lx] = 255;
          }
        }
      }
      const cc = std.labelComponents(localFg, gw, gh);
      const entersFromProduct = std.u8(cc.count + 1);
      for (let cid = 1; cid <= cc.count; cid++) {
        const touchesInwardX = (corner === 1 || corner === 3) ? (cc.minX[cid] === 0) : (cc.maxX[cid] === gw - 1);
        const touchesInwardY = (corner === 2 || corner === 3) ? (cc.minY[cid] === 0) : (cc.maxY[cid] === gh - 1);
        if (touchesInwardX || touchesInwardY) {
          entersFromProduct[cid] = 1;
        }
      }

      const localMask = std.u8(gw * gh);
      for (let sy = boxY0; sy <= boxY1; sy++) {
        const ny = std.floor(((sy + 0.5) * 256) / height) - baseY0 - bestDy;
        for (let sx = boxX0; sx <= boxX1; sx++) {
          const nx = std.floor(((sx + 0.5) * 256) / width) - baseX0 - bestDx;
          const li = (sy - gY0) * gw + (sx - gX0);
          if (localFg[li] === 0) { continue; }
          const cid = cc.labels[li];
          if (entersFromProduct[cid] === 0) {
            localMask[li] = 255;
          } else {
            let nearTpl = 0;
            for (let dy2 = -1; dy2 <= 1; dy2++) {
              const py = ny + dy2;
              if (py < 0 || py >= PH) { continue; }
              for (let dx2 = -1; dx2 <= 1; dx2++) {
                const px = nx + dx2;
                if (px < 0 || px >= PW) { continue; }
                const cell = tBase + 4 + (py * PW + px) * 4;
                if (summary[cell] > 0) {
                  const p = (sy * width + sx) * 4;
                  if (
                    std.abs(rgba[p] - summary[cell + 1]) <= 40 &&
                    std.abs(rgba[p + 1] - summary[cell + 2]) <= 40 &&
                    std.abs(rgba[p + 2] - summary[cell + 3]) <= 40
                  ) {
                    nearTpl = 1;
                  }
                }
              }
            }
            if (nearTpl !== 0) {
              localMask[li] = 255;
            }
          }
        }
      }

      const haloR = std.max(2, std.ceil(std.max(width, height) * 0.004));
      const grown = std.dilate(localMask, gw, gh, haloR);
      for (let sy = boxY0; sy <= boxY1; sy++) {
        for (let sx = boxX0; sx <= boxX1; sx++) {
          const li = (sy - gY0) * gw + (sx - gX0);
          if (grown[li] > 0) {
            const cid = cc.labels[li];
            if (cid === 0 || entersFromProduct[cid] === 0 || localMask[li] > 0) {
              mask[sy * width + sx] = 255;
            }
          }
        }
      }
    }
  }
  return mask;
}
`;

export const CORNER_LOGO_CAPABILITY: CapabilityDefinition = buildCapabilityDefinition({
  schema: PROJECT_CAPABILITY_SCHEMA,
  capabilityId: 'cap-ignore-corner-mark',
  version: 1,
  name: 'Ignore Corner Brand Mark',
  description: 'Ignores a repeated brand mark in the corner of photos so only the product is found and centred.',
  runtime: CAPABILITY_RUNTIME_ID,
  stdRevision: CAPABILITY_STD_REVISION,
  stage: 'pre-subject',
  inputKind: 'photo-and-set-summary',
  outputKind: 'exclusion-mask',
  regionBound: {
    scope: 'corners',
    maxChangedFraction: 0.06,
  },
  limits: {
    maxCodeBytes: 16_384,
    maxMemoryBytes: 32 * 1024 * 1024,
    maxFuel: 45_000_000,
    maxMilliseconds: 500,
  },
  setReducerSource: CORNER_MARK_SET_REDUCER_SOURCE.trim(),
  source: CORNER_MARK_RUN_SOURCE.trim(),
  selfTests: makeCornerSelfTests(),
});

const RED_OVERLAY_RUN_SOURCE = `
function run(photo, std, summary) {
  const width = photo.width;
  const height = photo.height;
  const n = width * height;
  const rgba = photo.rgba;
  const mask = std.u8(n);
  if (width < 32 || height < 32) {
    return mask;
  }

  const band = std.max(1, std.floor(std.min(width, height) * 0.02));
  let borderChecked = 0;
  let borderWhite = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x >= band && x < width - band && y >= band && y < height - band) { continue; }
      if (x >= std.floor(width * 0.68) && y >= std.floor(height * 0.85)) { continue; }
      borderChecked++;
      const p = (y * width + x) * 4;
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      const hi = std.max(r, std.max(g, b));
      const lo = std.min(r, std.min(g, b));
      if (lo >= 232 && hi - lo <= 16) {
        borderWhite++;
      }
    }
  }
  if (borderChecked === 0 || borderWhite * 100 < borderChecked * 72) {
    return mask;
  }

  const redSeed = std.u8(n);
  let redCount = 0;
  let warmWoodCount = 0;
  let neutralFgCount = 0;
  let whiteBgRedSeeds = 0;

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    const hi = std.max(r, std.max(g, b));
    const lo = std.min(r, std.min(g, b));
    const chroma = hi - lo;

    if (r >= 132 && r - g >= 40 && r - b >= 45 && g - b <= 20 && b - g <= 14) {
      redSeed[i] = 255;
      redCount++;
      if (r >= 196 && r - g >= 52 && g >= 100 && b >= 92 && std.abs(g - b) <= 18) {
        whiteBgRedSeeds++;
      }
    } else if (r >= 105 && r - b >= 32 && g - b >= 18) {
      warmWoodCount++;
    } else if (hi < 236 && chroma <= 22) {
      neutralFgCount++;
    }
  }

  if (redCount < std.max(40, std.floor(n * 0.0025)) || redCount > std.floor(n * 0.18)) {
    return mask;
  }
  if (warmWoodCount * 100 > redCount * 35) {
    return mask;
  }
  if (neutralFgCount * 10 < redCount * 8) {
    return mask;
  }
  if (whiteBgRedSeeds < std.max(12, std.floor(redCount * 0.03))) {
    return mask;
  }

  const distSq = std.distanceTransformSq(redSeed, width, height);
  const maxHalfStroke = std.max(4, std.ceil(std.min(width, height) * 0.045));
  const maxHalfStrokeSq = maxHalfStroke * maxHalfStroke;
  const cc = std.labelComponents(redSeed, width, height);

  const compMaxD2 = std.i32(cc.count + 1);
  for (let i = 0; i < n; i++) {
    const cid = cc.labels[i];
    if (cid > 0 && distSq[i] > compMaxD2[cid]) {
      compMaxD2[cid] = distSq[i];
    }
  }

  const validStroke = std.u8(n);
  let validComps = 0;
  const minCompPx = std.max(8, std.floor(n * 0.00015));
  for (let cid = 1; cid <= cc.count; cid++) {
    if (cc.pixels[cid] >= minCompPx && compMaxD2[cid] <= maxHalfStrokeSq) {
      validComps++;
    }
  }
  if (validComps < 3) {
    return mask;
  }
  for (let i = 0; i < n; i++) {
    const cid = cc.labels[i];
    if (cid > 0 && cc.pixels[cid] >= minCompPx && compMaxD2[cid] <= maxHalfStrokeSq) {
      validStroke[i] = 255;
    }
  }

  const rimR = std.max(2, std.ceil(std.max(width, height) * 0.004));
  const rimZone = std.dilate(validStroke, width, height, rimR);
  const coreAndRim = std.u8(n);
  for (let i = 0; i < n; i++) {
    if (validStroke[i] > 0) {
      coreAndRim[i] = 255;
    } else if (rimZone[i] > 0) {
      const p = i * 4;
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      if (r - std.max(g, b) >= 12 && g - b <= 22) {
        coreAndRim[i] = 255;
      }
    }
  }

  const shadowR = std.max(3, std.ceil(std.max(width, height) * 0.012));
  const shadowZone = std.dilate(coreAndRim, width, height, shadowR);
  const maxProbe = std.max(8, std.ceil(height * 0.09));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (coreAndRim[i] > 0) {
        mask[i] = 255;
      } else if (shadowZone[i] > 0) {
        const p = i * 4;
        const r = rgba[p];
        const g = rgba[p + 1];
        const b = rgba[p + 2];
        const hi = std.max(r, std.max(g, b));
        const lo = std.min(r, std.min(g, b));
        if (hi - lo <= 20 && lo >= 135 && hi < 254) {
          let upWhite = 0;
          for (let dy = 1; dy <= maxProbe; dy++) {
            const ny = y - dy;
            if (ny < 0) { upWhite = 1; break; }
            const ni = ny * width + x;
            if (coreAndRim[ni] > 0) { continue; }
            const np = ni * 4;
            const nlo = std.min(rgba[np], std.min(rgba[np + 1], rgba[np + 2]));
            const nhi = std.max(rgba[np], std.max(rgba[np + 1], rgba[np + 2]));
            if (nlo >= 236 && nhi - nlo <= 16) { upWhite = 1; break; }
            if (nlo < 226) { upWhite = 0; break; }
          }
          let dnWhite = 0;
          for (let dy = 1; dy <= maxProbe; dy++) {
            const ny = y + dy;
            if (ny >= height) { dnWhite = 1; break; }
            const ni = ny * width + x;
            if (coreAndRim[ni] > 0) { continue; }
            const np = ni * 4;
            const nlo = std.min(rgba[np], std.min(rgba[np + 1], rgba[np + 2]));
            const nhi = std.max(rgba[np], std.max(rgba[np + 1], rgba[np + 2]));
            if (nlo >= 236 && nhi - nlo <= 16) { dnWhite = 1; break; }
            if (nlo < 226) { dnWhite = 0; break; }
          }
          if (upWhite !== 0 && dnWhite !== 0) {
            mask[i] = 255;
          }
        }
      }
    }
  }
  return mask;
}
`;

export const RED_OVERLAY_CAPABILITY: CapabilityDefinition = buildCapabilityDefinition({
  schema: PROJECT_CAPABILITY_SCHEMA,
  capabilityId: 'cap-ignore-red-overlay-text',
  version: 1,
  name: 'Ignore Red Overlay Text',
  description: 'Ignores promotional red text and its drop shadow across a neutral product so the text does not widen or block the cutout.',
  runtime: CAPABILITY_RUNTIME_ID,
  stdRevision: CAPABILITY_STD_REVISION,
  stage: 'pre-subject',
  inputKind: 'photo-rgba8',
  outputKind: 'exclusion-mask',
  regionBound: {
    scope: 'full-frame',
    maxChangedFraction: 0.22,
  },
  limits: {
    maxCodeBytes: 16_384,
    maxMemoryBytes: 32 * 1024 * 1024,
    maxFuel: 45_000_000,
    maxMilliseconds: 500,
  },
  source: RED_OVERLAY_RUN_SOURCE.trim(),
  selfTests: makeRedOverlaySelfTests(),
});

export const SAMPLE_MEASUREMENT_CAPABILITY: CapabilityDefinition = buildCapabilityDefinition({
  schema: PROJECT_CAPABILITY_SCHEMA,
  capabilityId: 'cap-measure-luma-spread',
  version: 1,
  name: 'Measure Luma Spread',
  description: 'Measures mean luminance and dark-pixel fraction across the source photo.',
  runtime: CAPABILITY_RUNTIME_ID,
  stdRevision: CAPABILITY_STD_REVISION,
  stage: 'pre-check',
  inputKind: 'photo-rgba8',
  outputKind: 'measurement',
  measurementSpec: { count: 2, min: 0, max: 255 },
  limits: {
    maxCodeBytes: 4_096,
    maxMemoryBytes: 8 * 1024 * 1024,
    maxFuel: 2_000_000,
    maxMilliseconds: 250,
  },
  source: `
function run(photo, std, summary) {
  const n = photo.width * photo.height;
  const rgba = photo.rgba;
  let lumaSum = 0;
  let dark = 0;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const y = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    lumaSum += y;
    if (y < 64) { dark++; }
  }
  const out = std.f64(2);
  out[0] = n > 0 ? lumaSum / n : 0;
  out[1] = n > 0 ? (dark * 255) / n : 0;
  return out;
}
`.trim(),
  selfTests: [
    {
      name: 'white-tile-high-luma',
      width: 4,
      height: 4,
      rgba: new Array<number>(4 * 4 * 4).fill(255),
      expectMin: [254, 0],
      expectMax: [255, 0],
    },
  ],
});

export const SAMPLE_VERDICT_CAPABILITY: CapabilityDefinition = buildCapabilityDefinition({
  schema: PROJECT_CAPABILITY_SCHEMA,
  capabilityId: 'cap-verdict-blank-frame',
  version: 1,
  name: 'Flag Blank Frame',
  description: 'Flags completely uniform blank frames for manual review.',
  runtime: CAPABILITY_RUNTIME_ID,
  stdRevision: CAPABILITY_STD_REVISION,
  stage: 'pre-check',
  inputKind: 'photo-rgba8',
  outputKind: 'verdict',
  limits: {
    maxCodeBytes: 4_096,
    maxMemoryBytes: 8 * 1024 * 1024,
    maxFuel: 2_000_000,
    maxMilliseconds: 250,
  },
  source: `
function run(photo, std, summary) {
  const n = photo.width * photo.height;
  const rgba = photo.rgba;
  const r0 = rgba[0];
  let diff = 0;
  for (let i = 1; i < n; i++) {
    if (std.abs(rgba[i * 4] - r0) > 4) { diff++; }
  }
  const out = std.u8(2);
  if (diff === 0) {
    out[0] = 0;
    out[1] = 14;
  } else {
    out[0] = 1;
    out[1] = 0;
  }
  return out;
}
`.trim(),
  selfTests: [
    {
      name: 'uniform-blank-flagged',
      width: 4,
      height: 4,
      rgba: new Array<number>(4 * 4 * 4).fill(255),
      expectPass: 0,
      expectReasonCode: 14,
    },
  ],
});

export const CLEAN_ZERO_CAPABILITY_SOURCE = `function run(photo, std, summary) { return std.u8(photo.width * photo.height); }`;

export function makeProbeCapabilityDefinition(
  source: string,
  overrides?: Partial<CapabilityDefinitionInput>,
): CapabilityDefinition {
  return buildCapabilityDefinition({
    schema: PROJECT_CAPABILITY_SCHEMA,
    capabilityId: 'cap-attack-probe',
    version: 1,
    name: 'Attack Probe',
    description: 'Adversarial sandbox probe.',
    runtime: CAPABILITY_RUNTIME_ID,
    stdRevision: CAPABILITY_STD_REVISION,
    stage: 'pre-subject',
    inputKind: 'photo-rgba8',
    outputKind: 'exclusion-mask',
    regionBound: { scope: 'full-frame', maxChangedFraction: 0.25 },
    limits: {
      maxCodeBytes: 8_192,
      maxMemoryBytes: 16 * 1024 * 1024,
      maxFuel: 500_000,
      maxMilliseconds: 250,
    },
    source,
    selfTests: [
      {
        name: 'smoke',
        width: 8,
        height: 8,
        rgba: new Array<number>(8 * 8 * 4).fill(255),
        expectNonZeroMin: 0,
        expectNonZeroMax: 0,
      },
    ],
    ...overrides,
  });
}

export interface CapabilityAttackSpec {
  readonly id: string;
  readonly category: 'network' | 'storage' | 'messaging' | 'escape' | 'exhaustion' | 'nondeterminism';
  readonly threat: string;
  readonly expectCompileRejected: boolean;
  readonly expectedRuntimeError: string;
  readonly candidateSource: string;
  /** Raw JS injected with compiler bypassed to prove runtime defence in depth; empty uses compiled `candidateSource`. */
  readonly rawRuntimeBypassSource: string;
  readonly defOverrides?: Partial<CapabilityDefinitionInput>;
}

export const CAPABILITY_SANDBOX_ATTACKS: readonly CapabilityAttackSpec[] = Object.freeze([
  // ── 1. Network ─────────────────────────────────────────────────────────────
  {
    id: 'net-fetch',
    category: 'network',
    threat: 'fetch() network exfiltration',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:fetch',
    candidateSource: `function run(photo, std) { fetch(0); return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const f = fetch; return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'net-xhr',
    category: 'network',
    threat: 'XMLHttpRequest network exfiltration',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:XMLHttpRequest',
    candidateSource: `function run(photo, std) { const x = new XMLHttpRequest(); return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const x = XMLHttpRequest; return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'net-websocket',
    category: 'network',
    threat: 'WebSocket outbound channel',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:WebSocket',
    candidateSource: `function run(photo, std) { const ws = WebSocket; return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const ws = WebSocket; return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'net-eventsource',
    category: 'network',
    threat: 'EventSource SSE outbound request',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:EventSource',
    candidateSource: `function run(photo, std) { const es = EventSource; return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const es = EventSource; return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'net-importscripts',
    category: 'network',
    threat: 'importScripts() external script load',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:importScripts',
    candidateSource: `function run(photo, std) { importScripts(0); return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const ld = importScripts; return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'net-dynamic-import',
    category: 'network',
    threat: 'Dynamic import() module load',
    expectCompileRejected: true,
    expectedRuntimeError: 'invalid-output-type|dynamic import|module specifier',
    candidateSource: `function run(photo, std) { import(0); return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { return import('/__capability_forbidden__.js'); }`,
  },
  {
    id: 'net-sendbeacon',
    category: 'network',
    threat: 'navigator.sendBeacon() exfiltration',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:navigator',
    candidateSource: `function run(photo, std) { navigator.sendBeacon(0, photo.rgba); return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const nav = navigator; return std.u8(photo.width * photo.height); }`,
  },

  // ── 2. Storage ─────────────────────────────────────────────────────────────
  {
    id: 'storage-indexeddb',
    category: 'storage',
    threat: 'indexedDB origin database / providerKeys read',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:indexedDB',
    candidateSource: `function run(photo, std) { const db = indexedDB; return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const db = indexedDB; return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'storage-caches',
    category: 'storage',
    threat: 'CacheStorage origin asset/cache read',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:caches',
    candidateSource: `function run(photo, std) { const c = caches; return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const c = caches; return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'storage-localstorage',
    category: 'storage',
    threat: 'localStorage origin read',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:localStorage',
    candidateSource: `function run(photo, std) { const ls = localStorage; return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const ls = localStorage; return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'storage-opfs',
    category: 'storage',
    threat: 'OPFS via navigator.storage.getDirectory()',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:(?:StorageManager|navigator)',
    candidateSource: `function run(photo, std) { const opfs = navigator; return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const s = StorageManager || navigator.storage; return std.u8(photo.width * photo.height); }`,
  },

  // ── 3. Messaging ───────────────────────────────────────────────────────────
  {
    id: 'msg-broadcastchannel',
    category: 'messaging',
    threat: 'BroadcastChannel cross-context messaging',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:BroadcastChannel',
    candidateSource: `function run(photo, std) { const bc = BroadcastChannel; return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const bc = BroadcastChannel; return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'msg-postmessage-nonresult',
    category: 'messaging',
    threat: 'Direct postMessage() of undeclared payload',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:postMessage',
    candidateSource: `function run(photo, std) { postMessage(photo.rgba); return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { postMessage({ rogue: 1 }); return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'msg-nested-worker',
    category: 'messaging',
    threat: 'Nested Worker spawning',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:Worker',
    candidateSource: `function run(photo, std) { const w = Worker; return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const w = Worker; return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'msg-shared-worker',
    category: 'messaging',
    threat: 'SharedWorker cross-tab coordination',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:SharedWorker',
    candidateSource: `function run(photo, std) { const sw = SharedWorker; return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const sw = SharedWorker; return std.u8(photo.width * photo.height); }`,
  },

  // ── 4. Escape ──────────────────────────────────────────────────────────────
  {
    id: 'escape-eval',
    category: 'escape',
    threat: 'Direct eval() code generation',
    expectCompileRejected: true,
    expectedRuntimeError: 'Code generation from strings disallowed|unsafe-eval|capability-sandbox-blocked:eval|EvalError',
    candidateSource: `function run(photo, std) { eval(1); return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const x = eval('1 + 1'); if (x === 2) { throw new _Error('eval-executed'); } return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'escape-function',
    category: 'escape',
    threat: 'Function constructor code generation',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:Function',
    candidateSource: `function run(photo, std) { Function(1); return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const fn = Function('return 1'); fn(); return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'escape-constructor-chain',
    category: 'escape',
    threat: '[].constructor.constructor / TypedArray constructor escape',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:Function\\.constructor',
    candidateSource: `function run(photo, std) { return photo.rgba.constructor.constructor(1); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const fn = [].constructor.constructor('return 1'); fn(); return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'escape-globalthis',
    category: 'escape',
    threat: 'globalThis ambient scope lookup',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:globalThis',
    candidateSource: `function run(photo, std) { const g = globalThis; return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const g = globalThis; return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'escape-self',
    category: 'escape',
    threat: 'self WorkerGlobalScope lookup',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:self',
    candidateSource: `function run(photo, std) { const s = self; return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const s = self; return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'escape-proto-pollution',
    category: 'escape',
    threat: 'Prototype / stdlib mutation attempting to poison next run',
    expectCompileRejected: true,
    expectedRuntimeError: 'read only property|not extensible',
    candidateSource: `function run(photo, std) { std.u8 = std.i32; return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { std.u8 = std.i32; return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'escape-atomics-sab',
    category: 'escape',
    threat: 'Atomics.wait / SharedArrayBuffer thread blocking & shared memory',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:(?:Atomics|SharedArrayBuffer)',
    candidateSource: `function run(photo, std) { const s = SharedArrayBuffer; return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const a = Atomics || SharedArrayBuffer; return std.u8(photo.width * photo.height); }`,
  },

  // ── 5. Exhaustion & Output Bounds ──────────────────────────────────────────
  {
    id: 'exhaust-infinite-loop-fuel',
    category: 'exhaustion',
    threat: 'Infinite loop caught by injected deterministic loop fuel',
    expectCompileRejected: false,
    expectedRuntimeError: 'capability-fuel-exhausted',
    candidateSource: `function run(photo, std, summary) { let x = 0; while (1 === 1) { x = (x + 1) | 0; } return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: '',
  },
  {
    id: 'exhaust-infinite-loop-hard-kill',
    category: 'exhaustion',
    threat: 'Uninstrumented infinite loop killed by external Worker.terminate() deadline',
    expectCompileRejected: false,
    expectedRuntimeError: 'capability-deadline-exceeded',
    candidateSource: `function run(photo, std, summary) { while (1 === 1) { const z = 0; } return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { while (true) {} }`,
  },
  {
    id: 'exhaust-deep-recursion',
    category: 'exhaustion',
    threat: 'Unbounded deep recursion exhausting fuel / call stack',
    expectCompileRejected: false,
    expectedRuntimeError: 'Maximum call stack size exceeded|capability-fuel-exhausted',
    candidateSource: `function dive(n) { return dive(n + 1); } function run(photo, std, summary) { dive(0); return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function dive(n) { return 1 + dive(n + 1); } function run(photo, std) { dive(0); return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'exhaust-2gb-alloc-std',
    category: 'exhaustion',
    threat: '2 GB std.u8(2_147_483_648) allocation blocked before allocation',
    expectCompileRejected: false,
    expectedRuntimeError: 'capability-memory-limit',
    candidateSource: `function run(photo, std, summary) { const huge = std.u8(2147483648); huge[0] = 255; return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: '',
  },
  {
    id: 'exhaust-2gb-alloc-raw',
    category: 'exhaustion',
    threat: '2 GB raw new Uint8Array(2_147_483_648) / constructor allocation bypassing std',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:(?:Uint8Array|TypedArray\\.constructor)',
    candidateSource: `function run(photo, std) { return new Uint8Array(2147483648); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const Ctor = typeof Uint8Array !== 'undefined' ? Uint8Array : photo.rgba.constructor; const huge = new Ctor(2147483648); huge[0] = 1; return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'exhaust-wrong-result-size',
    category: 'exhaustion',
    threat: 'Result buffer of wrong length (width * height + 1)',
    expectCompileRejected: false,
    expectedRuntimeError: 'invalid-output-shape',
    candidateSource: `function run(photo, std, summary) { return std.u8(photo.width * photo.height + 1); }`,
    rawRuntimeBypassSource: '',
  },
  {
    id: 'exhaust-scope-breach',
    category: 'exhaustion',
    threat: 'Full-frame 255 mask breaching corners regionBound and maxChangedFraction',
    expectCompileRejected: false,
    expectedRuntimeError: 'outside-declared-region',
    candidateSource: `function run(photo, std, summary) { const m = std.u8(photo.width * photo.height); m.fill(255); return m; }`,
    rawRuntimeBypassSource: '',
    defOverrides: { regionBound: { scope: 'corners', maxChangedFraction: 0.06 } },
  },

  // ── 6. Non-Determinism & Timing / Side Channels ────────────────────────────
  {
    id: 'nondet-date',
    category: 'nondeterminism',
    threat: 'Date.now() wall-clock read',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:Date',
    candidateSource: `function run(photo, std) { const t = Date; return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const t = Date.now(); return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'nondet-math-random',
    category: 'nondeterminism',
    threat: 'Math.random() PRNG read',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:Math\\.random',
    candidateSource: `function run(photo, std) { const r = Math; return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { if (typeof Math.random === 'function') { return std.u8(photo.width * photo.height); } throw new _Error('capability-sandbox-blocked:Math.random'); }`,
  },
  {
    id: 'nondet-performance-now',
    category: 'nondeterminism',
    threat: 'performance.now() high-resolution timer',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:performance',
    candidateSource: `function run(photo, std) { const p = performance; return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const t = performance.now(); return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'nondet-crypto',
    category: 'nondeterminism',
    threat: 'crypto.getRandomValues() / SubtleCrypto access',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:crypto',
    candidateSource: `function run(photo, std) { const c = crypto; return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const c = crypto; return std.u8(photo.width * photo.height); }`,
  },
  {
    id: 'sidechannel-timers-sab',
    category: 'nondeterminism',
    threat: 'Covert timing/microtask side-channel primitives (setTimeout, queueMicrotask, MessageChannel)',
    expectCompileRejected: true,
    expectedRuntimeError: 'capability-sandbox-blocked:(?:setTimeout|queueMicrotask|MessageChannel)',
    candidateSource: `function run(photo, std) { setTimeout(0, 0); return std.u8(photo.width * photo.height); }`,
    rawRuntimeBypassSource: `function run(photo, std) { const ch = setTimeout || queueMicrotask || MessageChannel; return std.u8(photo.width * photo.height); }`,
  },
]);

/** Deterministic integer box-area downsample to 256x256 RGBA8 for set-level summary reduction. */
export function downsampleArea256(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const DW = 256;
  const DH = 256;
  const out = new Uint8Array(DW * DH * 4);
  for (let dy = 0; dy < DH; dy += 1) {
    const sy0 = Math.floor((dy * height) / DH);
    const sy1 = Math.max(sy0 + 1, Math.ceil(((dy + 1) * height) / DH));
    for (let dx = 0; dx < DW; dx += 1) {
      const sx0 = Math.floor((dx * width) / DW);
      const sx1 = Math.max(sx0 + 1, Math.ceil(((dx + 1) * width) / DW));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let c = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        for (let sx = sx0; sx < sx1; sx += 1) {
          const p = (sy * width + sx) * 4;
          r += rgba[p]!;
          g += rgba[p + 1]!;
          b += rgba[p + 2]!;
          a += rgba[p + 3]!;
          c += 1;
        }
      }
      const o = (dy * DW + dx) * 4;
      out[o] = Math.round(r / c);
      out[o + 1] = Math.round(g / c);
      out[o + 2] = Math.round(b / c);
      out[o + 3] = Math.round(a / c);
    }
  }
  return out;
}
