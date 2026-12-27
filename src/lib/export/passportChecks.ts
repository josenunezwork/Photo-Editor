import {
  PASSPORT_PPI,
  passportOutputPixels,
  rotatePointAroundCenter,
  type PassportBackgroundRule,
  type PassportFramingResult,
  type PassportRule,
} from './passportRules';

export type PassportCheckId = 'resolution' | 'head-size' | 'background' | 'shadow' | 'lighting';
export type PassportCheckStatus = 'pass' | 'warn';

export interface PassportCheckItem {
  readonly id: PassportCheckId;
  readonly status: PassportCheckStatus;
  readonly text: string;
}

export interface PassportCheckSample {
  /** Working preview RGBA8 pixels in the upright (quarter-turned) orientation. */
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  /** Optional on-device subject outline mask (`width × height`, 0..255) in the same upright orientation. */
  readonly subjectAlpha: Uint8Array | null;
}

export interface PassportCheckInput {
  readonly rule: PassportRule;
  readonly framing: PassportFramingResult;
  /** Without a head there is nothing to say about its size, the wall behind it or the light on it. */
  readonly headKnown: boolean;
  /** Full-resolution upright photo pixel size (for real resolution check). */
  readonly fullPhotoWidth: number;
  readonly fullPhotoHeight: number;
  readonly straightenDeg: number;
  readonly sample: PassportCheckSample | null;
}

function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function chroma(r: number, g: number, b: number): number {
  return Math.max(r, g, b) - Math.min(r, g, b);
}

/** What is wrong with the color of the wall for this document, or null. Cream has a chroma of up to about 47. */
function backgroundColorFault(rule: PassportBackgroundRule, light: number, color: number): string | null {
  switch (rule) {
    case 'white-or-off-white':
      return light < 192 || color > 24 ? 'The background is not white or off-white' : null;
    case 'light-gray':
      return light < 140 || light > 246 || color > 22 ? 'The background is not light gray' : null;
    case 'plain-light':
    case 'white-or-light':
      return light < 162 || color > 48 ? 'The background is too dark or colored' : null;
    case 'no-white':
      if (light > 235 && color < 12) return 'The background looks white. France does not allow white.';
      return light < 135 || color > 42 ? 'The background is not light gray or light blue' : null;
    case 'any':
      return null;
  }
}

/** The light on the skin of one half of the face: its brightest quarter, so that dark hair in that half does not count. */
function skinLight(luminances: number[]): number {
  luminances.sort((a, b) => a - b);
  return luminances[Math.floor(luminances.length * 0.75)]!;
}

/**
 * Inspects the passport crop and returns plain-language ticks and hints without ever altering pixels.
 */
