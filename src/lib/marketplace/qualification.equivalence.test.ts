import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { percentileSorted } from './color';
import { writeBenchReceipt } from '../../../scripts/bench/qualify/measure';
import { percentileFromCounts, qualifyEncodedProductImage, type QualifyEncodedProductInput } from './qualification';

// The speed work on `qualifyEncodedProductImage` (lane w-qualifyfast) must not change any answer. The result objects
// below were captured from main at b5d78ff435 on synthetic canvases built here (no photos) and are compared deep-equal.

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Shape = 'ellipse' | 'ring' | 'strap' | 'fragments' | 'edge';
const BACKGROUND = [245, 245, 245] as const;

function shapeDistance(shape: Shape, width: number, height: number): (x: number, y: number) => number {
  const cx = width / 2, cy = height / 2, s = Math.min(width, height);
  if (shape === 'ellipse') {
    const rx = 0.3 * width, ry = 0.36 * height;
    return (x, y) => (Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry);
  }
  if (shape === 'ring') {
    const outer = 0.36 * s, inner = 0.2 * s;
    return (x, y) => { const r = Math.hypot(x - cx, y - cy); return Math.max(r - outer, inner - r); };
  }
  if (shape === 'strap') {
    const half = 2.5, amp = 0.12 * height, x0 = 0.18 * width, x1 = 0.82 * width;
    return (x, y) => {
      const buckle = Math.max(Math.abs(x - cx) - 0.04 * s, Math.abs(y - (cy - amp - 0.05 * s)) - 0.03 * s);
      const xc = Math.min(x1, Math.max(x0, x));
      const yc = cy + amp * Math.sin(((xc - x0) / (x1 - x0)) * Math.PI * 2);
      return Math.min(buckle, Math.hypot(x - xc, y - yc) - half);
    };
  }
  if (shape === 'edge') {
    // A product cut by the left frame edge: exercises the clipped-border count and frame-touching masks.
    const r = 0.3 * s;
    return (x, y) => Math.hypot(x - 0.1 * width, y - cy) - r;
  }
  const rand = mulberry32(0x5eed);
  const blobs = Array.from({ length: 14 }, () => ({
    x: (0.25 + 0.5 * rand()) * width, y: (0.22 + 0.56 * rand()) * height, r: (0.02 + 0.06 * rand()) * s,
  }));
  return (x, y) => {
    let best = Infinity;
    for (const b of blobs) best = Math.min(best, Math.hypot(x - b.x, y - b.y) - b.r);
    return best;
  };
}

function buildInput(shape: Shape, width: number, height: number, withShadow: boolean, clean = false): QualifyEncodedProductInput {
  const N = width * height, rgba = new Uint8Array(N * 4), canvasAlpha = new Float32Array(N);
  const sd = shapeDistance(shape, width, height), rand = mulberry32(width * 7919 + height * 31 + shape.length);
  const shadowFootprint = withShadow ? new Uint8Array(N) : null;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x, p = i * 4;
      const d = sd(x + 0.5, y + 0.5), a = Math.max(0, Math.min(1, 0.5 - d / 2));
      canvasAlpha[i] = a;
      // Encoder-like speckle (so the border p99 is not 0) and a faint grey halo just outside the edge.
      const noise = clean ? 0 : (rand() < 0.03 ? Math.floor(rand() * 6) : 0) + (d > 1 && d < 7 ? Math.round(3 * rand()) : 0);
      const shadow = shadowFootprint && y > height * 0.86 && y < height * 0.9 && x > width * 0.3 && x < width * 0.7 ? 12 : 0;
      if (shadow && shadowFootprint) shadowFootprint[i] = 1;
      const pr = 60 + ((x * 3 + y) & 31), pg = 90 + ((x + y * 5) & 15), pb = 140 - ((x ^ y) & 7);
      rgba[p] = Math.round(a * pr + (1 - a) * (BACKGROUND[0] - noise - shadow));
      rgba[p + 1] = Math.round(a * pg + (1 - a) * (BACKGROUND[1] - shadow));
      rgba[p + 2] = Math.round(a * pb + (1 - a) * (BACKGROUND[2] - shadow));
      rgba[p + 3] = 255;
    }
  }
  return {
    encodedBytes: encodeRgba8Png({ width, height, data: rgba }),
    expectedFormat: 'png',
    decoded: { width, height, rgba },
    expectedSize: { width, height },
    backgroundRgb: BACKGROUND,
    targetFill: 0.72,
    canvasAlpha,
    shadowFootprint,
    segmentationStatus: 'ok',
    sourceBorderContact: 0,
    sourceSize: { width: Math.round(width * 0.8), height: Math.round(height * 0.8) },
  };
}

