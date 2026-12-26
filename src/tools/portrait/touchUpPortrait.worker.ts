/// <reference lib="webworker" />
/**
 * Dedicated Web Worker for Filter ▸ Touch Up Portrait.
 * Runs skin analysis, isolated spot detection, Healing Brush spot repair, Smooth Skin
 * preview & 1:1 tiles, under-eye lightening, teeth cleaning, and eye iris/sclera clarity
 * off the main thread.
 */
import { clamp01, compositePatchLinear, linearToSrgb8, SRGB8_TO_LINEAR } from './portraitColor';
import {
  renderEyesPatch,
  renderTeethPatch,
  renderUnderEyesPatch,
  type MeasuredEye,
} from './portraitRegions';
import {
  analyzePortraitSkin,
  applyPortraitSmoothSkinPreview,
  computePortraitSkinToneField,
  downscalePortraitImage,
  sampleSkinCoverageTile,
  type PortraitImage,
  type PortraitSkinAnalysis,
  type PortraitSkinToneField,
} from './portraitSkin';
import {
  detectPortraitSpots,
  mergePortraitPatches,
  renderPortraitSpotsPatch,
} from './portraitSpots';
import {
  defaultManualSpotRadius,
  defaultUnderEyeBrushRadius,
  type BuiltPortraitRasterLayer,
  type BuiltPortraitSkinLayer,
  type PortraitFullResRegionsInput,
  type PortraitPatch,
  type PortraitSourceRegion,
  type PortraitTouchUpStateInput,
  type TouchUpPortraitWorkerRequest,
  type TouchUpPortraitWorkerResponse,
} from './touchUpPortraitProtocol';

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

interface PreviewSession {
  readonly image: PortraitImage;
  readonly skin: PortraitSkinAnalysis;
  readonly toneField: PortraitSkinToneField;
  /** Full-strength (opacity = 1) Smooth Skin frame computed on `base + Spots + Under Eyes`. */
  skinInputKey: string;
  skinFullRgba: Uint8Array | null;
  spotsKey: string;
  spotsPatch: PortraitPatch | null;
  underEyesKey: string;
  underEyesPatch: PortraitPatch | null;
  eyesKey: string;
  eyesPatch: PortraitPatch | null;
  measuredEyes: readonly MeasuredEye[];
  scleraCeilingL: number | null;
  teethKey: string;
  teethPatch: PortraitPatch | null;
  teethFoundPixels: number;
  teethRejectedClicks: number;
}

let session: PreviewSession | null = null;

function post(reply: TouchUpPortraitWorkerResponse, transfer: Transferable[] = []): void {
  workerScope.postMessage(reply, transfer);
}

function progress(requestId: number, fraction: number, step: string): void {
  post({ kind: 'progress', requestId, fraction, step });
}

/** Linear-light blend of `over` onto `base` in place at `opacity`. */
function blendFullLinear(base: Uint8Array, over: Uint8Array, opacity: number): void {
  const op = clamp01(opacity);
  if (op <= 0) return;
  const inv = 1 - op;
  for (let i = 0; i < base.length; i += 4) {
    const r0 = base[i]!;
    const g0 = base[i + 1]!;
    const b0 = base[i + 2]!;
    const r1 = over[i]!;
    const g1 = over[i + 1]!;
    const b1 = over[i + 2]!;
    if (r0 === r1 && g0 === g1 && b0 === b1) continue;
    base[i] = linearToSrgb8(SRGB8_TO_LINEAR[r0]! * inv + SRGB8_TO_LINEAR[r1]! * op);
    base[i + 1] = linearToSrgb8(SRGB8_TO_LINEAR[g0]! * inv + SRGB8_TO_LINEAR[g1]! * op);
    base[i + 2] = linearToSrgb8(SRGB8_TO_LINEAR[b0]! * inv + SRGB8_TO_LINEAR[b1]! * op);
  }
}

