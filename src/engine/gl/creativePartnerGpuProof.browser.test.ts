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
        // The CPU kept proof's per-texel rule (creativePartnerKeptProof.ts), float storage, maxAlpha 1.
        const cpu = (rule: 0 | 1 | 2 | 3, left: number[], right: number[], selected: number) => {
          for (let channel = 0; channel < 4; channel += 1) {
            const l = left[channel]!, r = right[channel]!;
            if (channel === 3 && rule === 1 && selected > 0) { if (r < 0 || r > l || l > 1) return false; }
            else if (channel === 3 && rule === 2 && selected > 0) { if (l < 0 || r < l || r > 1) return false; }
            else if (channel === 3 && rule === 3 && selected > 0) { if (l < 0 || l > 1 || r < 0 || r > 1) return false; }
            else if ((channel === 3 || selected === 0) && l !== r) return false;
          }
          return true;
        };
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
          const expected = cpu(rule, [...left.subarray(probe * 4, probe * 4 + 4)], [...right.subarray(probe * 4, probe * 4 + 4)], selected);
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
});