/** JSON with -0, NaN and the infinities kept distinct, so a deep-equal over the parsed value sees every number exactly. */
function canonical(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_key, v: unknown) => {
    if (typeof v !== 'number') return v;
    if (Object.is(v, -0)) return '#-0';
    return Number.isFinite(v) ? v : `#${String(v)}`;
  }));
}

const CASES: readonly { name: string; shape: Shape; width: number; height: number; shadow: boolean; clean?: boolean }[] = [
  { name: 'ellipse 457x613 clean', shape: 'ellipse', width: 457, height: 613, shadow: false, clean: true },
  { name: 'ellipse 1000', shape: 'ellipse', width: 1000, height: 1000, shadow: false },
  { name: 'ring 1000', shape: 'ring', width: 1000, height: 1000, shadow: false },
  { name: 'strap 1000', shape: 'strap', width: 1000, height: 1000, shadow: false },
  { name: 'fragments 1000', shape: 'fragments', width: 1000, height: 1000, shadow: false },
  { name: 'ellipse 613x457 shadow', shape: 'ellipse', width: 613, height: 457, shadow: true },
  { name: 'ring 457x613', shape: 'ring', width: 457, height: 613, shadow: false },
  { name: 'strap 389x517 shadow', shape: 'strap', width: 389, height: 517, shadow: true },
  { name: 'fragments 517x389', shape: 'fragments', width: 517, height: 389, shadow: false },
  { name: 'edge 600x400', shape: 'edge', width: 600, height: 400, shadow: false },
];