function handleInit(requestId: number, width: number, height: number, rgba: ArrayBuffer): void {
  const data = new Uint8Array(rgba);
  const image: PortraitImage = { width, height, data };
  progress(requestId, 0.25, 'Reading skin tone…');
  const skin = analyzePortraitSkin(image);
  progress(requestId, 0.55, 'Checking for small spots…');
  const autoSpots = detectPortraitSpots(image, skin);
  progress(requestId, 0.85, 'Preparing preview…');
  const toneField = computePortraitSkinToneField(image, skin.coverage, skin.spotSize);

  session = {
    image,
    skin,
    toneField,
    skinInputKey: '',
    skinFullRgba: null,
    spotsKey: '',
    spotsPatch: null,
    underEyesKey: '',
    underEyesPatch: null,
    eyesKey: '',
    eyesPatch: null,
    measuredEyes: [],
    scleraCeilingL: null,
    teethKey: '',
    teethPatch: null,
    teethFoundPixels: 0,
    teethRejectedClicks: 0,
  };

  post({
    kind: 'initialized',
    requestId,
    autoSpots,
    skinFraction: skin.skinFraction,
    spotSize: skin.spotSize,
    defaultUnderEyeRadius: defaultUnderEyeBrushRadius(skin.skinFraction, width, height),
    defaultSpotRadius: defaultManualSpotRadius(skin.skinFraction, width, height),
  });
}

/**
 * Composites preview in the exact bottom-to-top committed layer order:
 * 1. Spots -> 2. Under Eyes -> 3. Skin (live smooth-skin over Spots & Under Eyes) -> 4. Teeth -> 5. Eyes.
 */
function handleRenderPreview(requestId: number, state: PortraitTouchUpStateInput): void {
  if (!session) throw new Error('Portrait session is not ready.');
  const { image } = session;
  const { width, height } = image;

  const spotsKey = JSON.stringify(state.spots);
  if (spotsKey !== session.spotsKey) {
    session.spotsKey = spotsKey;
    session.spotsPatch = renderPortraitSpotsPatch(image, state.spots);
  }

  const underEyesKey = JSON.stringify(state.underEyeStrokes);
  if (underEyesKey !== session.underEyesKey) {
    session.underEyesKey = underEyesKey;
    session.underEyesPatch = renderUnderEyesPatch(image, state.underEyeStrokes);
  }

  const eyesKey = JSON.stringify(state.eyeClicks);
  if (eyesKey !== session.eyesKey) {
    session.eyesKey = eyesKey;
    const eyesResult = renderEyesPatch(image, state.eyeClicks);
    session.eyesPatch = eyesResult.patch;
    session.measuredEyes = eyesResult.eyes;
    session.scleraCeilingL = eyesResult.scleraCeilingL;
  }

  const teethKey = `${JSON.stringify(state.teethClicks)}:${session.scleraCeilingL ?? 'none'}`;
  if (teethKey !== session.teethKey) {
    session.teethKey = teethKey;
    const teethResult = renderTeethPatch(image, state.teethClicks, session.scleraCeilingL);
    session.teethPatch = teethResult.patch;
    session.teethFoundPixels = teethResult.foundPixels;
    session.teethRejectedClicks = teethResult.rejectedClicks;
  }

  const out = new Uint8Array(image.data);
  const { strengths } = state;

  // 1. Spots (bottom-most)
  if (session.spotsPatch && strengths.spots > 0) {
    compositePatchLinear(out, width, height, session.spotsPatch, strengths.spots / 100);
  }
  // 2. Under Eyes (below Skin so Skin smooths seamlessly over lightened under-eyes)
  if (session.underEyesPatch && strengths.underEyes > 0) {
    compositePatchLinear(out, width, height, session.underEyesPatch, strengths.underEyes / 100);
  }
  // 3. Skin (recomputed on `Spots + Under Eyes` only when those inputs change; Skin/Teeth/Eyes drags hit cache!)
  if (strengths.skin > 0 && session.skin.skinFraction > 0.005) {
    const skinInputKey = `${spotsKey}:${strengths.spots}:${underEyesKey}:${strengths.underEyes}`;
    if (skinInputKey !== session.skinInputKey || !session.skinFullRgba) {
      session.skinInputKey = skinInputKey;
      session.skinFullRgba = applyPortraitSmoothSkinPreview(
        { width, height, data: out },
        session.skin.coverage,
        session.skin.spotSize,
        1,
        { field: session.toneField, tileX: 0, tileY: 0, fullWidth: width, fullHeight: height },
      );
    }
    blendFullLinear(out, session.skinFullRgba, strengths.skin / 100);
  }
  // 4. Teeth
  if (session.teethPatch && strengths.teeth > 0) {
    compositePatchLinear(out, width, height, session.teethPatch, strengths.teeth / 100);
  }
  // 5. Eyes
  if (session.eyesPatch && strengths.eyes > 0) {
    compositePatchLinear(out, width, height, session.eyesPatch, strengths.eyes / 100);
  }

  post(
    {
      kind: 'preview-rendered',
      requestId,
      width,
      height,
      rgba: out.buffer,
      measuredEyes: session.measuredEyes,
      teethFoundPixels: session.teethFoundPixels,
      teethRejectedClicks: session.teethRejectedClicks,
      scleraCeilingL: session.scleraCeilingL,
    },
    [out.buffer],
  );
}

