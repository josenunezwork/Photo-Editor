import { writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

for (const storage of ['rgba8', 'rgba16f-float32'] as const) test(`CP10 native bounded tile qualification ${storage}`, async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  const receipt = await page.evaluate(async storage => {
    const { Texture } = await import('/src/engine/gl/texture.ts');
    const { readCreativePartnerNativeTileV1 } = await import('/src/engine/gl/creativePartnerTileReadback.ts');
    const { createCreativePartnerProofBufferPoolV1 } = await import('/src/lib/automation/agent/creativePartner/resources/proofBufferPool.ts');
    const { createCreativePartnerStreamedPreservationV1 } = await import('/src/lib/automation/agent/creativePartner/resources/streamedPreservation.ts');
    const { creativeAssignmentAttemptFixtureV1, creativeAssignmentRegionFixtureV1 } = await import('/src/lib/automation/agent/creativePartner/assignmentFixtures.ts');
    const canvas = document.createElement('canvas'); const gl = canvas.getContext('webgl2', { antialias: false })!;
    if (!gl) throw new Error('WebGL2 unavailable');
    if (storage === 'rgba16f-float32' && !gl.getExtension('EXT_color_buffer_float')) throw new Error('Float framebuffer unavailable');
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    const shader = (type: number, code: string) => { const result = gl.createShader(type)!; gl.shaderSource(result, code); gl.compileShader(result); if (!gl.getShaderParameter(result, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(result) ?? 'shader'); return result; };
    const vertex = shader(gl.VERTEX_SHADER, '#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}');
    const fragment = shader(gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float;uniform int role;uniform float height;out vec4 color;void main(){float q=gl_FragCoord.y>=floor(height/2.)?0.:gl_FragCoord.x<1.?128./255.:1.;float v=role==0?.2:role==1?.4:role==2?.8:.4+q*(.8-.4);color=vec4(v,v,v,1.);}');
    const program = gl.createProgram()!; gl.attachShader(program, vertex); gl.attachShader(program, fragment); gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'program');
    gl.useProgram(program); const roleLocation = gl.getUniformLocation(program, 'role'), heightLocation = gl.getUniformLocation(program, 'height');
    const vao = gl.createVertexArray()!; gl.bindVertexArray(vao); const fbo = gl.createFramebuffer()!;
    const results = [];
    for (const [width, height] of [[384, 240], [2000, 1500], [4000, 3000], [6000, 4000]]) {
      const start = performance.now(), pool = createCreativePartnerProofBufferPoolV1()!, controller = new AbortController();
      const texture = new Texture(gl, { width, height, internalFormat: storage === 'rgba8' ? gl.RGBA8 : gl.RGBA16F, format: gl.RGBA, type: storage === 'rgba8' ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT });
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.handle, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('draw framebuffer');
      gl.viewport(0, 0, width, height); gl.enable(gl.SCISSOR_TEST); gl.uniform1f(heightLocation, height);
      const fixture = creativeAssignmentAttemptFixtureV1(), attempt = { ...fixture, source: { ...fixture.source, width, height } };
      const region = { ...creativeAssignmentRegionFixtureV1(), source: attempt.source, width, height, maskDigest: `a8:${width}x${height}:${width * height}:1:2` };
      const frame = { frameId: 'native-tile-frame', branchId: 'native-tile-branch', graphDigest: 'b'.repeat(64), attempt, renderGeneration: 1, quality: 'exact' as const };
      const stream = createCreativePartnerStreamedPreservationV1({ frame, region, profile: 'composition-hdr', storage, pool, signal: controller.signal, isCurrent: () => !gl.isContextLost() })!;
      const capacity = Math.min(width, 256) * Math.min(height, 256), bytes = capacity * (storage === 'rgba8' ? 4 : 16);
      const buffers = Array.from({ length: 4 }, () => new ArrayBuffer(bytes)), leases = buffers.map(() => pool.reserve(bytes)!);
      const maskBuffer = new ArrayBuffer(capacity), maskLease = pool.reserve(capacity)!;
      let tiles = 0, readMs = 0, proofMs = 0, maxStageMs = 0;
      while (stream.next()) {
        const tile = stream.next()!, pixels = tile.width * tile.height, stage = performance.now();
        gl.scissor(tile.x, tile.glY, tile.width, tile.height);
        const carriers = buffers.map(buffer => storage === 'rgba8' ? new Uint8Array(buffer, 0, pixels * 4) : new Float32Array(buffer, 0, pixels * 4));
        for (let role = 0; role < 4; role += 1) {
          gl.uniform1i(roleLocation, role); gl.drawArrays(gl.TRIANGLES, 0, 3); const readStart = performance.now();
          if (!readCreativePartnerNativeTileV1({ gl, texture, tile, target: carriers[role]!, pool, lease: leases[role]!, signal: controller.signal, isCurrent: () => !gl.isContextLost() })) throw new Error(`readback ${width} ${tile.index} ${role}`);
          readMs += performance.now() - readStart;
        }
        const mask = new Uint8Array(maskBuffer, 0, pixels);
        for (let y = 0; y < tile.height; y += 1) for (let x = 0; x < tile.width; x += 1) mask[y * tile.width + x] = height - 1 - (tile.y + y) >= Math.floor(height / 2) ? 0 : tile.x + x === 0 ? 128 : 255;
        const proofStart = performance.now();
        if (!stream.consume({ tile, reference: carriers[0]!, baseline: carriers[1]!, edited: carriers[2]!, candidate: carriers[3]!, mask })) throw new Error(`proof ${width} ${tile.index} ${JSON.stringify(stream.snapshot())}`);
        proofMs += performance.now() - proofStart; maxStageMs = Math.max(maxStageMs, performance.now() - stage); tiles += 1;
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      }
      const summary = stream.finish(); if (!summary) throw new Error('incomplete stream');
      for (const lease of leases) pool.release(lease); pool.release(maskLease);
      const reservation = pool.snapshot(); if (reservation.reservedBytes !== 0) throw new Error('leaked reservation');
      results.push({ width, height, storage, tiles, totalMs: performance.now() - start, readMs, proofMs, maxStageMs, peakReservedCpuBytes: reservation.peakReservedBytes,
        estimatedTextureBytes: width * height * (storage === 'rgba8' ? 4 : 8), summary });
      texture.destroy(); pool.dispose();
    }
    gl.deleteFramebuffer(fbo); gl.deleteProgram(program); gl.deleteShader(vertex); gl.deleteShader(fragment); gl.deleteVertexArray(vao); gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { observedAt: new Date().toISOString(), renderer, storage, results, qualification: 'Native tile readback and numerical fixture only; not editor tier or source digest qualification.' };
  }, storage);
  for (const sample of receipt.results) { expect(sample.summary.examinedPixels).toBe(sample.width * sample.height); expect(sample.summary.examinedChannels).toBe(sample.width * sample.height * 4); expect(sample.peakReservedCpuBytes).toBeLessThan(9 * 1024 * 1024); }
  await writeFile(`/private/tmp/cp10-evidence/native-tiles-v2-${storage}.json`, `${JSON.stringify(receipt, null, 2)}\n`);
});

for (const fallback of [false, true]) test(`CP10 captured compositor raw SHA parity RGBA8=${fallback}`, async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  const receipt = await page.evaluate(async fallback => {
    const { Compositor } = await import('/src/engine/Compositor.ts');
    const { createDocument } = await import('/src/model/Document.ts');
    const { createRasterLayer, createAdjustmentLayer } = await import('/src/model/Layer.ts');
    const { createCreativePartnerProofBufferPoolV1 } = await import('/src/lib/automation/agent/creativePartner/resources/proofBufferPool.ts');
    const { digestCreativePartnerNativeSourceV1 } = await import('/src/lib/automation/agent/creativePartner/resources/nativeSourceDigest.ts');
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { antialias: false, premultipliedAlpha: false })!;
    if (!gl) throw new Error('WebGL2 unavailable');
    const extension = gl.getExtension.bind(gl);
    if (fallback) gl.getExtension = name => name === 'EXT_color_buffer_float' ? null : extension(name);
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    const samples = [];
    const check = (condition: unknown, label: string) => { if (!condition) throw new Error(label); };
    // Hashes the raw bytes behind the view, so every `RawTextureSnapshot['data']` element type is
    // admissible unchanged: the half-float (`Uint16Array`) storage hashes the same bytes as the other
    // two. `crypto.subtle.digest` rejects a shared buffer, so that is refused here rather than typed away.
    const nativeSha = async (bytes: Uint8Array | Uint16Array | Float32Array) => {
      const { buffer, byteOffset, byteLength } = bytes;
      if (!(buffer instanceof ArrayBuffer)) throw new Error('native snapshot data must be backed by a non-shared ArrayBuffer');
      return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(buffer, byteOffset, byteLength)))].map(value => value.toString(16).padStart(2, '0')).join('');
    };
    for (const [width, height] of [[257, 259], [2000, 1500]]) {
      // Census actual allocation calls, with format-derived bytes rather than driver VRAM telemetry.
      const allocations = new Map<WebGLTexture, number>(); let allocatedBytes = 0, peakAllocatedBytes = 0, peakTextures = 0, unclassifiedAllocations = 0;
      const image2d = gl.texImage2D.bind(gl), image3d = gl.texImage3D.bind(gl), deleteTexture = gl.deleteTexture.bind(gl);
      // Keyed by `GLenum`, not by the union of the eight literals below: the census looks up whatever
      // internal format the call actually passed, and a format outside this table is counted as
      // unclassified rather than silently priced. Inferring the literal union would make that lookup
      // untypeable and hide the unclassified path.
      const formats = new Map<GLenum, number>([[gl.RGBA8, 4], [gl.RGBA16F, 8], [gl.RGBA32F, 16], [gl.R8, 1], [gl.R16F, 2], [gl.R32F, 4], [gl.RGB32F, 12], [gl.RG8, 2]]);
      const allocated = (args: unknown[], depth: boolean) => {
        const texture = gl.getParameter(depth ? gl.TEXTURE_BINDING_3D : gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
        const pixelBytes = formats.get(args[2] as number), width = args[3], height = args[4], layers = depth ? args[5] : 1;
        if (!texture || args[1] !== 0 || !pixelBytes || typeof width !== 'number' || typeof height !== 'number' || typeof layers !== 'number') { unclassifiedAllocations += 1; return; }
        allocatedBytes -= allocations.get(texture) ?? 0; const bytes = width * height * layers * pixelBytes;
        allocations.set(texture, bytes); allocatedBytes += bytes; peakAllocatedBytes = Math.max(peakAllocatedBytes, allocatedBytes); peakTextures = Math.max(peakTextures, allocations.size);
      };
      gl.texImage2D = ((...args: unknown[]) => { Reflect.apply(image2d, gl, args); allocated(args, false); }) as typeof gl.texImage2D;
      gl.texImage3D = ((...args: unknown[]) => { Reflect.apply(image3d, gl, args); allocated(args, true); }) as typeof gl.texImage3D;
      gl.deleteTexture = texture => { if (texture) { allocatedBytes -= allocations.get(texture) ?? 0; allocations.delete(texture); } deleteTexture(texture); };
      const renderer = new Compositor(canvas), layer = createRasterLayer({ id: 'photo', name: 'Photo', width, height });
      const source = createDocument({ id: 'capture-photo', name: 'Capture photo', width, height, layers: [layer], activeLayerId: layer.id });
      const pixels = Uint8Array.from({ length: width * height * 4 }, (_, index) => index % 4 === 3 ? 255 : 19 + (Math.floor(index / 4 / width) * 13 + index * 37) % 211);
      renderer.uploadPixelsToLayer(layer.id, width, height, pixels);
      const candidate = { ...source, layers: [...source.layers, createAdjustmentLayer({ id: 'exposure', name: 'Exposure', width, height, effects: [{ id: 'exposure-node', type: 'exposure', enabled: true, params: { exposure: 0.25, blackLevel: 0 } }] })] };
      const sourceRaw = renderer.captureCreativeNativeSnapshot(source, layer.id)!;
      const sourceExpected = await nativeSha(sourceRaw.data);
      const compositeExpected = await nativeSha(renderer.captureCreativeNativeSnapshot(source)!.data);
      check(sourceExpected === compositeExpected, 'identity composite differs from historical raw source SHA');
      const candidateExpected = await nativeSha(renderer.captureCreativeNativeSnapshot(candidate)!.data);
      check(candidateExpected !== sourceExpected, 'candidate did not change native pixels');
      let composites = 0;
      const composite = renderer.composite.bind(renderer);
      renderer.composite = doc => { composites += 1; return composite(doc); };
      const controller = new AbortController(), pool = createCreativePartnerProofBufferPoolV1()!;
      const draw = gl.createFramebuffer(), read = gl.createFramebuffer(), vao = gl.createVertexArray();
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
      gl.bindVertexArray(vao); gl.viewport(3, 5, 37, 41); gl.scissor(7, 9, 11, 13); gl.enable(gl.SCISSOR_TEST);
      gl.colorMask(false, true, false, true); gl.clearColor(0.125, 0.25, 0.5, 1);
      const unpackBuffer = gl.createBuffer(), packBuffer = gl.createBuffer();
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, unpackBuffer); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, packBuffer);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 8); gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 17); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 3);
      gl.pixelStorei(gl.PACK_ALIGNMENT, 8); gl.pixelStorei(gl.PACK_ROW_LENGTH, 19); gl.pixelStorei(gl.PACK_SKIP_PIXELS, 2);
      gl.activeTexture(gl.TEXTURE3);
      const state = () => [gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) === read, gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) === draw,
        gl.getParameter(gl.VERTEX_ARRAY_BINDING) === vao, gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING) === unpackBuffer,
        gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) === packBuffer, gl.getParameter(gl.ACTIVE_TEXTURE) === gl.TEXTURE3,
        JSON.stringify([...gl.getParameter(gl.VIEWPORT)]) === '[3,5,37,41]', JSON.stringify([...gl.getParameter(gl.SCISSOR_BOX)]) === '[7,9,11,13]',
        gl.isEnabled(gl.SCISSOR_TEST), JSON.stringify(gl.getParameter(gl.COLOR_WRITEMASK)) === '[false,true,false,true]',
        gl.getParameter(gl.UNPACK_ALIGNMENT) === 8, gl.getParameter(gl.UNPACK_ROW_LENGTH) === 17, gl.getParameter(gl.UNPACK_SKIP_ROWS) === 3,
        gl.getParameter(gl.PACK_ALIGNMENT) === 8, gl.getParameter(gl.PACK_ROW_LENGTH) === 19, gl.getParameter(gl.PACK_SKIP_PIXELS) === 2];
      const start = performance.now();
      const first = await renderer.openCreativeNativeCapture(source, { signal: controller.signal, isCurrent: () => true, maxRetainedBytes: 512 * 1024 * 1024 });
      check(first, 'source capture unavailable'); check(state().every(Boolean), `capture GL state: ${state()}`);
      const second = await renderer.openCreativeNativeCapture(candidate, { signal: controller.signal, isCurrent: () => true, maxRetainedBytes: 512 * 1024 * 1024 });
      check(second, 'candidate capture unavailable'); check(composites === 2, 'capture did not compose exactly once per graph');
      check(renderer.creativeNativeCaptureIsCurrent(first!), 'second graph invalidated retained source');
      const captureMs = performance.now() - start, allocation = renderer.creativeNativeAllocationStats();
      const sourceDigestStart = performance.now();
      const digest = async (ticket: NonNullable<typeof first>) => digestCreativePartnerNativeSourceV1({ capture: ticket, pool, signal: controller.signal,
        isCurrent: () => renderer.creativeNativeCaptureIsCurrent(ticket), readTileInto: async (tile, target, lease) => await renderer.readCreativeNativeCaptureTileInto(ticket, { tile, target, lease, pool, signal: controller.signal, isCurrent: () => true }) && tile.width * tile.height });
      const firstDigest = await digest(first!); const sourceDigestMs = performance.now() - sourceDigestStart;
      const candidateDigestStart = performance.now(); const secondDigest = await digest(second!); const candidateDigestMs = performance.now() - candidateDigestStart;
      check(firstDigest?.sourceDigest === sourceExpected, 'streamed source SHA mismatch'); check(secondDigest?.sourceDigest === candidateExpected, 'streamed candidate SHA mismatch');
      check(state().every(Boolean), `read GL state: ${state()}`); check(composites === 2, 'tile read recomposed graph');
      check(!renderer.creativeNativeCaptureIsCurrent({ ...first! }), 'forged capture accepted');
      renderer.releaseCreativeNativeCapture(second!); check(renderer.creativeNativeAllocationStats().captures.captures === 1, 'release did not remove capture');
      renderer.invalidate(); check(!renderer.creativeNativeCaptureIsCurrent(first!), 'mutation did not revoke capture');
      check(renderer.creativeNativeAllocationStats().captures.retainedBytes === 0, 'revocation leaked captured allocation');
      const cancelled = await renderer.openCreativeNativeCapture(source, { signal: controller.signal, isCurrent: () => true, maxRetainedBytes: 512 * 1024 * 1024 });
      check(cancelled, 'cancellation capture unavailable'); controller.abort(); check(!renderer.creativeNativeCaptureIsCurrent(cancelled!), 'abort did not revoke capture');
      samples.push({ width, height, storage: first!.storage, captureMs, sourceDigestMs, candidateDigestMs, sourceDigest: firstDigest, candidateDigest: secondDigest, allocation,
        peakReservedCpuBytes: pool.snapshot().peakReservedBytes, textureCensus: { allocatedBytes, peakAllocatedBytes, textures: allocations.size, peakTextures, unclassifiedAllocations },
        parity: true, stateRestored: true, compositesForTwoHashes: 2 });
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindVertexArray(null); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
      gl.pixelStorei(gl.PACK_ALIGNMENT, 4); gl.pixelStorei(gl.PACK_ROW_LENGTH, 0); gl.pixelStorei(gl.PACK_SKIP_PIXELS, 0);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      gl.disable(gl.SCISSOR_TEST); gl.colorMask(true, true, true, true);
      gl.deleteFramebuffer(read); gl.deleteFramebuffer(draw); gl.deleteVertexArray(vao); gl.deleteBuffer(packBuffer); gl.deleteBuffer(unpackBuffer);
      pool.dispose(); renderer.dispose(); check(renderer.creativeNativeAllocationStats().estimatedMainTextureBytes === 0, 'renderer dispose left accounted allocations');
      check(allocatedBytes === 0 && allocations.size === 0, 'renderer dispose left observed GL allocations');
      gl.texImage2D = image2d; gl.texImage3D = image3d; gl.deleteTexture = deleteTexture;
    }
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { observedAt: new Date().toISOString(), gpu, fallback, samples, qualification: 'Real Compositor source/candidate raw SHA parity and private ownership only; public adapter scale admission is separate.' };
  }, fallback);
  expect(receipt.samples).toHaveLength(2);
  await writeFile(`/private/tmp/cp10-evidence/compositor-capture-${fallback ? 'rgba8' : 'rgba16f'}.json`, `${JSON.stringify(receipt, null, 2)}\n`);
});