const PINNED: Record<string, unknown> = {
  'ellipse 457x613 clean': {'verdict':'pass','tierVerdicts':{'marketplaceCard':'pass','strictNative':'held'},'feasibilityStatus':'auto-ready','strictNativeReasons':['enlargement(ratio=1.25x>1.25x)'],'checks':[{'check':'srgb','passed':true,'value':4,'limit':'8-bit sRGB container','detail':'srgb-8bit'},{'check':'size','passed':true,'value':613,'limit':'457 × 613 px','detail':'457 × 613 px'},{'check':'background','passed':true,'value':1,'limit':'within-1 >= 0.995, p99 err <= 2, mean dE <= 0.5','detail':'within1=1.0000,p99Err=0,meanDE=0.000'},{'check':'coverage','passed':true,'value':1.0033,'limit':'encoded/cutout >= 0.90, cutout/source >= 0.88, span >= 0.86','detail':'encodedRatio=1.003'},{'check':'halo','passed':true,'value':6.172,'limit':'outerLumaP95 <= 3.5, outerChromaP95 <= 3.5, edgeResidualP95 <= 14','detail':'outerLumaP95=0.00,outerChromaP95=0.00,residualP95=6.17'},{'check':'framing','passed':true,'value':0.7227,'limit':'segmentation=ok, fill=0.720+-0.035, centre<=0.025, sourceBorder<=0.025, outputClipped=0','detail':'fill=0.723,centreOffset=0.000,sourceBorder=0.000,outputClipped=0'},{'check':'enlargement','passed':true,'value':1.251,'limit':'<= 2.00x (strictNative <= 1.25x)','detail':'ratio=1.25x,sourceLongest=490px,outputLongest=613px'}],'reasons':[],'metrics':{'borderWithin1Fraction':1,'borderExactFraction':1,'borderP99ChannelError':0,'encodedToCutoutRatio':1.0033403748295993,'cutoutToSourceRatio':null,'cutoutSpanRatio':null,'outerHaloP95Luma':0,'outerHaloP95Chroma':0,'edgeResidualP95':6.171877494555531,'fillLongest':0.7226753670473083,'centreOffsetMax':0,'sourceBorderContact':0,'outputBorderClippedPixels':0,'enlargementRatio':1.2510204081632652}},
  'ellipse 1000': {'verdict':'held','tierVerdicts':{'marketplaceCard':'held','strictNative':'held'},'feasibilityStatus':'review-touchup','strictNativeReasons':['background(within1=0.9801,p99Err=3,meanDE=0.037)','background(p99Err=3>1)'],'checks':[{'check':'srgb','passed':true,'value':4,'limit':'8-bit sRGB container','detail':'srgb-8bit'},{'check':'size','passed':true,'value':1000,'limit':'1000 × 1000 px','detail':'1000 × 1000 px'},{'check':'background','passed':false,'value':0.9801,'limit':'within-1 >= 0.995, p99 err <= 2, mean dE <= 0.5','detail':'within1=0.9801,p99Err=3,meanDE=0.037'},{'check':'coverage','passed':true,'value':1.3896,'limit':'encoded/cutout >= 0.90, cutout/source >= 0.88, span >= 0.86','detail':'encodedRatio=1.390'},{'check':'halo','passed':true,'value':5.859,'limit':'outerLumaP95 <= 3.5, outerChromaP95 <= 3.5, edgeResidualP95 <= 14','detail':'outerLumaP95=0.22,outerChromaP95=1.05,residualP95=5.86'},{'check':'framing','passed':true,'value':0.722,'limit':'segmentation=ok, fill=0.720+-0.035, centre<=0.025, sourceBorder<=0.025, outputClipped=0','detail':'fill=0.722,centreOffset=0.000,sourceBorder=0.000,outputClipped=0'},{'check':'enlargement','passed':true,'value':1.25,'limit':'<= 2.00x (strictNative <= 1.25x)','detail':'ratio=1.25x,sourceLongest=800px,outputLongest=1000px'}],'reasons':['background(within1=0.9801,p99Err=3,meanDE=0.037)'],'metrics':{'borderWithin1Fraction':0.9801374570446736,'borderExactFraction':0.9750429553264605,'borderP99ChannelError':3,'encodedToCutoutRatio':1.3895790078708754,'cutoutToSourceRatio':null,'cutoutSpanRatio':null,'outerHaloP95Luma':0.22039405881051266,'outerHaloP95Chroma':1.0517356716618784,'edgeResidualP95':5.859000316719755,'fillLongest':0.722,'centreOffsetMax':0,'sourceBorderContact':0,'outputBorderClippedPixels':0,'enlargementRatio':1.25}},
  'ring 1000': {'verdict':'held','tierVerdicts':{'marketplaceCard':'held','strictNative':'held'},'feasibilityStatus':'review-touchup','strictNativeReasons':['background(within1=0.9800,p99Err=4,meanDE=0.037)','background(p99Err=4>1)'],'checks':[{'check':'srgb','passed':true,'value':4,'limit':'8-bit sRGB container','detail':'srgb-8bit'},{'check':'size','passed':true,'value':1000,'limit':'1000 × 1000 px','detail':'1000 × 1000 px'},{'check':'background','passed':false,'value':0.98,'limit':'within-1 >= 0.995, p99 err <= 2, mean dE <= 0.5','detail':'within1=0.9800,p99Err=4,meanDE=0.037'},{'check':'coverage','passed':true,'value':1.3098,'limit':'encoded/cutout >= 0.90, cutout/source >= 0.88, span >= 0.86','detail':'encodedRatio=1.310'},{'check':'halo','passed':true,'value':5.724,'limit':'outerLumaP95 <= 3.5, outerChromaP95 <= 3.5, edgeResidualP95 <= 14','detail':'outerLumaP95=0.22,outerChromaP95=1.05,residualP95=5.72'},{'check':'framing','passed':true,'value':0.722,'limit':'segmentation=ok, fill=0.720+-0.035, centre<=0.025, sourceBorder<=0.025, outputClipped=0','detail':'fill=0.722,centreOffset=0.000,sourceBorder=0.000,outputClipped=0'},{'check':'enlargement','passed':true,'value':1.25,'limit':'<= 2.00x (strictNative <= 1.25x)','detail':'ratio=1.25x,sourceLongest=800px,outputLongest=1000px'}],'reasons':['background(within1=0.9800,p99Err=4,meanDE=0.037)'],'metrics':{'borderWithin1Fraction':0.98,'borderExactFraction':0.9748883161512027,'borderP99ChannelError':4,'encodedToCutoutRatio':1.3098227474150665,'cutoutToSourceRatio':null,'cutoutSpanRatio':null,'outerHaloP95Luma':0.22039405881051266,'outerHaloP95Chroma':1.0517356716618784,'edgeResidualP95':5.724068744244096,'fillLongest':0.722,'centreOffsetMax':0,'sourceBorderContact':0,'outputBorderClippedPixels':0,'enlargementRatio':1.25}},
  'strap 1000': {'verdict':'held','tierVerdicts':{'marketplaceCard':'held','strictNative':'held'},'feasibilityStatus':'review-touchup','strictNativeReasons':['background(within1=0.9798,p99Err=4,meanDE=0.037)','framing(fill=0.646,centreOffset=0.039,sourceBorder=0.000,outputClipped=0)','background(p99Err=4>1)'],'checks':[{'check':'srgb','passed':true,'value':4,'limit':'8-bit sRGB container','detail':'srgb-8bit'},{'check':'size','passed':true,'value':1000,'limit':'1000 × 1000 px','detail':'1000 × 1000 px'},{'check':'background','passed':false,'value':0.9798,'limit':'within-1 >= 0.995, p99 err <= 2, mean dE <= 0.5','detail':'within1=0.9798,p99Err=4,meanDE=0.037'},{'check':'coverage','passed':true,'value':21.8343,'limit':'encoded/cutout >= 0.90, cutout/source >= 0.88, span >= 0.86','detail':'encodedRatio=21.834'},{'check':'halo','passed':true,'value':5.123,'limit':'outerLumaP95 <= 3.5, outerChromaP95 <= 3.5, edgeResidualP95 <= 14','detail':'outerLumaP95=0.22,outerChromaP95=1.05,residualP95=5.12'},{'check':'framing','passed':false,'value':0.646,'limit':'segmentation=ok, fill=0.720+-0.035, centre<=0.025, sourceBorder<=0.025, outputClipped=0','detail':'fill=0.646,centreOffset=0.039,sourceBorder=0.000,outputClipped=0'},{'check':'enlargement','passed':true,'value':1.25,'limit':'<= 2.00x (strictNative <= 1.25x)','detail':'ratio=1.25x,sourceLongest=800px,outputLongest=1000px'}],'reasons':['background(within1=0.9798,p99Err=4,meanDE=0.037)','framing(fill=0.646,centreOffset=0.039,sourceBorder=0.000,outputClipped=0)'],'metrics':{'borderWithin1Fraction':0.9797938144329897,'borderExactFraction':0.9748711340206185,'borderP99ChannelError':4,'encodedToCutoutRatio':21.834342560553633,'cutoutToSourceRatio':null,'cutoutSpanRatio':null,'outerHaloP95Luma':0.22039405881051266,'outerHaloP95Chroma':1.0517356716618784,'edgeResidualP95':5.122710780941571,'fillLongest':0.646,'centreOffsetMax':0.03899999999999998,'sourceBorderContact':0,'outputBorderClippedPixels':0,'enlargementRatio':1.25}},
  'fragments 1000': {'verdict':'held','tierVerdicts':{'marketplaceCard':'held','strictNative':'held'},'feasibilityStatus':'review-touchup','strictNativeReasons':['background(within1=0.9796,p99Err=4,meanDE=0.038)','framing(fill=0.616,centreOffset=0.017,sourceBorder=0.000,outputClipped=0)','background(p99Err=4>1)'],'checks':[{'check':'srgb','passed':true,'value':4,'limit':'8-bit sRGB container','detail':'srgb-8bit'},{'check':'size','passed':true,'value':1000,'limit':'1000 × 1000 px','detail':'1000 × 1000 px'},{'check':'background','passed':false,'value':0.9796,'limit':'within-1 >= 0.995, p99 err <= 2, mean dE <= 0.5','detail':'within1=0.9796,p99Err=4,meanDE=0.038'},{'check':'coverage','passed':true,'value':2.6473,'limit':'encoded/cutout >= 0.90, cutout/source >= 0.88, span >= 0.86','detail':'encodedRatio=2.647'},{'check':'halo','passed':true,'value':5.877,'limit':'outerLumaP95 <= 3.5, outerChromaP95 <= 3.5, edgeResidualP95 <= 14','detail':'outerLumaP95=0.22,outerChromaP95=1.05,residualP95=5.88'},{'check':'framing','passed':false,'value':0.616,'limit':'segmentation=ok, fill=0.720+-0.035, centre<=0.025, sourceBorder<=0.025, outputClipped=0','detail':'fill=0.616,centreOffset=0.017,sourceBorder=0.000,outputClipped=0'},{'check':'enlargement','passed':true,'value':1.25,'limit':'<= 2.00x (strictNative <= 1.25x)','detail':'ratio=1.25x,sourceLongest=800px,outputLongest=1000px'}],'reasons':['background(within1=0.9796,p99Err=4,meanDE=0.038)','framing(fill=0.616,centreOffset=0.017,sourceBorder=0.000,outputClipped=0)'],'metrics':{'borderWithin1Fraction':0.9795790378006873,'borderExactFraction':0.9748883161512027,'borderP99ChannelError':4,'encodedToCutoutRatio':2.6472730471498944,'cutoutToSourceRatio':null,'cutoutSpanRatio':null,'outerHaloP95Luma':0.22039405881051266,'outerHaloP95Chroma':1.0517356716618784,'edgeResidualP95':5.877320420768013,'fillLongest':0.616,'centreOffsetMax':0.017000000000000015,'sourceBorderContact':0,'outputBorderClippedPixels':0,'enlargementRatio':1.25}},
  'ellipse 613x457 shadow': {'verdict':'held','tierVerdicts':{'marketplaceCard':'held','strictNative':'held'},'feasibilityStatus':'review-touchup','strictNativeReasons':['background(within1=0.9787,p99Err=4,meanDE=0.039)','enlargement(ratio=1.25x>1.25x)','background(p99Err=4>1)'],'checks':[{'check':'srgb','passed':true,'value':4,'limit':'8-bit sRGB container','detail':'srgb-8bit'},{'check':'size','passed':true,'value':613,'limit':'613 × 457 px','detail':'613 × 457 px'},{'check':'background','passed':false,'value':0.9787,'limit':'within-1 >= 0.995, p99 err <= 2, mean dE <= 0.5','detail':'within1=0.9787,p99Err=4,meanDE=0.039'},{'check':'coverage','passed':true,'value':1.1098,'limit':'encoded/cutout >= 0.90, cutout/source >= 0.88, span >= 0.86','detail':'encodedRatio=1.110'},{'check':'halo','passed':true,'value':6.034,'limit':'outerLumaP95 <= 3.5, outerChromaP95 <= 3.5, edgeResidualP95 <= 14','detail':'outerLumaP95=0.22,outerChromaP95=1.05,residualP95=6.03'},{'check':'framing','passed':true,'value':0.7243,'limit':'segmentation=ok, fill=0.720+-0.035, centre<=0.025, sourceBorder<=0.025, outputClipped=0','detail':'fill=0.724,centreOffset=0.000,sourceBorder=0.000,outputClipped=0'},{'check':'enlargement','passed':true,'value':1.251,'limit':'<= 2.00x (strictNative <= 1.25x)','detail':'ratio=1.25x,sourceLongest=490px,outputLongest=613px'}],'reasons':['background(within1=0.9787,p99Err=4,meanDE=0.039)'],'metrics':{'borderWithin1Fraction':0.9787153825061694,'borderExactFraction':0.9735741705511379,'borderP99ChannelError':4,'encodedToCutoutRatio':1.1098114033715947,'cutoutToSourceRatio':null,'cutoutSpanRatio':null,'outerHaloP95Luma':0.22039405881051266,'outerHaloP95Chroma':1.0517356716618784,'edgeResidualP95':6.033764662830788,'fillLongest':0.7242888402625821,'centreOffsetMax':0,'sourceBorderContact':0,'outputBorderClippedPixels':0,'enlargementRatio':1.2510204081632652}},
  'ring 457x613': {'verdict':'held','tierVerdicts':{'marketplaceCard':'held','strictNative':'held'},'feasibilityStatus':'review-touchup','strictNativeReasons':['background(within1=0.9790,p99Err=4,meanDE=0.038)','enlargement(ratio=1.25x>1.25x)','background(p99Err=4>1)'],'checks':[{'check':'srgb','passed':true,'value':4,'limit':'8-bit sRGB container','detail':'srgb-8bit'},{'check':'size','passed':true,'value':613,'limit':'457 × 613 px','detail':'457 × 613 px'},{'check':'background','passed':false,'value':0.979,'limit':'within-1 >= 0.995, p99 err <= 2, mean dE <= 0.5','detail':'within1=0.9790,p99Err=4,meanDE=0.038'},{'check':'coverage','passed':true,'value':1.1207,'limit':'encoded/cutout >= 0.90, cutout/source >= 0.88, span >= 0.86','detail':'encodedRatio=1.121'},{'check':'halo','passed':true,'value':5.819,'limit':'outerLumaP95 <= 3.5, outerChromaP95 <= 3.5, edgeResidualP95 <= 14','detail':'outerLumaP95=0.22,outerChromaP95=1.05,residualP95=5.82'},{'check':'framing','passed':true,'value':0.7243,'limit':'segmentation=ok, fill=0.720+-0.035, centre<=0.025, sourceBorder<=0.025, outputClipped=0','detail':'fill=0.724,centreOffset=0.000,sourceBorder=0.000,outputClipped=0'},{'check':'enlargement','passed':true,'value':1.251,'limit':'<= 2.00x (strictNative <= 1.25x)','detail':'ratio=1.25x,sourceLongest=490px,outputLongest=613px'}],'reasons':['background(within1=0.9790,p99Err=4,meanDE=0.038)'],'metrics':{'borderWithin1Fraction':0.9789895804771045,'borderExactFraction':0.974088291746641,'borderP99ChannelError':4,'encodedToCutoutRatio':1.1206818208297895,'cutoutToSourceRatio':null,'cutoutSpanRatio':null,'outerHaloP95Luma':0.22039405881051266,'outerHaloP95Chroma':1.0517356716618784,'edgeResidualP95':5.819144844015507,'fillLongest':0.7242888402625821,'centreOffsetMax':0,'sourceBorderContact':0,'outputBorderClippedPixels':0,'enlargementRatio':1.2510204081632652}},
  'strap 389x517 shadow': {'verdict':'held','tierVerdicts':{'marketplaceCard':'held','strictNative':'held'},'feasibilityStatus':'review-touchup','strictNativeReasons':['background(within1=0.9816,p99Err=3,meanDE=0.033)','framing(fill=0.656,centreOffset=0.027,sourceBorder=0.000,outputClipped=0)','background(p99Err=3>1)'],'checks':[{'check':'srgb','passed':true,'value':4,'limit':'8-bit sRGB container','detail':'srgb-8bit'},{'check':'size','passed':true,'value':517,'limit':'389 × 517 px','detail':'389 × 517 px'},{'check':'background','passed':false,'value':0.9816,'limit':'within-1 >= 0.995, p99 err <= 2, mean dE <= 0.5','detail':'within1=0.9816,p99Err=3,meanDE=0.033'},{'check':'coverage','passed':true,'value':4.399,'limit':'encoded/cutout >= 0.90, cutout/source >= 0.88, span >= 0.86','detail':'encodedRatio=4.399'},{'check':'halo','passed':true,'value':4.882,'limit':'outerLumaP95 <= 3.5, outerChromaP95 <= 3.5, edgeResidualP95 <= 14','detail':'outerLumaP95=0.22,outerChromaP95=1.05,residualP95=4.88'},{'check':'framing','passed':false,'value':0.6555,'limit':'segmentation=ok, fill=0.720+-0.035, centre<=0.025, sourceBorder<=0.025, outputClipped=0','detail':'fill=0.656,centreOffset=0.027,sourceBorder=0.000,outputClipped=0'},{'check':'enlargement','passed':true,'value':1.249,'limit':'<= 2.00x (strictNative <= 1.25x)','detail':'ratio=1.25x,sourceLongest=414px,outputLongest=517px'}],'reasons':['background(within1=0.9816,p99Err=3,meanDE=0.033)','framing(fill=0.656,centreOffset=0.027,sourceBorder=0.000,outputClipped=0)'],'metrics':{'borderWithin1Fraction':0.9816232048374905,'borderExactFraction':0.9770880574452003,'borderP99ChannelError':3,'encodedToCutoutRatio':4.399020807833537,'cutoutToSourceRatio':null,'cutoutSpanRatio':null,'outerHaloP95Luma':0.22039405881051266,'outerHaloP95Chroma':1.0517356716618784,'edgeResidualP95':4.8820453545236635,'fillLongest':0.6555269922879178,'centreOffsetMax':0.02707930367504835,'sourceBorderContact':0,'outputBorderClippedPixels':0,'enlargementRatio':1.248792270531401}},
  'fragments 517x389': {'verdict':'held','tierVerdicts':{'marketplaceCard':'held','strictNative':'held'},'feasibilityStatus':'review-touchup','strictNativeReasons':['background(within1=0.9795,p99Err=4,meanDE=0.037)','framing(fill=0.620,centreOffset=0.018,sourceBorder=0.000,outputClipped=0)','background(p99Err=4>1)'],'checks':[{'check':'srgb','passed':true,'value':4,'limit':'8-bit sRGB container','detail':'srgb-8bit'},{'check':'size','passed':true,'value':517,'limit':'517 × 389 px','detail':'517 × 389 px'},{'check':'background','passed':false,'value':0.9795,'limit':'within-1 >= 0.995, p99 err <= 2, mean dE <= 0.5','detail':'within1=0.9795,p99Err=4,meanDE=0.037'},{'check':'coverage','passed':true,'value':1.719,'limit':'encoded/cutout >= 0.90, cutout/source >= 0.88, span >= 0.86','detail':'encodedRatio=1.719'},{'check':'halo','passed':true,'value':5.876,'limit':'outerLumaP95 <= 3.5, outerChromaP95 <= 3.5, edgeResidualP95 <= 14','detail':'outerLumaP95=0.22,outerChromaP95=1.05,residualP95=5.88'},{'check':'framing','passed':false,'value':0.6195,'limit':'segmentation=ok, fill=0.720+-0.035, centre<=0.025, sourceBorder<=0.025, outputClipped=0','detail':'fill=0.620,centreOffset=0.018,sourceBorder=0.000,outputClipped=0'},{'check':'enlargement','passed':true,'value':1.249,'limit':'<= 2.00x (strictNative <= 1.25x)','detail':'ratio=1.25x,sourceLongest=414px,outputLongest=517px'}],'reasons':['background(within1=0.9795,p99Err=4,meanDE=0.037)','framing(fill=0.620,centreOffset=0.018,sourceBorder=0.000,outputClipped=0)'],'metrics':{'borderWithin1Fraction':0.9794501133786848,'borderExactFraction':0.9742063492063492,'borderP99ChannelError':4,'encodedToCutoutRatio':1.719026913974352,'cutoutToSourceRatio':null,'cutoutSpanRatio':null,'outerHaloP95Luma':0.22039405881051266,'outerHaloP95Chroma':1.0517356716618784,'edgeResidualP95':5.876151001218181,'fillLongest':0.6195372750642674,'centreOffsetMax':0.01799485861182515,'sourceBorderContact':0,'outputBorderClippedPixels':0,'enlargementRatio':1.248792270531401}},
  'edge 600x400': {'verdict':'held','tierVerdicts':{'marketplaceCard':'held','strictNative':'held'},'feasibilityStatus':'review-touchup','strictNativeReasons':['background(within1=0.9776,p99Err=3,meanDE=0.040)','framing(fill=0.605,centreOffset=0.349,sourceBorder=0.000,outputClipped=210)','background(p99Err=3>1)'],'checks':[{'check':'srgb','passed':true,'value':4,'limit':'8-bit sRGB container','detail':'srgb-8bit'},{'check':'size','passed':true,'value':600,'limit':'600 × 400 px','detail':'600 × 400 px'},{'check':'background','passed':false,'value':0.9776,'limit':'within-1 >= 0.995, p99 err <= 2, mean dE <= 0.5','detail':'within1=0.9776,p99Err=3,meanDE=0.040'},{'check':'coverage','passed':true,'value':1.1921,'limit':'encoded/cutout >= 0.90, cutout/source >= 0.88, span >= 0.86','detail':'encodedRatio=1.192'},{'check':'halo','passed':true,'value':5.6,'limit':'outerLumaP95 <= 3.5, outerChromaP95 <= 3.5, edgeResidualP95 <= 14','detail':'outerLumaP95=0.22,outerChromaP95=1.05,residualP95=5.60'},{'check':'framing','passed':false,'value':0.605,'limit':'segmentation=ok, fill=0.720+-0.035, centre<=0.025, sourceBorder<=0.025, outputClipped=0','detail':'fill=0.605,centreOffset=0.349,sourceBorder=0.000,outputClipped=210'},{'check':'enlargement','passed':true,'value':1.25,'limit':'<= 2.00x (strictNative <= 1.25x)','detail':'ratio=1.25x,sourceLongest=480px,outputLongest=600px'}],'reasons':['background(within1=0.9776,p99Err=3,meanDE=0.040)','framing(fill=0.605,centreOffset=0.349,sourceBorder=0.000,outputClipped=210)'],'metrics':{'borderWithin1Fraction':0.9776270207852193,'borderExactFraction':0.9708429561200924,'borderP99ChannelError':3,'encodedToCutoutRatio':1.1920713470009245,'cutoutToSourceRatio':null,'cutoutSpanRatio':null,'outerHaloP95Luma':0.22039405881051266,'outerHaloP95Chroma':1.0517356716618784,'edgeResidualP95':5.599778168697808,'fillLongest':0.605,'centreOffsetMax':0.3491666666666666,'sourceBorderContact':0,'outputBorderClippedPixels':210,'enlargementRatio':1.25}},
};