/**
 * Renders a native 1:1 full-resolution viewport crop tile for `100%` zoom mode in the
 * exact committed bottom-to-top order (`Spots -> Under Eyes -> Skin -> Teeth -> Eyes`).
 */
function handleRenderTile(
  requestId: number,
  fullWidth: number,
  fullHeight: number,
  tile: PortraitSourceRegion,
  state: PortraitTouchUpStateInput,
): void {
  if (!session) throw new Error('Portrait session is not ready.');
  const tileData = new Uint8Array(tile.rgba);
  const tileImage: PortraitImage = { width: tile.width, height: tile.height, data: tileData };
  const offset = { x: tile.x, y: tile.y, fullWidth, fullHeight };
  const { strengths } = state;

  let out = new Uint8Array(tileData);

  const compositeLocal = (patch: PortraitPatch | null, opacity: number) => {
    if (!patch || opacity <= 0) return;
    compositePatchLinear(
      out,
      tile.width,
      tile.height,
      { ...patch, x: patch.x - tile.x, y: patch.y - tile.y },
      opacity,
    );
  };

  // 1. Spots at 1:1 native pixels
  if (state.spots.length > 0 && strengths.spots > 0) {
    compositeLocal(renderPortraitSpotsPatch(tileImage, state.spots, offset), strengths.spots / 100);
  }

  // 2. Under Eyes at 1:1 native pixels
  if (state.underEyeStrokes.length > 0 && strengths.underEyes > 0) {
    compositeLocal(renderUnderEyesPatch(tileImage, state.underEyeStrokes, offset), strengths.underEyes / 100);
  }

  // 3. Skin at 1:1 native pixels (reuses global tone field so tile edges match the whole frame seamlessly)
  if (strengths.skin > 0 && session.skin.skinFraction > 0.005) {
    const tileCoverage = sampleSkinCoverageTile(
      session.skin.coverage,
      session.image.width,
      session.image.height,
      tile.x,
      tile.y,
      tile.width,
      tile.height,
      fullWidth,
      fullHeight,
    );
    const scale = fullWidth / Math.max(1, session.image.width);
    const fullSpotSize = Math.min(200, Math.max(4, Math.round(session.skin.spotSize * scale)));
    out = applyPortraitSmoothSkinPreview(
      { width: tile.width, height: tile.height, data: out },
      tileCoverage,
      fullSpotSize,
      strengths.skin / 100,
      { field: session.toneField, tileX: tile.x, tileY: tile.y, fullWidth, fullHeight },
    );
  }

  // 4. Teeth at 1:1 native pixels
  if (state.teethClicks.length > 0 && strengths.teeth > 0) {
    const teethRes = renderTeethPatch(tileImage, state.teethClicks, session.scleraCeilingL, offset);
    compositeLocal(teethRes.patch, strengths.teeth / 100);
  }

  // 5. Eyes at 1:1 native pixels
  if (state.eyeClicks.length > 0 && strengths.eyes > 0) {
    const eyesRes = renderEyesPatch(tileImage, state.eyeClicks, offset);
    compositeLocal(eyesRes.patch, strengths.eyes / 100);
  }

  post(
    {
      kind: 'tile-rendered',
      requestId,
      x: tile.x,
      y: tile.y,
      width: tile.width,
      height: tile.height,
      rgba: out.buffer,
    },
    [out.buffer],
  );
}

