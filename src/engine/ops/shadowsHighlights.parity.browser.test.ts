import type { Browser } from '@playwright/test';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

let host: Awaited<ReturnType<typeof startModuleBrowser>>;
let browser: Browser;
beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); browser = host.browser; });
afterAll(async () => { await host?.close(); });

it.each([false, true])('matches GEGL correction, preserves alpha and isolates tones (RGBA8=%s)', async fallback => {
  const page = await browser.newPage();
  try {
    await page.goto(host.url);
    const result = await page.evaluate(async fallback => {
      const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }] = await Promise.all([
        (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('./executor')>,
        (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
        (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
        (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      ]);
      const width = 48, height = 16;
      const gl = document.createElement('canvas').getContext('webgl2', { premultipliedAlpha: false, antialias: false });
      if (!gl || (!fallback && !gl.getExtension('EXT_color_buffer_float'))) throw new Error('Required WebGL2 storage unavailable');
      gl.disable(gl.BLEND);
      const formats = { internalFormat: fallback ? gl.RGBA8 : gl.RGBA16F, format: gl.RGBA, type: fallback ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT };
      const pool = new FboPool(gl, formats), quad = new FullscreenQuad(gl), executor = new OpExecutor(gl, formats, pool, quad);
      const source = new Texture(gl, { width, height, ...formats });
      const assert = (condition: boolean, message: string) => { if (!condition) throw new Error(message); };
      const upload = (hidden = 0) => {
        const pixels = new Float32Array(width*height*4);
        for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
          const alpha = y === 0 ? 0 : y < 4 ? 0.5 : 1;
          const rgb = x < width/2 ? [0.025,0.016,0.01] : [0.66,0.74,0.82];
          pixels.set([...(alpha ? rgb : [hidden,0,1-hidden]),alpha], (y*width+x)*4);
        }
        source.uploadPixels(fallback ? Uint8Array.from(pixels, value => Math.round(value*255)) : pixels, gl.RGBA, fallback ? gl.UNSIGNED_BYTE : gl.FLOAT);
      };
      const read = (shadows: number, highlights: number, radius = 0.8) => {
        const output = executor.applyEffects(source, [{ id: 'proof', type: 'shadows-highlights', enabled: true, params: { shadows, highlights, radius } }], width, height);
        try {
          assert(output.texture.internalFormat === formats.internalFormat, 'Wrong native destination');
          output.framebuffer!.bind();
          const pixels = fallback ? new Uint8Array(width*height*4) : new Float32Array(width*height*4);
          gl.readPixels(0, 0, width, height, gl.RGBA, fallback ? gl.UNSIGNED_BYTE : gl.FLOAT, pixels);
          assert(gl.getError() === gl.NO_ERROR, 'WebGL error');
          return Array.from(pixels, value => fallback ? value/255 : value);
        } finally { executor.release(output); }
      };
      // Independent scalar GEGL reference: a constant patch makes the Gaussian mask
      // analytically equal to its source luminance, without borrowing shader helpers.
      const reference = (rgb: number[], shadows: number, highlights: number) => {
        const m = [[.43603515625,.38511657715,.14305114746],[.22248840332,.71690368652,.06060791016],[.013916015625,.097061157227,.713928222656]];
        const white = [.964202880,1,.824905400], k = 24389/27, e = 216/24389;
        const f = (x: number) => x > e ? Math.cbrt(x) : (k*x+16)/116;
        const xyz = m.map((row, i) => row.reduce((sum, v, j) => sum+v*rgb[j],0)/white[i]);
        const fs = xyz.map(f);
        const lab = [(116*fs[1]-16)/100,500*(fs[0]-fs[1])/128,200*(fs[1]-fs[2])/128];
        const mask = 1-lab[0], sign = (x: number) => x < 0 ? -1 : 1;
        for (const [strength, isHighlight] of [[highlights,true],[shadows,false]] as const) {
          if (isHighlight ? mask >= .5 : mask <= .5) continue;
          const weight = Math.min(1, isHighlight ? 1-mask/.5 : (mask-.5)/.5);
          const direction = sign(isHighlight ? -strength : strength);
          const cc = isHighlight ? .5 : .5*direction+.5;
          for (let remaining = 4*strength*strength; remaining>0; remaining--) {
            const t = Math.min(remaining,1)*weight, l = lab[0];
            const r = sign(l)/Math.max(Math.abs(l),.01), u = sign(1-l)/Math.max(Math.abs(1-l),.01);
            const v = (mask-.5)*direction*sign(1-l)+.5;
            lab[0] = l*(1-t)+(l>.5 ? 1-(1-2*(l-.5))*(1-v) : 2*l*v)*t;
            const factor = isHighlight ? lab[0]*r*(1-cc)+(1-lab[0])*u*cc : lab[0]*r*cc+(1-lab[0])*u*(1-cc);
            lab[1] *= 1-t+factor*t; lab[2] *= 1-t+factor*t;
          }
        }
        const fy = (lab[0]*100+16)/116;
        const inv = (x: number) => x*x*x > e ? x*x*x : (116*x-16)/k;
        const out = [inv(fy+lab[1]*128/500)*white[0],(lab[0]*100>8 ? fy**3 : lab[0]*100/k),inv(fy-lab[2]*128/200)*white[2]];
        // Solve the independently assembled matrix with Gauss-Jordan elimination.
        const rows = m.map((row,i) => [...row,out[i]]);
        for (let col=0; col<3; col++) {
          const divisor = rows[col][col]; rows[col] = rows[col].map(v => v/divisor);
          for (let row=0; row<3; row++) if (row!==col) {
            const factor = rows[row][col]; rows[row] = rows[row].map((v,j) => v-factor*rows[col][j]);
          }
        }
        return rows.map(row => row[3]);
      };
      let alphaChecks=0, referenceChecks=0, maxReferenceError=0;
      try {
        upload();
        const identity = read(0,0);
        for (const radius of [0,0.1,1500]) assert(read(0,0,radius).every((v,i) => v===identity[i]), 'Neutral radius changed bytes');
        const cases = [[.5,0],[0,-.5],[.5,-.5],[-.5,0],[0,.5],[1,-1],[-1,1]];
        for (const [s,h] of cases) {
          const actual = read(s,h);
          for (let at=0; at<actual.length; at+=4) {
            assert(actual[at+3]===identity[at+3], `Alpha changed: ${s},${h} at ${at}`); alphaChecks++;
            if (identity[at+3]===0) assert(actual.slice(at,at+4).every((v,j) => v===identity[at+j]), 'Hidden RGB changed');
          }
          for (const x of [10,36]) {
            const at=(10*width+x)*4, base=identity.slice(at,at+3), expected=reference(base,s,h);
            for (let c=0; c<3; c++) {
              const target = fallback ? Math.max(0,Math.min(1,expected[c])) : expected[c];
              const error = Math.abs(actual[at+c]-target); maxReferenceError=Math.max(maxReferenceError,error);
              assert(error < (fallback ? .009 : .003), `Reference mismatch: ${s},${h} x=${x} channel=${c}: ${actual[at+c]} != ${target}`); referenceChecks++;
            }
            if ((x===36 && h===0) || (x===10 && s===0)) assert(actual.slice(at,at+4).every((v,j)=>v===identity[at+j]), 'Inactive tone changed');
            if (x===10 && s!==0) assert((actual[at]-base[0])*s>0, 'Shadow direction reversed or inert');
            if (x===36 && h!==0) assert((actual[at]-base[0])*h>0, 'Highlight direction reversed or inert');
          }
        }
        const beforeHidden = read(.5,-.5,3);
        upload(1);
        const afterHidden = read(.5,-.5,3);
        for (let at=width*4; at<afterHidden.length; at++) assert(beforeHidden[at]===afterHidden[at], 'Transparent neighbor leaked color');
        return { alphaChecks, referenceChecks, maxReferenceError };
      } finally { executor.dispose(); pool.dispose(); quad.destroy(); source.destroy(); }
    }, fallback);
    expect(result.alphaChecks).toBe(5376);
    expect(result.referenceChecks).toBe(42);
    expect(result.maxReferenceError).toBeLessThan(fallback ? .009 : .003);
  } finally { await page.close(); }
}, 120_000);