describe('qualifyEncodedProductImage equivalence with main', () => {
  it.each(CASES)('$name gives the result main gave', ({ name, shape, width, height, shadow, clean }) => {
    const result = canonical(qualifyEncodedProductImage(buildInput(shape, width, height, shadow, clean)));
    if (process.env.QUALIFY_PIN_OUT) {
      writeFileSync(`${process.env.QUALIFY_PIN_OUT}/${name.replace(/\W+/g, '_')}.json`, JSON.stringify(result));
      return;
    }
    expect(PINNED[name]).toBeDefined();
    expect(result).toEqual(PINNED[name]);
  });
});

describe('percentileFromCounts', () => {
  it('equals percentileSorted on 1,000 seeded integer arrays, including empty, one-element and all-equal', () => {
    const random = mulberry32(0xc0ffee);
    let nonZero = 0;
    for (let index = 0; index < 1000; index += 1) {
      const kind = index % 4;
      const length = kind === 0 ? 0 : kind === 1 ? 1 : Math.floor(random() ** 2 * 5000);
      const constant = Math.floor(random() * 256);
      const values = Array.from({ length }, () => (kind === 2 ? constant : Math.floor(random() ** 6 * 256)));
      const counts = new Float64Array(256);
      for (const value of values) counts[value] += 1;
      const sorted = [...values].sort((a, b) => a - b);
      for (const q of [0, 0.01, 0.5, 0.95, 0.99, 1]) {
        const want = percentileSorted(sorted, q);
        expect(percentileFromCounts(counts, values.length, q), `case ${index} q ${q}`).toBe(want);
        if (want > 0) nonZero += 1;
      }
    }
    expect(nonZero).toBeGreaterThan(1000);
  });
});


describe('qualify bench receipt', () => {
  it('keeps an existing receipt for the same label unless overwrite is asked for', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qualify-bench-'));
    try {
      const path = writeBenchReceipt(dir, 'same', { run: 1 });
      expect(() => writeBenchReceipt(dir, 'same', { run: 2 })).toThrow(/already exists/);
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ run: 1 });
      writeBenchReceipt(dir, 'same', { run: 3 }, true);
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ run: 3 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