function handleBuildFullRes(
  requestId: number,
  fullWidth: number,
  fullHeight: number,
  state: PortraitTouchUpStateInput,
  fullImageBuf?: ArrayBuffer,
  regions?: PortraitFullResRegionsInput,
): void {
  const fullImage: PortraitImage | null = fullImageBuf
    ? { width: fullWidth, height: fullHeight, data: new Uint8Array(fullImageBuf) }
    : null;
  const layers: BuiltPortraitRasterLayer[] = [];
  const transfer: Transferable[] = [];
  const { strengths } = state;

  const pushPatch = (kind: BuiltPortraitRasterLayer['kind'], patch: PortraitPatch | null, strength: number) => {
    if (!patch || strength <= 0) return;
    const buf = patch.rgba.buffer as ArrayBuffer;
    layers.push({
      kind,
      x: patch.x,
      y: patch.y,
      width: patch.width,
      height: patch.height,
      rgba: buf,
      opacity: clamp01(strength / 100),
    });
    transfer.push(buf);
  };

  // 1. Spots (bottom-most; runs on compact spot clusters when regions are supplied)
  if (state.spots.length > 0 && strengths.spots > 0) {
    progress(requestId, 0.15, 'Healing spots…');
    if (regions?.spots && regions.spots.length > 0) {
      const patches: PortraitPatch[] = [];
      for (const reg of regions.spots) {
        const regImg: PortraitImage = { width: reg.width, height: reg.height, data: new Uint8Array(reg.rgba) };
        const patch = renderPortraitSpotsPatch(regImg, state.spots, {
          x: reg.x,
          y: reg.y,
          fullWidth,
          fullHeight,
        });
        if (patch) patches.push(patch);
      }
      pushPatch('spots', mergePortraitPatches(patches), strengths.spots);
    } else if (fullImage) {
      pushPatch('spots', renderPortraitSpotsPatch(fullImage, state.spots), strengths.spots);
    }
  }

  // 2. Under Eyes (below Skin so live Smooth Skin smooths over lightened under-eyes)
  if (state.underEyeStrokes.length > 0 && strengths.underEyes > 0) {
    progress(requestId, 0.35, 'Softening under-eye shade…');
    if (regions?.underEyes) {
      const reg = regions.underEyes;
      const regImg: PortraitImage = { width: reg.width, height: reg.height, data: new Uint8Array(reg.rgba) };
      pushPatch(
        'under-eyes',
        renderUnderEyesPatch(regImg, state.underEyeStrokes, { x: reg.x, y: reg.y, fullWidth, fullHeight }),
        strengths.underEyes,
      );
    } else if (fullImage) {
      pushPatch('under-eyes', renderUnderEyesPatch(fullImage, state.underEyeStrokes), strengths.underEyes);
    }
  }

  // 3. Skin (reuses cached preview-res skin mask; if worker restarted, downscales before analyzing!)
  let skinLayer: BuiltPortraitSkinLayer | null = null;
  if (strengths.skin > 0) {
    progress(requestId, 0.55, 'Preparing skin layer…');
    let skinSource = session?.skin ?? null;
    let maskW = session?.image.width ?? fullWidth;
    let maskH = session?.image.height ?? fullHeight;
    if (!skinSource && fullImage) {
      const small = downscalePortraitImage(fullImage, 1280);
      skinSource = analyzePortraitSkin(small);
      maskW = small.width;
      maskH = small.height;
    }
    if (skinSource && skinSource.skinFraction > 0.005) {
      const alpha8 = new Uint8Array(maskW * maskH);
      for (let i = 0; i < alpha8.length; i += 1) {
        alpha8[i] = Math.round(clamp01(skinSource.coverage[i]!) * 255);
      }
      const scale = fullWidth / Math.max(1, maskW);
      const spotSize = Math.min(200, Math.max(4, Math.round(skinSource.spotSize * scale)));
      skinLayer = {
        width: maskW,
        height: maskH,
        alpha8: alpha8.buffer,
        spotSize,
        opacity: clamp01(strengths.skin / 100),
      };
      transfer.push(alpha8.buffer);
    }
  }

  // 4. Eyes (measures exact full-res sclera lightness for Teeth too)
  let fullScleraL: number | null = session?.scleraCeilingL ?? null;
  let eyesPatch: PortraitPatch | null = null;
  if (state.eyeClicks.length > 0 && (strengths.eyes > 0 || (state.teethClicks.length > 0 && strengths.teeth > 0))) {
    progress(requestId, 0.72, 'Clarifying eyes…');
    if (regions?.eyes && regions.eyes.length > 0) {
      const patches: PortraitPatch[] = [];
      const scleraVals: number[] = [];
      for (const reg of regions.eyes) {
        const regImg: PortraitImage = { width: reg.width, height: reg.height, data: new Uint8Array(reg.rgba) };
        const res = renderEyesPatch(regImg, state.eyeClicks, { x: reg.x, y: reg.y, fullWidth, fullHeight });
        for (const e of res.eyes) if (e.scleraL !== null) scleraVals.push(e.scleraL);
        if (strengths.eyes > 0 && res.patch) patches.push(res.patch);
      }
      if (scleraVals.length > 0) {
        fullScleraL = scleraVals.reduce((sum, v) => sum + v, 0) / scleraVals.length;
      }
      eyesPatch = mergePortraitPatches(patches);
    } else if (fullImage) {
      const eyesRes = renderEyesPatch(fullImage, state.eyeClicks);
      fullScleraL = eyesRes.scleraCeilingL;
      if (strengths.eyes > 0) eyesPatch = eyesRes.patch;
    }
  }

  // 5. Teeth (capped against full-res sclera lightness)
  if (state.teethClicks.length > 0 && strengths.teeth > 0) {
    progress(requestId, 0.86, 'Cleaning teeth…');
    if (regions?.teeth) {
      const reg = regions.teeth;
      const regImg: PortraitImage = { width: reg.width, height: reg.height, data: new Uint8Array(reg.rgba) };
      const teethRes = renderTeethPatch(regImg, state.teethClicks, fullScleraL, {
        x: reg.x,
        y: reg.y,
        fullWidth,
        fullHeight,
      });
      pushPatch('teeth', teethRes.patch, strengths.teeth);
    } else if (fullImage) {
      const teethRes = renderTeethPatch(fullImage, state.teethClicks, fullScleraL);
      pushPatch('teeth', teethRes.patch, strengths.teeth);
    }
  }

  pushPatch('eyes', eyesPatch, strengths.eyes);

  progress(requestId, 1, 'Finishing layers…');
  post({ kind: 'full-res-built', requestId, skin: skinLayer, layers }, transfer);
}

workerScope.onmessage = (event: MessageEvent<TouchUpPortraitWorkerRequest>) => {
  const req = event.data;
  try {
    if (req.kind === 'init') {
      handleInit(req.requestId, req.width, req.height, req.rgba);
    } else if (req.kind === 'render-preview') {
      handleRenderPreview(req.requestId, req.state);
    } else if (req.kind === 'render-tile') {
      handleRenderTile(req.requestId, req.fullWidth, req.fullHeight, req.tile, req.state);
    } else if (req.kind === 'build-full-res') {
      handleBuildFullRes(req.requestId, req.fullWidth, req.fullHeight, req.state, req.fullImage, req.regions);
    }
  } catch (error) {
    post({
      kind: 'error',
      requestId: req.requestId,
      message: error instanceof Error ? error.message : 'Touch Up Portrait could not process this photo.',
    });
  }
};
