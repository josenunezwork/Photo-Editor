import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

describe('Creative Partner GPU native proof above 3 MP', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => {
    host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  }, 60_000);
  afterAll(async () => {
    await host?.close();
  }, 60_000);

  it('reduces > 3 MP native captures in a single bounded readback, detects 1-pixel edits, and frees all GL objects on dispose', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const proofMod = await (0, eval)('import("/src/ui/canvas/agent/creativePartnerNativeProof.ts")') as typeof import('@/ui/canvas/agent/creativePartnerNativeProof');

        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 240;
        const gl = canvas.getContext('webgl2')!;
        const livePrograms = new Set<WebGLProgram>();
        const liveVaos = new Set<WebGLVertexArrayObject>();
        const liveTextures = new Set<WebGLTexture>();
        const liveFbos = new Set<WebGLFramebuffer>();
        const liveSyncs = new Set<WebGLSync>();

        const origCreateProgram = gl.createProgram.bind(gl);
        const origDeleteProgram = gl.deleteProgram.bind(gl);
        const origCreateVao = gl.createVertexArray.bind(gl);
        const origDeleteVao = gl.deleteVertexArray.bind(gl);
        const origCreateTexture = gl.createTexture.bind(gl);
        const origDeleteTexture = gl.deleteTexture.bind(gl);
        const origCreateFbo = gl.createFramebuffer.bind(gl);
        const origDeleteFbo = gl.deleteFramebuffer.bind(gl);
        const origFenceSync = gl.fenceSync.bind(gl);
        const origDeleteSync = gl.deleteSync.bind(gl);

        gl.createProgram = () => { const p = origCreateProgram(); if (p) livePrograms.add(p); return p; };
        gl.deleteProgram = p => { if (p) livePrograms.delete(p); origDeleteProgram(p); };
        gl.createVertexArray = () => { const v = origCreateVao(); if (v) liveVaos.add(v); return v; };
        gl.deleteVertexArray = v => { if (v) liveVaos.delete(v); origDeleteVao(v); };
        gl.createTexture = () => { const t = origCreateTexture(); if (t) liveTextures.add(t); return t; };
        gl.deleteTexture = t => { if (t) liveTextures.delete(t); origDeleteTexture(t); };
        gl.createFramebuffer = () => { const f = origCreateFbo(); if (f) liveFbos.add(f); return f; };
        gl.deleteFramebuffer = f => { if (f) liveFbos.delete(f); origDeleteFbo(f); };
        gl.fenceSync = (condition, flags) => { const s = origFenceSync(condition, flags); if (s) liveSyncs.add(s); return s; };
        gl.deleteSync = s => { if (s) liveSyncs.delete(s); origDeleteSync(s); };

        const renderer = new engine.Compositor(canvas);
        const width = 2400;
        const height = 1500;
        const pixels = new Uint8Array(width * height * 4);
        for (let i = 0; i < pixels.length; i += 4) {
          pixels[i] = (i * 13) % 251;
          pixels[i + 1] = (i * 29 + 7) % 251;
          pixels[i + 2] = (i * 43 + 19) % 251;
          pixels[i + 3] = 255;
        }
        const layer = layers.createRasterLayer({ id: 'photo', name: 'photo', width, height });
        const installed = renderer.installLayerPixelsChecked(layer, width, height, pixels);
        const doc = docs.createDocument({ id: 'doc', name: 'doc', width, height, layers: [layer] });
        const storage = renderer.deepColorReadbackSupported() ? 'rgba16f-float32' : 'rgba8';

        let readPixelsCalls = 0;
        let readPixelsBytes = 0;
        const origReadPixels = gl.readPixels.bind(gl);
        gl.readPixels = ((...args: Parameters<WebGL2RenderingContext['readPixels']>) => {
          readPixelsCalls += 1;
          const out = args[6];
          if (out && typeof out === 'object' && 'byteLength' in out) {
            readPixelsBytes += (out as ArrayBufferView).byteLength;
          }
          return (origReadPixels as (...a: unknown[]) => void)(...args);
        }) as WebGL2RenderingContext['readPixels'];

        const first = await proofMod.digestCreativePartnerNativeFrameV1({
          renderer,
          document: doc,
          width,
          height,
          storage,
          localPreview: true,
          isCurrent: () => true,
        });
        const firstCalls = readPixelsCalls;
        const firstBytes = readPixelsBytes;

        const second = await proofMod.digestCreativePartnerNativeFrameV1({
          renderer,
          document: doc,
          width,
          height,
          storage,
          localPreview: true,
          isCurrent: () => true,
        });

        // Flip a single pixel's RGB at the far corner and confirm the digest changes.
        const cornerIdx = ((height - 1) * width + (width - 1)) * 4;
        pixels[cornerIdx] = 250;
        pixels[cornerIdx + 1] = 10;
        pixels[cornerIdx + 2] = 10;
        renderer.replaceLayerPixelsChecked(layer, width, height, pixels);
        const afterEdit = await proofMod.digestCreativePartnerNativeFrameV1({
          renderer,
          document: doc,
          width,
          height,
          storage,
          localPreview: true,
          isCurrent: () => true,
        });

        const retainedAfterDigest = renderer.creativeNativeAllocationStats().captures.retainedBytes;
        const glErrorBeforeDispose = gl.getError();
        renderer.dispose();

        return {
          installed,
          firstDigest: first?.nativeDigest ?? null,
          secondDigest: second?.nativeDigest ?? null,
          editedDigest: afterEdit?.nativeDigest ?? null,
          firstCalls,
          firstBytes,
          fullFrameBytes: width * height * (storage === 'rgba16f-float32' ? 16 : 4),
          retainedAfterDigest,
          glErrorBeforeDispose,
          leakedPrograms: livePrograms.size,
          leakedVaos: liveVaos.size,
          leakedTextures: liveTextures.size,
          leakedFbos: liveFbos.size,
          leakedSyncs: liveSyncs.size,
        };
      });

      expect(result.installed).toBe(true);
      expect(result.firstDigest).toMatch(/^[a-f0-9]{64}$/);
      expect(result.secondDigest).toBe(result.firstDigest);
      expect(result.editedDigest).toMatch(/^[a-f0-9]{64}$/);
      expect(result.editedDigest).not.toBe(result.firstDigest);
      expect(result.firstCalls).toBe(1);
      expect(result.firstBytes).toBeLessThanOrEqual(256 * 256 * 16);
      expect(result.firstBytes).toBeLessThan(result.fullFrameBytes * 0.01);
      expect(result.retainedAfterDigest).toBe(0);
      expect(result.glErrorBeforeDispose).toBe(0);
      expect(result.leakedPrograms).toBe(0);
      expect(result.leakedVaos).toBe(0);
      expect(result.leakedTextures).toBe(0);
      expect(result.leakedFbos).toBe(0);
      expect(result.leakedSyncs).toBe(0);
    } finally {
      await page.close();
    }
  }, 120_000);

  it('fails closed on a single translucent or NaN texel anywhere in a > 3 MP frame', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const proofMod = await (0, eval)('import("/src/ui/canvas/agent/creativePartnerNativeProof.ts")') as typeof import('@/ui/canvas/agent/creativePartnerNativeProof');
        const opacityMod = await (0, eval)('import("/src/ui/canvas/agent/creativePartnerSourceOpacity.ts")') as typeof import('@/ui/canvas/agent/creativePartnerSourceOpacity');

        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 240;
        const gl = canvas.getContext('webgl2')!;
        const renderer = new engine.Compositor(canvas);
        const width = 2403;
        const height = 1499;
        try {
          const pixels = new Uint8Array(width * height * 4);
          pixels.fill(200);
          for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;

          const layer = layers.createRasterLayer({ id: 'photo-odd', name: 'photo', width, height });
          renderer.installLayerPixelsChecked(layer, width, height, pixels);
          const doc = docs.createDocument({ id: 'doc-odd', name: 'doc', width, height, layers: [layer] });
          const storage = renderer.deepColorReadbackSupported() ? 'rgba16f-float32' : 'rgba8';

          const witnessValid = renderer.captureLayerResourceWitness(layer.id, width, height)!;
          const opaqueBefore = await opacityMod.creativePartnerRawSourceIsOpaqueV1({
            renderer,
            witness: witnessValid,
            layerId: layer.id,
            width,
            height,
            isCurrent: () => true,
          });

          // Make a single pixel in the trailing partial 3x3 corner block have alpha 254.
          const tex = renderer.resources.getTexture(layer.id)!;
          gl.bindTexture(gl.TEXTURE_2D, tex.handle);
          if (tex.internalFormat === gl.RGBA16F) {
            gl.texSubImage2D(gl.TEXTURE_2D, 0, width - 1, height - 1, 1, 1, gl.RGBA, gl.FLOAT, new Float32Array([0.5, 0.5, 0.5, 254 / 255]));
          } else {
            gl.texSubImage2D(gl.TEXTURE_2D, 0, width - 1, height - 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 254]));
          }
          gl.bindTexture(gl.TEXTURE_2D, null);

          const witnessTranslucent = renderer.captureLayerResourceWitness(layer.id, width, height)!;
          const opaqueTranslucent = await opacityMod.creativePartnerRawSourceIsOpaqueV1({
            renderer,
            witness: witnessTranslucent,
            layerId: layer.id,
            width,
            height,
            isCurrent: () => true,
          });
          const digestTranslucent = await proofMod.digestCreativePartnerNativeFrameV1({
            renderer,
            document: doc,
            width,
            height,
            storage,
            localPreview: true,
            isCurrent: () => true,
          });

          let opaqueNan: boolean | null = null;
          let digestNan: unknown = null;
          if (tex.internalFormat === gl.RGBA16F) {
            // Restore opaque pixel, then inject a single NaN RGB channel with unit alpha = 1.0.
            gl.bindTexture(gl.TEXTURE_2D, tex.handle);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, width - 1, height - 1, 1, 1, gl.RGBA, gl.FLOAT, new Float32Array([NaN, 0.5, 0.5, 1]));
            gl.bindTexture(gl.TEXTURE_2D, null);
            const witnessNan = renderer.captureLayerResourceWitness(layer.id, width, height)!;
            opaqueNan = await opacityMod.creativePartnerRawSourceIsOpaqueV1({
              renderer,
              witness: witnessNan,
              layerId: layer.id,
              width,
              height,
              isCurrent: () => true,
            });
            digestNan = await proofMod.digestCreativePartnerNativeFrameV1({
              renderer,
              document: doc,
              width,
              height,
              storage,
              localPreview: true,
              isCurrent: () => true,
            });
          }

          return {
            storage,
            opaqueBefore,
            opaqueTranslucent,
            digestTranslucent,
            opaqueNan,
            digestNan,
            glError: gl.getError(),
          };
        } finally {
          renderer.dispose();
        }
      });

      expect(result.glError).toBe(0);
      expect(result.opaqueBefore).toBe(true);
      expect(result.opaqueTranslucent).toBe(false);
      expect(result.digestTranslucent).toBeNull();
      if (result.storage === 'rgba16f-float32') {
        expect(result.opaqueNan).toBe(false);
        expect(result.digestNan).toBeNull();
      }
    } finally {
      await page.close();
    }
  }, 120_000);

  it('verifies > 3 MP regional complement on the GPU and fails closed on 1-pixel outside drift', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const keptMod = await (0, eval)('import("/src/ui/canvas/agent/creativePartnerKeptProof.ts")') as typeof import('@/ui/canvas/agent/creativePartnerKeptProof');
        const fixtures = await (0, eval)('import("/src/lib/automation/agent/creativePartner/assignmentFixtures.ts")') as typeof import('@/lib/automation/agent/creativePartner/assignmentFixtures');

        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 240;
        const gl = canvas.getContext('webgl2')!;
        const renderer = new engine.Compositor(canvas);
        const width = 2400;
        const height = 1500;
        try {
          const pixels = new Uint8Array(width * height * 4);
          for (let i = 0; i < pixels.length; i += 4) {
            pixels[i] = 90;
            pixels[i + 1] = 120;
            pixels[i + 2] = 150;
            pixels[i + 3] = 255;
          }
          const base = layers.createRasterLayer({ id: 'base', name: 'base', width, height });
          renderer.installLayerPixelsChecked(base, width, height, pixels);

          const adj = layers.createAdjustmentLayer({
            id: 'region-adj',
            name: 'region-adj',
            width,
            height,
            effects: [{ id: 'exp', type: 'exposure', enabled: true, params: { exposure: 0.6 } }],
          });
          adj.hasMask = true;
          adj.maskEnabled = true;

          // Canonical top-left mask: inside in [200..600) x [100..400), zero everywhere else.
          const alpha8 = new Uint8Array(width * height);
          const maskFloat = new Float32Array(width * height);
          for (let y = 100; y < 400; y += 1) {
            for (let x = 200; x < 600; x += 1) {
              alpha8[y * width + x] = 255;
            }
          }
          for (let gy = 0; gy < height; gy += 1) {
            const srcRow = (height - 1 - gy) * width;
            const dstRow = gy * width;
            for (let x = 0; x < width; x += 1) {
              maskFloat[dstRow + x] = alpha8[srcRow + x]! / 255;
            }
          }
          renderer.createMask(adj, 0);
          renderer.resources.uploadMaskData(adj.id, width, height, maskFloat);

          const document = docs.createDocument({ id: 'reg-doc', name: 'reg-doc', width, height, layers: [base, adj] });
          const region = { ...fixtures.creativeAssignmentRegionFixtureV1(), regionId: 'area', width, height, polarity: 'edit-inside' as const };
          const compiled = {
            code: 'compiled' as const,
            document,
            strategy: 'masked-adjustment-v1' as const,
            resourcePlan: [{ kind: 'mask-only' as const, targetLayerId: adj.id, regionId: region.regionId }],
            proofStages: [{ adjustmentLayerId: adj.id, regionId: region.regionId }],
            affectedLayerIds: [adj.id],
            affectedEffectIds: ['exp'],
            nativeNodeCount: 1,
            proofRequirements: ['preserve-complement' as const],
          };

          let readPixelsCalls = 0;
          const origReadPixels = gl.readPixels.bind(gl);
          gl.readPixels = ((...args: Parameters<WebGL2RenderingContext['readPixels']>) => {
            readPixelsCalls += 1;
            return (origReadPixels as (...a: unknown[]) => void)(...args);
          }) as WebGL2RenderingContext['readPixels'];

          const controller = new AbortController();
          const validKeep = await keptMod.proveCreativePartnerKeptComplementV1({
            renderer,
            compiled,
            masks: [{ region, alpha8 }],
            signal: controller.signal,
            isCurrent: () => true,
          });
          const callsForValidKeep = readPixelsCalls;

          // Corrupt 1 single pixel in the GPU mask at canonical (x = 2399, y = 1499) while keeping alpha8[last] = 0!
          maskFloat[0 * width + (width - 1)] = 1;
          renderer.resources.uploadMaskData(adj.id, width, height, maskFloat);
          renderer.invalidate();
          const leakedOutsideKeep = await keptMod.proveCreativePartnerKeptComplementV1({
            renderer,
            compiled,
            masks: [{ region, alpha8 }],
            signal: controller.signal,
            isCurrent: () => true,
          });

          return {
            validKeep,
            callsForValidKeep,
            leakedOutsideKeep,
            glError: gl.getError(),
          };
        } finally {
          renderer.dispose();
        }
      });

      expect(result.glError).toBe(0);
      expect(result.validKeep).toBe(true);
      expect(result.callsForValidKeep).toBe(1);
      expect(result.leakedOutsideKeep).toBe(false);
    } finally {
      await page.close();
    }
  }, 120_000);

  it('applies each masked alpha rule exactly as the CPU kept proof does, texel by texel', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const gpuMod = await (0, eval)('import("/src/engine/gl/creativePartnerGpuProof.ts")') as typeof import('@/engine/gl/creativePartnerGpuProof');
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl2')!;
        gl.getExtension('EXT_color_buffer_float');
        const proof = gpuMod.createCreativePartnerGpuProofV1(gl);
        const width = 4, height = 4, probe = 5;
        const texture = (data: Float32Array) => {
          const handle = gl.createTexture()!;
          gl.bindTexture(gl.TEXTURE_2D, handle);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.FLOAT, data);
          return { handle, width, height, format: gl.RGBA, internalFormat: gl.RGBA16F, storageMutationGeneration: 0 };
        };
        const keptMod = await (0, eval)('import("/src/ui/canvas/agent/creativePartnerKeptProof.ts")') as typeof import('@/ui/canvas/agent/creativePartnerKeptProof');
        // The production CPU kept proof's per-pixel rule, float storage (maxAlpha 1), alpha8 coverage.
        const cpu = (rule: 0 | 1 | 2 | 3, left: Float32Array, right: Float32Array, selected: number) => keptMod.creativePartnerKeptPixelAcceptedV1(
          left, right, 0, selected, { alphaReduction: rule === 1, alphaIncrease: rule === 2, maskedAlphaChange: rule === 3, maxAlpha: 1, selectionCoverage: false });
        const alphas = [0, 0.25, 0.5, 1, 1.5];
        const rows: string[] = [];
        let cases = 0;
        for (const rule of [0, 1, 2, 3] as const) for (const selected of [0, 255]) for (const la of alphas) for (const ra of alphas) for (const rgbMoves of [false, true]) {
          const left = new Float32Array(width * height * 4).fill(0.5);
          for (let i = 3; i < left.length; i += 4) left[i] = 1;
          const right = left.slice();
          left[probe * 4 + 3] = la; right[probe * 4 + 3] = ra;
          if (rgbMoves) right[probe * 4] = 0.75;
          const coverage = new Uint8Array(width * height);
          // Probe texel (x 1, GL row 1) sits on canonical row height - 1 - 1.
          coverage[(height - 2) * width + 1] = selected;
          const before = texture(left), after = texture(right);
          const pending = proof.submitComplement(before, after, coverage, { signal: new AbortController().signal, isCurrent: () => true,
            allowMaskedAlphaReduction: rule === 1, allowMaskedAlphaIncrease: rule === 2, allowMaskedAlphaRange: rule === 3 });
          const gpu = pending ? await proof.finishComplement(pending) : null;
          pending?.dispose();
          gl.deleteTexture(before.handle); gl.deleteTexture(after.handle);
          const expected = cpu(rule, left.subarray(probe * 4, probe * 4 + 4), right.subarray(probe * 4, probe * 4 + 4), selected);
          cases += 1;
          if (gpu !== expected) rows.push(`rule ${rule} sel ${selected} ${la}->${ra} rgb ${rgbMoves}: gpu ${gpu} cpu ${expected}`);
        }
        proof.dispose();
        return { cases, mismatches: rows, glError: gl.getError() };
      });
      expect(result.cases).toBe(400);
      expect(result.mismatches).toEqual([]);
      expect(result.glError).toBe(0);
    } finally {
      await page.close();
    }
  }, 120_000);
  it('agrees with the production CPU rule on every texel: signs, ranges, NaN/Inf, -0, fractional and float coverage, RGBA8', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const gpuMod = await (0, eval)('import("/src/engine/gl/creativePartnerGpuProof.ts")') as typeof import('@/engine/gl/creativePartnerGpuProof');
        const keptMod = await (0, eval)('import("/src/ui/canvas/agent/creativePartnerKeptProof.ts")') as typeof import('@/ui/canvas/agent/creativePartnerKeptProof');
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl2')!;
        gl.getExtension('EXT_color_buffer_float');
        const proof = gpuMod.createCreativePartnerGpuProofV1(gl);
        const texture = (width: number, height: number, data: Float32Array | Uint8Array) => {
          const handle = gl.createTexture()!;
          const rgba8 = data instanceof Uint8Array;
          gl.bindTexture(gl.TEXTURE_2D, handle);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          gl.texImage2D(gl.TEXTURE_2D, 0, rgba8 ? gl.RGBA8 : gl.RGBA16F, width, height, 0, gl.RGBA, rgba8 ? gl.UNSIGNED_BYTE : gl.FLOAT, data);
          gl.bindTexture(gl.TEXTURE_2D, null);
          return { handle, width, height, format: gl.RGBA, internalFormat: rgba8 ? gl.RGBA8 : gl.RGBA16F, storageMutationGeneration: 0 };
        };
        // Every value here is exact in half precision, so the CPU sees what the RGBA16F capture holds.
        const floatAlphas = [-Infinity, -0.25, -0, 0, 0.25, 0.5, 1, 1.5, NaN, Infinity];
        const byteAlphas = [0, 1, 128, 254, 255];
        const floatCoverage = [0, -0, 1.401298464324817e-45, 1e-40, 1e-30, 0.001, 0.5, 1, 1.0000001, 1.5, -0.25, NaN, Infinity, -Infinity];
        const byteCoverage = [0, 1, 128, 255];
        // Flag sets as the CPU proof can see them, including several at once (the precedence must match).
        const flagSets = [[false, false, false], [true, false, false], [false, true, false], [false, false, true], [true, true, true], [false, true, true]] as const;
        const mismatches: string[] = [];
        let texels = 0;
        let draws = 0;
        for (const storage of ['rgba16f', 'rgba8'] as const) for (const coverageKind of ['alpha8', 'selection'] as const) for (const [reduce, increase, range] of flagSets) {
          const alphas = storage === 'rgba8' ? byteAlphas : floatAlphas;
          const coverages = coverageKind === 'alpha8' ? byteCoverage : floatCoverage;
          const colourMoves = storage === 'rgba8' ? ['same', 'moved'] : ['same', 'moved', 'right-nan', 'signed-zero', 'both-inf'];
          const cases: { la: number; ra: number; sel: number; colour: string }[] = [];
          for (const sel of coverages) for (const la of alphas) for (const ra of alphas) for (const colour of colourMoves) cases.push({ la, ra, sel, colour });
          const width = 64, height = Math.ceil(cases.length / width);
          if (height > 256) throw new Error('matrix exceeds one stride-1 pass');
          const one = storage === 'rgba8' ? 255 : 1, mid = storage === 'rgba8' ? 128 : 0.5;
          const left = storage === 'rgba8' ? new Uint8Array(width * height * 4) : new Float32Array(width * height * 4);
          for (let i = 0; i < left.length; i += 4) { left[i] = mid; left[i + 1] = mid; left[i + 2] = mid; left[i + 3] = one; }
          const right = left.slice();
          const coverage = coverageKind === 'alpha8' ? new Uint8Array(width * height) : new Float32Array(width * height);
          cases.forEach((value, index) => {
            const offset = index * 4;
            left[offset + 3] = value.la; right[offset + 3] = value.ra;
            if (value.colour === 'moved') right[offset] = storage === 'rgba8' ? 129 : 0.75;
            if (value.colour === 'right-nan') right[offset] = NaN;
            if (value.colour === 'signed-zero') { left[offset] = 0; right[offset] = -0; }
            if (value.colour === 'both-inf') { left[offset + 2] = Infinity; right[offset + 2] = Infinity; }
            // Texel (x, GL row y) reads canonical coverage row height - 1 - y.
            coverage[(height - 1 - Math.floor(index / width)) * width + index % width] = value.sel;
          });
          const rules = { alphaReduction: reduce, alphaIncrease: increase, maskedAlphaChange: range, maxAlpha: one, selectionCoverage: coverageKind === 'selection' };
          const before = texture(width, height, left), after = texture(width, height, right);
          const pending = proof.submitComplement(before, after, coverage, { signal: new AbortController().signal, isCurrent: () => true,
            allowMaskedAlphaReduction: reduce, allowMaskedAlphaIncrease: increase, allowMaskedAlphaRange: range });
          if (!pending) throw new Error('submit refused');
          draws += 1;
          // At or below 256 px the shader's first pass runs at stride 1: one verdict texel per source texel.
          const verdicts = new Uint8Array(width * height * 4);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, pending.target.framebuffer);
          gl.readBuffer(gl.COLOR_ATTACHMENT0);
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, verdicts);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
          if (pending.target.width !== width || pending.target.height !== height) throw new Error('first pass was not stride 1');
          let allCpu = true;
          for (let index = 0; index < width * height; index += 1) {
            const cpu = keptMod.creativePartnerKeptPixelAcceptedV1(left, right, index * 4, coverage[(height - 1 - Math.floor(index / width)) * width + index % width]!, rules);
            const gpu = verdicts[index * 4] === 255 && verdicts[index * 4 + 3] === 255;
            allCpu &&= cpu;
            texels += 1;
            if (cpu !== gpu && mismatches.length < 40) {
              const value = cases[index];
              mismatches.push(`${storage} ${coverageKind} flags ${+reduce}${+increase}${+range} sel ${value ? Object.is(value.sel, -0) ? '-0' : value.sel : 'pad'} `
                + `a ${value ? `${Object.is(value.la, -0) ? '-0' : value.la}->${Object.is(value.ra, -0) ? '-0' : value.ra}` : ''} ${value?.colour ?? ''}: gpu ${gpu} cpu ${cpu}`);
            }
          }
          const whole = await proof.finishComplement(pending);
          if (whole !== allCpu) mismatches.push(`${storage} ${coverageKind} flags ${+reduce}${+increase}${+range}: whole-image gpu ${whole} cpu ${allCpu}`);
          gl.deleteTexture(before.handle); gl.deleteTexture(after.handle);
        }
        proof.dispose();
        return { texels, draws, mismatches, glError: gl.getError() };
      });
      expect(result.draws).toBe(24);
      expect(result.texels).toBeGreaterThan(40_000);
      expect(result.mismatches).toEqual([]);
      expect(result.glError).toBe(0);
    } finally {
      await page.close();
    }
  }, 120_000);

  it('refuses one bad texel at a block corner, the last row or column of an odd frame, and a tile seam, through the multi-pass reduction', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const gpuMod = await (0, eval)('import("/src/engine/gl/creativePartnerGpuProof.ts")') as typeof import('@/engine/gl/creativePartnerGpuProof');
        const keptMod = await (0, eval)('import("/src/ui/canvas/agent/creativePartnerKeptProof.ts")') as typeof import('@/ui/canvas/agent/creativePartnerKeptProof');
        const tileEdge = (await (0, eval)('import("/src/lib/automation/agent/creativePartner/resources/tileCoverage.ts")') as typeof import('@/lib/automation/agent/creativePartner/resources/tileCoverage')).CREATIVE_PARTNER_PROOF_TILE_EDGE_V1;
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl2')!;
        gl.getExtension('EXT_color_buffer_float');
        const proof = gpuMod.createCreativePartnerGpuProofV1(gl);
        // Odd on both edges and above 2048, so the stride-8 first pass leaves partial blocks and a second pass runs.
        const width = 2061, height = 2053;
        const left = new Float32Array(width * height * 4);
        for (let i = 0; i < left.length; i += 4) { left[i] = 0.5; left[i + 1] = 0.25; left[i + 2] = 0.125; left[i + 3] = 0.5; }
        const right = left.slice();
        const alpha8 = new Uint8Array(width * height);
        const selection = new Float32Array(width * height);
        // Canonical (top-left) rows: everything above row 1500 and left of column 1800 is inside the mark, where the
        // edit moves colour and raises alpha 0.5 -> 0.75 (allowed by rules 2 and 3, refused by rule 0).
        for (let y = 0; y < 1500; y += 1) for (let x = 0; x < 1800; x += 1) {
          alpha8[y * width + x] = 255; selection[y * width + x] = 1;
          const offset = ((height - 1 - y) * width + x) * 4;
          right[offset] = 0.75; right[offset + 3] = 0.75;
        }
        const upload = (data: Float32Array) => {
          const handle = gl.createTexture()!;
          gl.bindTexture(gl.TEXTURE_2D, handle);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.FLOAT, data);
          gl.bindTexture(gl.TEXTURE_2D, null);
          return { handle, width, height, format: gl.RGBA, internalFormat: gl.RGBA16F, storageMutationGeneration: 0 };
        };
        const before = upload(left), after = upload(right);
        const setTexel = (target: typeof after, data: Float32Array, x: number, glY: number) => {
          gl.bindTexture(gl.TEXTURE_2D, target.handle);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, x, glY, 1, 1, gl.RGBA, gl.FLOAT, data.subarray((glY * width + x) * 4, (glY * width + x) * 4 + 4));
          gl.bindTexture(gl.TEXTURE_2D, null);
        };
        const run = async (rule: 0 | 2 | 3, coverage: Uint8Array | Float32Array) => {
          const pending = proof.submitComplement(before, after, coverage, { signal: new AbortController().signal, isCurrent: () => true,
            allowMaskedAlphaIncrease: rule === 2, allowMaskedAlphaRange: rule === 3 });
          const passes = pending ? pending.target.width : -1;
          const gpu = pending ? await proof.finishComplement(pending) : null;
          const rules = { alphaReduction: false, alphaIncrease: rule === 2, maskedAlphaChange: rule === 3, maxAlpha: 1, selectionCoverage: coverage instanceof Float32Array };
          let cpu = true;
          for (let glY = 0; glY < height && cpu; glY += 1) for (let x = 0; x < width; x += 1) {
            if (!keptMod.creativePartnerKeptPixelAcceptedV1(left, right, (glY * width + x) * 4, coverage[(height - 1 - glY) * width + x]!, rules)) { cpu = false; break; }
          }
          return { gpu, cpu, reducedWidth: passes };
        };
        const rows: string[] = [];
        const controls: Record<string, unknown> = {};
        for (const kind of ['alpha8', 'selection'] as const) {
          const coverage = kind === 'alpha8' ? alpha8 : selection;
          for (const rule of [0, 2, 3] as const) controls[`${kind} rule ${rule}`] = await run(rule, coverage);
        }
        const positions = [
          ['block corner (first texel)', 64, 64], ['block corner (last texel)', 71, 71],
          // Canonical rows count from the top; GL rows from the bottom, so both ends of each axis are probed.
          ['last column', width - 1, 1000], ['last row', 1000, height - 1], ['last texel', width - 1, height - 1],
          ['first row (last GL row)', 1000, 0], ['top-right texel', width - 1, 0], ['first column', 0, 1000],
          ['tile seam (row)', tileEdge, tileEdge - 1], ['tile seam (column)', tileEdge - 1, tileEdge],
        ] as const;
        let cases = 0;
        for (const [name, x, y] of positions) for (const inside of [true, false]) for (const kind of ['alpha8', 'selection'] as const) for (const rule of [2, 3] as const) {
          const glY = height - 1 - y;
          const offset = (glY * width + x) * 4;
          const coverage = kind === 'alpha8' ? alpha8 : selection;
          const savedCoverage = coverage[y * width + x]!;
          const savedLeft = left.slice(offset, offset + 4), savedRight = right.slice(offset, offset + 4);
          coverage[y * width + x] = inside ? (kind === 'alpha8' ? 255 : 1) : 0;
          left.set([0.5, 0.25, 0.125, 0.5], offset);
          if (inside) right.set([0.75, 0.25, 0.125, 1.5], offset); // alpha above 1 inside the mark
          else right.set([0.50048828125, 0.25, 0.125, 0.5], offset); // one half-float step of red outside it
          setTexel(before, left, x, glY); setTexel(after, right, x, glY);
          const verdict = await run(rule, coverage);
          cases += 1;
          if (verdict.gpu !== false || verdict.cpu !== false) rows.push(`${name} ${inside ? 'inside' : 'outside'} ${kind} rule ${rule}: gpu ${verdict.gpu} cpu ${verdict.cpu}`);
          coverage[y * width + x] = savedCoverage;
          left.set(savedLeft, offset); right.set(savedRight, offset);
          setTexel(before, left, x, glY); setTexel(after, right, x, glY);
        }
        gl.deleteTexture(before.handle); gl.deleteTexture(after.handle);
        proof.dispose();
        return { controls, cases, rows, glError: gl.getError() };
      });
      for (const kind of ['alpha8', 'selection']) {
        expect(result.controls[`${kind} rule 0`]).toEqual({ gpu: false, cpu: false, reducedWidth: 33 });
        expect(result.controls[`${kind} rule 2`]).toEqual({ gpu: true, cpu: true, reducedWidth: 33 });
        expect(result.controls[`${kind} rule 3`]).toEqual({ gpu: true, cpu: true, reducedWidth: 33 });
      }
      expect(result.cases).toBe(80);
      expect(result.rows).toEqual([]);
      expect(result.glError).toBe(0);
    } finally {
      await page.close();
    }
  }, 180_000);

  it('keeps a real blur over a translucent photo above 3 MP on the GPU alpha rule, and nowhere else', async () => {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async () => {
        const engine = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
        const docs = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
        const layers = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
        const keptMod = await (0, eval)('import("/src/ui/canvas/agent/creativePartnerKeptProof.ts")') as typeof import('@/ui/canvas/agent/creativePartnerKeptProof');
        const fixtures = await (0, eval)('import("/src/lib/automation/agent/creativePartner/assignmentFixtures.ts")') as typeof import('@/lib/automation/agent/creativePartner/assignmentFixtures');
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 240;
        const gl = canvas.getContext('webgl2')!;
        const renderer = new engine.Compositor(canvas);
        const width = 2400, height = 1500;
        try {
          // Translucent stripes (alpha 255 / 40 every three columns), so a blur inside the mark moves alpha.
          const pixels = new Uint8Array(width * height * 4);
          for (let i = 0; i < pixels.length; i += 4) {
            const x = (i / 4) % width;
            pixels[i] = 90; pixels[i + 1] = 120; pixels[i + 2] = 150; pixels[i + 3] = Math.floor(x / 3) % 2 ? 40 : 255;
          }
          const base = layers.createRasterLayer({ id: 'base', name: 'base', width, height });
          renderer.installLayerPixelsChecked(base, width, height, pixels);
          const blur = layers.createAdjustmentLayer({ id: 'area-blur', name: 'area-blur', width, height,
            effects: [{ id: 'blur', type: 'gaussian-blur', enabled: true, opacity: 1, params: { stdDevX: 4, stdDevY: 4 } }] });
          blur.hasMask = true;
          blur.maskEnabled = true;
          const alpha8 = new Uint8Array(width * height);
          const maskFloat = new Float32Array(width * height);
          for (let y = 100; y < 400; y += 1) for (let x = 200; x < 600; x += 1) alpha8[y * width + x] = 255;
          for (let gy = 0; gy < height; gy += 1) for (let x = 0; x < width; x += 1) maskFloat[gy * width + x] = alpha8[(height - 1 - gy) * width + x]! / 255;
          renderer.createMask(blur, 0);
          renderer.resources.uploadMaskData(blur.id, width, height, maskFloat);
          const document = docs.createDocument({ id: 'blur-doc', name: 'blur-doc', width, height, layers: [base, blur] });
          const region = { ...fixtures.creativeAssignmentRegionFixtureV1(), regionId: 'area', width, height, polarity: 'edit-inside' as const };
          const compiled = {
            code: 'compiled' as const, document, strategy: 'masked-adjustment-v1' as const,
            resourcePlan: [{ kind: 'mask-only' as const, targetLayerId: blur.id, regionId: region.regionId }],
            proofStages: [{ adjustmentLayerId: blur.id, regionId: region.regionId }],
            affectedLayerIds: [blur.id], affectedEffectIds: ['blur'], nativeNodeCount: 1, proofRequirements: ['preserve-complement' as const],
          };
          let gpuChecks = 0, cpuTileReads = 0;
          const verify = renderer.verifyCreativeNativeComplementGpu.bind(renderer);
          renderer.verifyCreativeNativeComplementGpu = (...args: Parameters<typeof verify>) => { gpuChecks += 1; return verify(...args); };
          const readTiles = renderer.readCreativeNativeCaptureTilesInto.bind(renderer);
          renderer.readCreativeNativeCaptureTilesInto = (...args: Parameters<typeof readTiles>) => { cpuTileReads += 1; return readTiles(...args); };
          const keep = (sourceAllowsTranslucent: boolean) => keptMod.proveCreativePartnerKeptComplementV1({ renderer, compiled, masks: [{ region, alpha8 }],
            sourceAllowsTranslucent, signal: new AbortController().signal, isCurrent: () => true });
          const translucentKeep = await keep(true);
          // The same blur on a photo not known to be translucent must keep alpha exact, so the rule is what admits it.
          const opaqueRuleKeep = await keep(false);
          // One mask texel outside the mark (canonical bottom-left corner) lets the blur move a pixel there.
          maskFloat[0] = 1;
          renderer.resources.uploadMaskData(blur.id, width, height, maskFloat);
          renderer.invalidate();
          const leakedKeep = await keep(true);
          return { translucentKeep, opaqueRuleKeep, leakedKeep, gpuChecks, cpuTileReads, glError: gl.getError() };
        } finally {
          renderer.dispose();
        }
      });
      expect(result.translucentKeep).toBe(true);
      expect(result.opaqueRuleKeep).toBe(false);
      expect(result.leakedKeep).toBe(false);
      expect(result.gpuChecks).toBe(3);
      expect(result.cpuTileReads).toBe(0);
      expect(result.glError).toBe(0);
    } finally {
      await page.close();
    }
  }, 120_000);
});
