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
