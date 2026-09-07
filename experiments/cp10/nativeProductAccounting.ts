/** Pass-through observation of actual calls. Format estimates are not driver VRAM or RSS. */
export function observeNativeProductAllocations(gl: WebGL2RenderingContext) {
  const allocated = new Map<WebGLTexture, number>();
  const formats = new Map<number, number>([[gl.RGBA8, 4], [gl.RGBA16F, 8], [gl.RGBA32F, 16], [gl.R8, 1], [gl.R16F, 2], [gl.R32F, 4], [gl.RGB32F, 12], [gl.RG8, 2], [gl.RGBA, 4]]);
  let phase = 'setup', liveBytes = 0, peakBytes = 0, peakTextures = 0;
  const phases: Record<string, { readCalls: number; readBytes: number; maxReadBytes: number; maxReadBufferBytes: number; shaCalls: number; shaInputBytes: number; maxShaInputBytes: number }> = {};
  const current = () => phases[phase] ??= { readCalls: 0, readBytes: 0, maxReadBytes: 0, maxReadBufferBytes: 0, shaCalls: 0, shaInputBytes: 0, maxShaInputBytes: 0 };
  const create = gl.createTexture.bind(gl), remove = gl.deleteTexture.bind(gl), image2d = gl.texImage2D.bind(gl), image3d = gl.texImage3D.bind(gl), read = gl.readPixels.bind(gl), digest = crypto.subtle.digest.bind(crypto.subtle);
  gl.createTexture = () => { const texture = create(); if (texture) { allocated.set(texture, 0); peakTextures = Math.max(peakTextures, allocated.size); } return texture; };
  gl.deleteTexture = texture => { remove(texture); if (texture) { liveBytes -= allocated.get(texture) ?? 0; allocated.delete(texture); } };
  const account = (args: unknown[], depth: boolean) => {
    const texture = gl.getParameter(depth ? gl.TEXTURE_BINDING_3D : gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    const bytesPerPixel = formats.get(args[2] as number), w = args[3], h = args[4], d = depth ? args[5] : 1;
    if (!texture || !allocated.has(texture) || args[1] !== 0 || !bytesPerPixel || typeof w !== 'number' || typeof h !== 'number' || typeof d !== 'number') throw new Error('Unaccounted native allocation shape');
    const bytes = w * h * d * bytesPerPixel; liveBytes += bytes - allocated.get(texture)!; allocated.set(texture, bytes); peakBytes = Math.max(peakBytes, liveBytes);
  };
  gl.texImage2D = ((...args: unknown[]) => { Reflect.apply(image2d, gl, args); account(args, false); }) as typeof gl.texImage2D;
  gl.texImage3D = ((...args: unknown[]) => { Reflect.apply(image3d, gl, args); account(args, true); }) as typeof gl.texImage3D;
  gl.readPixels = ((...args: unknown[]) => {
    const values = current(), width = args[2] as number, height = args[3] as number;
    const channels = args[4] === gl.RED ? 1 : args[4] === gl.RG ? 2 : 4;
    const bytes = width * height * channels * (args[5] === gl.FLOAT ? 4 : args[5] === gl.HALF_FLOAT ? 2 : 1);
    values.readCalls++; values.readBytes += bytes; values.maxReadBytes = Math.max(values.maxReadBytes, bytes);
    if (ArrayBuffer.isView(args[6])) values.maxReadBufferBytes = Math.max(values.maxReadBufferBytes, args[6].buffer.byteLength);
    Reflect.apply(read, gl, args);
  }) as typeof gl.readPixels;
  crypto.subtle.digest = (algorithm, data) => { const values = current(); values.shaCalls++; values.shaInputBytes += data.byteLength; values.maxShaInputBytes = Math.max(values.maxShaInputBytes, data.byteLength); return digest(algorithm, data); };
  return {
    phase(value: string) { phase = value; },
    snapshot() { return { liveBytes, peakBytes, textures: allocated.size, peakTextures, phases: structuredClone(phases) }; },
    restore() { gl.createTexture = create; gl.deleteTexture = remove; gl.texImage2D = image2d; gl.texImage3D = image3d; gl.readPixels = read; crypto.subtle.digest = digest; },
  };
}