export function evaluatePassportChecks(input: PassportCheckInput): readonly PassportCheckItem[] {
  const checks: PassportCheckItem[] = [];
  const { framing, fullPhotoHeight, fullPhotoWidth, headKnown, rule, sample, straightenDeg } = input;

  // 1. Resolution check against 300 ppi required pixel size.
  const required = passportOutputPixels(rule, PASSPORT_PPI);
  const actualW = Math.round(framing.crop.width);
  const actualH = Math.round(framing.crop.height);
  if (actualW < required.width || actualH < required.height) {
    const ratioW = actualW / required.width;
    const ratioH = actualH / required.height;
    const [got, need] = ratioW <= ratioH ? [actualW, required.width] : [actualH, required.height];
    checks.push({
      id: 'resolution',
      status: 'warn',
      text: `The photo is too small: ${got.toString()} of ${need.toString()} pixels`,
    });
  } else {
    checks.push({
      id: 'resolution',
      status: 'pass',
      text: `Large enough: ${actualW.toString()} × ${actualH.toString()} pixels`,
    });
  }
  if (!headKnown) return checks;

  // Sample the cropped passport frame on a fast 96-row grid (typically ~75×96) for top-edge clipping,
  // background, shadow-behind-head, and face-lighting analysis.
  const hasSample = sample !== null
    && sample.width >= 8
    && sample.height >= 8
    && sample.rgba.length === sample.width * sample.height * 4;

  const gridH = 96;
  const gridW = Math.max(32, Math.round(gridH * (rule.widthMm / rule.heightMm)));
  let gridL: Float32Array | null = null;
  let gridChroma: Float32Array | null = null;
  let gridAlpha: Uint8Array | null = null;
  let topEdgeClipped = framing.subjectTopLineFrac !== null && framing.subjectTopLineFrac < 0.01;

  if (hasSample) {
    const scaleX = sample.width / Math.max(1, fullPhotoWidth);
    const scaleY = sample.height / Math.max(1, fullPhotoHeight);
    const sCx = sample.width / 2;
    const sCy = sample.height / 2;

    gridL = new Float32Array(gridW * gridH);
    gridChroma = new Float32Array(gridW * gridH);
    gridAlpha = new Uint8Array(gridW * gridH);
    const hasMask = sample.subjectAlpha !== null && sample.subjectAlpha.length === sample.width * sample.height;

    for (let gy = 0; gy < gridH; gy += 1) {
      const uy = (framing.crop.y + ((gy + 0.5) / gridH) * framing.crop.height) * scaleY;
      for (let gx = 0; gx < gridW; gx += 1) {
        const ux = (framing.crop.x + ((gx + 0.5) / gridW) * framing.crop.width) * scaleX;
        const src = rotatePointAroundCenter(ux, uy, sCx, sCy, -straightenDeg);
        const px = Math.max(0, Math.min(sample.width - 1, Math.round(src.x)));
        const py = Math.max(0, Math.min(sample.height - 1, Math.round(src.y)));
        const pIdx = py * sample.width + px;
        const off = pIdx * 4;
        // Flatten transparent pixels over white to match what passport export writes.
        const a = sample.rgba[off + 3]! / 255;
        const r = sample.rgba[off]! * a + 255 * (1 - a);
        const g = sample.rgba[off + 1]! * a + 255 * (1 - a);
        const b = sample.rgba[off + 2]! * a + 255 * (1 - a);
        const gIdx = gy * gridW + gx;
        gridL[gIdx] = luminance(r, g, b);
        gridChroma[gIdx] = chroma(r, g, b);
        if (hasMask) {
          gridAlpha[gIdx] = sample.subjectAlpha![pIdx]!;
        } else {
          // Without a subject mask, treat an elliptical head-and-shoulders core as foreground and upper corners as background.
          const nx = (gx + 0.5) / gridW;
          const ny = (gy + 0.5) / gridH;
          const headCy = (framing.topLineFrac + framing.chinLineFrac) / 2;
          const headRy = Math.max(0.15, (framing.chinLineFrac - framing.topLineFrac) / 2);
          const headRx = headRy * 0.72 * (rule.heightMm / rule.widthMm);
          const inHead = ((nx - framing.headCenterFrac) / headRx) ** 2 + ((ny - headCy) / headRy) ** 2 <= 1;
          const inShoulders = ny > framing.chinLineFrac && Math.abs(nx - framing.headCenterFrac) < headRx * 1.7;
          gridAlpha[gIdx] = inHead || inShoulders ? 255 : 0;
        }
      }
    }

    if (hasMask && !topEdgeClipped) {
      const headMidX = Math.round(framing.headCenterFrac * gridW);
      const halfSpan = Math.max(6, Math.round(gridW * 0.42));
      const xStart = Math.max(0, headMidX - halfSpan);
      const xEnd = Math.min(gridW - 1, headMidX + halfSpan);
      let topRowForeground = 0;
      for (let x = xStart; x <= xEnd; x += 1) {
        if (gridAlpha[x]! >= 128) topRowForeground += 1;
      }
      if (topRowForeground >= Math.max(4, Math.round(gridW * 0.12))) {
        topEdgeClipped = true;
      }
    }
  }

  // 2. Head height and framing margins in exact millimetres.
  const headText = `${framing.headMm.toFixed(1)} mm`;
  const rangeText = rule.id === 'custom'
    ? `about ${rule.headTargetMm.toString()} mm`
    : `${rule.headMinMm.toString()}–${rule.headMaxMm.toString()} mm`;
  if (framing.headMm < rule.headMinMm - 0.1) {
    checks.push({
      id: 'head-size',
      status: 'warn',
      text: `Head is too small: ${headText} (needs ${rangeText}). ${framing.zoom >= framing.maxZoom ? 'Use a closer photo.' : 'Zoom in.'}`,
    });
  } else if (framing.headMm > rule.headMaxMm + 0.1) {
    checks.push({
      id: 'head-size',
      status: 'warn',
      text: `Head is too large: ${headText} (needs ${rangeText}). ${framing.zoom <= framing.minZoom ? 'Use a photo taken further back.' : 'Zoom out.'}`,
    });
  } else if (topEdgeClipped) {
    checks.push({
      id: 'head-size',
      status: 'warn',
      text: 'The top of the head is cut off. Zoom out or drag the photo down.',
    });
  } else if (framing.topMarginMm < 1.5) {
    checks.push({
      id: 'head-size',
      status: 'warn',
      text: `Too little room above the head (${framing.topMarginMm.toFixed(1)} mm)`,
    });
  } else if (framing.bottomMarginMm < 3) {
    checks.push({
      id: 'head-size',
      status: 'warn',
      text: 'The chin is too close to the bottom edge',
    });
  } else if (Math.abs(framing.headCenterFrac - 0.5) > 0.12) {
    const canPanSideways = framing.panLimits.maxX - framing.panLimits.minX > 4;
    checks.push({
      id: 'head-size',
      status: 'warn',
      text: canPanSideways
        ? 'The head is off center. Drag the photo sideways.'
        : 'The head is off center',
    });
  } else {
    checks.push({
      id: 'head-size',
      status: 'pass',
      text: `Head size fits: ${headText} (${rangeText})`,
    });
  }

  if (!gridL || !gridChroma || !gridAlpha) {
    return checks;
  }

  // 3. Background evenness & tone check (upper 75% where background is expected).
  const bgLimitY = Math.round(gridH * 0.78);
  let bgCount = 0;
  let bgSumL = 0;
  let bgSumL2 = 0;
  let bgSumChroma = 0;
  let bgGradSum = 0;
  let bgGradCount = 0;

  for (let y = 1; y < bgLimitY; y += 1) {
    const row = y * gridW;
    for (let x = 1; x < gridW - 1; x += 1) {
      const idx = row + x;
      if (gridAlpha[idx]! >= 40) continue;
      // Skip the 2-cell transition edge right next to the subject so hair edges do not inflate background variance.
      if (
        gridAlpha[idx - 1]! >= 40 || gridAlpha[idx + 1]! >= 40
        || gridAlpha[idx - gridW]! >= 40 || gridAlpha[idx + gridW]! >= 40
      ) {
        continue;
      }
      const l = gridL[idx]!;
      bgCount += 1;
      bgSumL += l;
      bgSumL2 += l * l;
      bgSumChroma += gridChroma[idx]!;
      if (x + 1 < gridW && gridAlpha[idx + 1]! < 40 && y + 1 < bgLimitY && gridAlpha[idx + gridW]! < 40) {
        bgGradSum += Math.abs(gridL[idx + 1]! - l) + Math.abs(gridL[idx + gridW]! - l);
        bgGradCount += 1;
      }
    }
  }

  if (bgCount >= 30) {
    const bgMeanL = bgSumL / bgCount;
    const bgStdL = Math.sqrt(Math.max(0, bgSumL2 / bgCount - bgMeanL * bgMeanL));
    const bgMeanChroma = bgSumChroma / bgCount;
    const bgMeanGrad = bgGradCount > 0 ? bgGradSum / bgGradCount : 0;
    const unevenBackground = bgStdL > 16 || bgMeanGrad > 7.5;
    // The wrong color comes first: evening out a wall of the wrong color would not help.
    const fault = backgroundColorFault(rule.backgroundRule, bgMeanL, bgMeanChroma)
      ?? (unevenBackground ? 'The background is not even' : null);
    checks.push({
      id: 'background',
      status: fault === null ? 'pass' : 'warn',
      text: fault ?? 'Plain, even background',
    });

    // Biometric shadow-behind-head and face-lighting rules do not apply to job-application photos.
    if (rule.id === 'application') {
      return checks;
    }

    // 4. Shadow behind head check: compare each side's halo directly outside the head against the open wall
    // further out on that same side, and skip when the outer background itself is patterned/uneven (e.g. foliage or scenery)
    // so neither smooth wall falloff nor busy backgrounds trigger a false head-shadow warning.
    const haloDistMax = Math.max(4, Math.round(gridW * 0.11));
    const headStartY = Math.max(1, Math.floor(framing.topLineFrac * gridH));
    const headEndY = Math.min(bgLimitY - 1, Math.ceil(framing.chinLineFrac * gridH));
    let haloLeftSum = 0;
    let haloLeftCount = 0;
    let haloRightSum = 0;
    let haloRightCount = 0;
    let outerLeftSum = 0;
    let outerLeftCount = 0;
    let outerRightSum = 0;
    let outerRightCount = 0;
    let topLeftSum = 0;
    let topLeftCount = 0;
    let topRightSum = 0;
    let topRightCount = 0;

    for (let y = headStartY; y <= headEndY; y += 1) {
      const row = y * gridW;
      let subjLeft = gridW;
      let subjRight = -1;
      for (let x = 0; x < gridW; x += 1) {
        if (gridAlpha[row + x]! >= 128) {
          if (x < subjLeft) subjLeft = x;
          if (x > subjRight) subjRight = x;
        }
      }
      if (subjRight <= subjLeft) continue;

      for (let x = 1; x < gridW - 1; x += 1) {
        const idx = row + x;
        if (gridAlpha[idx]! >= 32) continue;
        const l = gridL[idx]!;
        const distLeft = subjLeft - x;
        const distRight = x - subjRight;
        if (distLeft >= 2 && distLeft <= haloDistMax) {
          haloLeftSum += l;
          haloLeftCount += 1;
        } else if (distRight >= 2 && distRight <= haloDistMax) {
          haloRightSum += l;
          haloRightCount += 1;
        } else if (distLeft > haloDistMax + 2) {
          outerLeftSum += l;
          outerLeftCount += 1;
        } else if (distRight > haloDistMax + 2) {
          outerRightSum += l;
          outerRightCount += 1;
        }
      }
    }

    const headMidGridX = Math.round(framing.headCenterFrac * gridW);
    const topCornerEnd = Math.max(2, Math.floor(framing.topLineFrac * gridH) - 1);
    for (let y = 1; y < topCornerEnd; y += 1) {
      const row = y * gridW;
      for (let x = 1; x < gridW - 1; x += 1) {
        if (gridAlpha[row + x]! < 32) {
          const l = gridL[row + x]!;
          if (x < headMidGridX) {
            topLeftSum += l;
            topLeftCount += 1;
          } else {
            topRightSum += l;
            topRightCount += 1;
          }
        }
      }
    }

    // Skip the shadow-behind-head check when the background is already strongly patterned or multi-toned
    // (foliage, window frames, outdoor scenery) so only cast shadows on plain walls are flagged.
    const busyBackground = bgMeanGrad > 7.5 || bgStdL > 22;

    if (!busyBackground) {
      const haloLeft = haloLeftCount >= 12 ? haloLeftSum / haloLeftCount : null;
      const haloRight = haloRightCount >= 12 ? haloRightSum / haloRightCount : null;
      const topLeft = topLeftCount >= 8 ? topLeftSum / topLeftCount : bgMeanL;
      const topRight = topRightCount >= 8 ? topRightSum / topRightCount : bgMeanL;
      const refLeft = outerLeftCount >= 12 ? Math.max(outerLeftSum / outerLeftCount, topLeft) : topLeft;
      const refRight = outerRightCount >= 12 ? Math.max(outerRightSum / outerRightCount, topRight) : topRight;
      const darkDropLeft = haloLeft !== null ? refLeft - haloLeft : 0;
      const darkDropRight = haloRight !== null ? refRight - haloRight : 0;

      if (Math.max(darkDropLeft, darkDropRight) > 22) {
        checks.push({
          id: 'shadow',
          status: 'warn',
          text: 'A shadow falls behind the head',
        });
      } else {
        checks.push({
          id: 'shadow',
          status: 'pass',
          text: 'No strong shadow behind the head',
        });
      }
    }
  }

  // 5. Face lighting & side-to-side balance check (relative ratio so dark and fair skin tones are judged equally).
  if (rule.id === 'application') {
    return checks;
  }
  const faceTopY = Math.max(0, Math.floor((framing.topLineFrac + (framing.chinLineFrac - framing.topLineFrac) * 0.22) * gridH));
  const faceBotY = Math.min(gridH - 1, Math.ceil((framing.chinLineFrac - (framing.chinLineFrac - framing.topLineFrac) * 0.08) * gridH));
  const headHalfW = Math.max(4, Math.round((framing.chinLineFrac - framing.topLineFrac) * gridH * 0.34));
  const midX = Math.round(framing.headCenterFrac * gridW);

  const leftLums: number[] = [];
  const rightLums: number[] = [];
  const faceLums: number[] = [];
  let blownCount = 0;

  for (let y = faceTopY; y <= faceBotY; y += 1) {
    const row = y * gridW;
    for (let x = Math.max(0, midX - headHalfW); x <= Math.min(gridW - 1, midX + headHalfW); x += 1) {
      const idx = row + x;
      if (gridAlpha[idx]! < 128) continue;
      const l = gridL[idx]!;
      faceLums.push(l);
      if (l >= 248) blownCount += 1;
      if (x < midX) leftLums.push(l);
      else if (x > midX) rightLums.push(l);
    }
  }

  if (faceLums.length >= 24 && leftLums.length >= 8 && rightLums.length >= 8) {
    faceLums.sort((a, b) => a - b);
    const p90 = faceLums[Math.min(faceLums.length - 1, Math.floor(faceLums.length * 0.9))]!;
    const leftSkin = skinLight(leftLums);
    const rightSkin = skinLight(rightLums);
    const relDiff = (rightSkin - leftSkin) / Math.max(32, (leftSkin + rightSkin) / 2);

    if (p90 < 52) {
      checks.push({
        id: 'lighting',
        status: 'warn',
        text: 'The face is too dark',
      });
    } else if (blownCount / faceLums.length > 0.28) {
      checks.push({
        id: 'lighting',
        status: 'warn',
        text: 'The face is too bright',
      });
    } else if (relDiff > 0.22 && rightSkin - leftSkin > 14) {
      checks.push({
        id: 'lighting',
        status: 'warn',
        text: 'The left side of the face is darker',
      });
    } else if (relDiff < -0.22 && leftSkin - rightSkin > 14) {
      checks.push({
        id: 'lighting',
        status: 'warn',
        text: 'The right side of the face is darker',
      });
    } else {
      checks.push({
        id: 'lighting',
        status: 'pass',
        text: 'Even light across the face',
      });
    }
  }

  return checks;
}
