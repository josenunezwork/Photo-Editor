import type { Browser } from '@playwright/test';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

let host: Awaited<ReturnType<typeof startModuleBrowser>>;
let browser: Browser;
beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); browser = host.browser; }, 60_000);
afterAll(async () => { await host?.close(); }, 60_000);

it.each([false, true])('matches GEGL correction, preserves alpha and isolates tones (RGBA8=%s)', async fallback => {
  const page = await browser.newPage();
  try {
    await page.goto(host.url);
    const result = await page.evaluate(async fallback => {
      const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }, areas, layers, selections] = await Promise.all([
        (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('./executor')>,
        (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
        (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
        (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
        (0, eval)('import("/src/model/AdjustmentArea.ts")') as Promise<typeof import('@/model/AdjustmentArea')>,
        (0, eval)('import("/src/model/Layer.ts")') as Promise<typeof import('@/model/Layer')>,
        (0, eval)('import("/src/model/Selection.ts")') as Promise<typeof import('@/model/Selection')>,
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
      const layer = layers.createRasterLayer({ name: 'Photo', width, height });
      const selection = selections.createSelectionFromMask(width, height, Float32Array.from({ length: width*height }, (_, i) => i%width<12 ? 0 : 1));
      const read = (shadows: number, highlights: number, radius = 0.8, clipped = false) => {
        const stamped = areas.stampAdjustmentArea({ layers: [layer], width, height, selection: clipped ? selection : null }, layer,
          { id: 'proof', type: 'shadows-highlights', enabled: true, params: { shadows, highlights, radius } });
        if (!stamped.ok) throw new Error(stamped.message);
        const output = executor.applyEffects(source, [stamped.node], width, height);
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
        const rawFramebuffer = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, rawFramebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, source.handle, 0);
        const rawPixels = fallback ? new Uint8Array(width*height*4) : new Float32Array(width*height*4);
        gl.readPixels(0,0,width,height,gl.RGBA,fallback ? gl.UNSIGNED_BYTE : gl.FLOAT,rawPixels);
        gl.deleteFramebuffer(rawFramebuffer);
        const neutralNode = { id: 'neutral', type: 'shadows-highlights', enabled: true, params: { shadows: 0, highlights: 0, radius: 0 } } as const;
        assert(executor.applyLayerEffects('bypass', source, [neutralNode], 1) === source, 'Neutral layer allocated an intermediate texture');
        const activeNode = { ...neutralNode, params: { shadows: .5, highlights: -.5, radius: 0 } };
        assert(executor.applyLayerEffects('bypass', source, [activeNode], 1) !== source, 'Active layer was bypassed');
        assert(executor.applyLayerEffects('bypass', source, [neutralNode], 1) === source, 'Reset retained a stale cache texture');
        const identity = read(0,0);
        assert(identity.every((v,i) => v===(fallback ? rawPixels[i]/255 : rawPixels[i])), 'Neutral output differs from source bytes');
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
        const means = (pixels: number[]) => [8,32].map(left => {
          let sum=0, count=0;
          for (let y=6;y<14;y++) for (let x=left;x<left+8;x++) {
            const at=(y*width+x)*4;
            sum += .2126*pixels[at]+.7152*pixels[at+1]+.0722*pixels[at+2]; count++;
          }
          return sum/count;
        });
        const baseMeans=means(identity), shadowMeans=means(read(.5,0)), highlightMeans=means(read(0,-.5));
        assert(shadowMeans[0]>baseMeans[0]+.005 && shadowMeans[1]===baseMeans[1], 'Shadow region mean or bright preservation failed');
        assert(highlightMeans[1]<baseMeans[1]-.02 && highlightMeans[0]===baseMeans[0], 'Highlight region mean or dark preservation failed');
        const clipped=read(.5,-.5,.8,true), full=read(.5,-.5);
        for (let at=width*4;at<clipped.length;at+=4) {
          const expected=(at/4)%width<12 ? identity : full;
          assert(clipped.slice(at,at+4).every((v,j)=>v===expected[at+j]), 'Selection boundary changed unselected pixels');
        }
        const strongest=read(1,-1);
        assert(read(9,-9).every((v,i)=>v===strongest[i]), 'Strength clamp failed');
        for (const radius of [0,.1,1500]) {
          const pixels=read(.5,-.5,radius);
          assert(pixels.every(Number.isFinite), 'Radius produced non-finite output');
          for (let i=3;i<pixels.length;i+=4) assert(pixels[i]===identity[i], 'Radius changed alpha');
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

it('brings light above white down to white: a brighter spot never ends darker than a less bright one beside it', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(host.url);
    const results = await page.evaluate(async () => {
      const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }] = await Promise.all([
        (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('./executor')>,
        (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
        (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
        (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
      ]);
      const gl = document.createElement('canvas').getContext('webgl2', { premultipliedAlpha: false, antialias: false });
      if (!gl?.getExtension('EXT_color_buffer_float')) throw new Error('Required WebGL2 storage unavailable');
      gl.disable(gl.BLEND);
      const formats = { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
      const pool = new FboPool(gl, formats), quad = new FullscreenQuad(gl), executor = new OpExecutor(gl, formats, pool, quad);
      // Even ground with a row of small spots, each a little brighter than the last: all have the same surroundings.
      const width = 240, height = 80, spots = 12;
      return [1.2, 2, 6].flatMap(ground => [-0.3, -0.8, -1, 0.5].map(highlights => {
        const pixels = new Float32Array(width * height * 4);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const isSpot = y >= 38 && y < 42 && x % 20 >= 8 && x % 20 < 12;
          const light = isSpot ? ground * (0.6 + 0.08 * Math.floor(x / 20)) : ground;
          pixels.set([light, light, light, 1], (y * width + x) * 4);
        }
        const source = new Texture(gl, { width, height, ...formats });
        source.uploadPixels(pixels, gl.RGBA, gl.FLOAT);
        const node = { id: 'n', type: 'shadows-highlights', enabled: true, opacity: 1, params: { shadows: 0, highlights, radius: 20 } } as const;
        const output = executor.applyEffects(source, [node], width, height);
        output.framebuffer!.bind();
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, pixels);
        executor.release(output);
        source.destroy();
        const green = (x: number, y: number) => pixels[(y * width + x) * 4 + 1]!;
        return { ground, highlights, field: green(120, 5), spots: Array.from({ length: spots }, (_, i) => green(i * 20 + 10, 40)) };
      }));
    });
    for (const { ground, highlights, field, spots } of results) {
      const at = `ground ${String(ground)}, highlights ${String(highlights)}`;
      expect(field, at).toBeGreaterThan(0.99);
      if (highlights <= -0.8) expect(field, at).toBeLessThan(1.01);
      for (let i = 1; i < spots.length; i++) expect(spots[i]!, `${at}, spot ${String(i)}`).toBeGreaterThanOrEqual(spots[i - 1]! - 0.002);
      if (highlights <= -0.8) expect(spots[0]!, `${at}: detail`).toBeLessThan(0.9);
    }
  } finally { await page.close(); }
}, 60_000);

it('reads the area that stops at edges as the CPU paths do, for a whole picture and for a window of it', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(host.url);
    const worst = await page.evaluate(async () => {
      const [{ OpExecutor }, { FboPool }, { FullscreenQuad }, { Texture }, { areaGrid }, { areaLevels, areaLuminanceAt }, { areaLuminancePasses, areaWindow }] = await Promise.all([
        (0, eval)('import("/src/engine/ops/executor.ts")') as Promise<typeof import('./executor')>,
        (0, eval)('import("/src/engine/gl/fboPool.ts")') as Promise<typeof import('@/engine/gl/fboPool')>,
        (0, eval)('import("/src/engine/gl/quad.ts")') as Promise<typeof import('@/engine/gl/quad')>,
        (0, eval)('import("/src/engine/gl/texture.ts")') as Promise<typeof import('@/engine/gl/texture')>,
        (0, eval)('import("/src/engine/ops/areaLightness.ts")') as Promise<typeof import('./areaLightness')>,
        (0, eval)('import("/src/engine/ops/areaLevels.ts")') as Promise<typeof import('./areaLevels')>,
        (0, eval)('import("/src/engine/ops/areaLightnessPasses.ts")') as Promise<typeof import('./areaLightnessPasses')>,
      ]);
      const gl = document.createElement('canvas').getContext('webgl2', { premultipliedAlpha: false, antialias: false });
      if (!gl?.getExtension('EXT_color_buffer_float')) throw new Error('Required WebGL2 storage unavailable');
      gl.disable(gl.BLEND);
      const formats = { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
      const pool = new FboPool(gl, formats), quad = new FullscreenQuad(gl), executor = new OpExecutor(gl, formats, pool, quad);
      const tools = (executor as unknown as { passTools: (w: number, h: number) => import('./guidedPasses').PassTools });
      const fullWidth = 240, fullHeight = 160;
      // A textured dark wall with a bright window, and a clear corner.
      const light = (x: number, y: number) => (x >= 80 && x < 160 && y >= 50 && y < 110 ? 0.9 : 0.03 + 0.01 * ((x * 7 + y * 13) % 5));
      const covers = (x: number, y: number) => (x + y < 60 ? 0 : 1);
      return [[0, 0, fullWidth, fullHeight], [51, 37, 120, 90]].map(([left, top, width, height]) => {
        const pixels = new Float32Array(width * height * 4);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const value = light(left + x, top + y);
          pixels.set([value, value, value, covers(left + x, top + y)], ((height - 1 - y) * width + x) * 4);
        }
        const source = new Texture(gl, { width, height, ...formats });
        source.uploadPixels(pixels, gl.RGBA, gl.FLOAT);
        const grid = areaGrid(8, width, height, areaWindow({ glOriginX: left, glOriginY: fullHeight - top - height, fullWidth, fullHeight }, height))!;
        const levels = areaLevels(grid, width, height, (y, luminance, coverage) => {
          for (let x = 0; x < width; x++) { luminance[x] = light(left + x, top + y); coverage[x] = covers(left + x, top + y); }
        });
        const drawn = areaLuminancePasses((w, h) => tools.passTools(w, h), source, grid);
        drawn.bind();
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, pixels);
        pool.release(drawn);
        source.destroy();
        let most = 0;
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const expected = areaLuminanceAt(levels, x, y, light(left + x, top + y));
          if (covers(left + x, top + y)) most = Math.max(most, Math.abs(pixels[((height - 1 - y) * width + x) * 4] / expected - 1));
        }
        return most;
      });
    });
    for (const share of worst) expect(share).toBeLessThan(0.02);
  } finally { await page.close(); }
}, 60_000);

it.each([false, true])('keeps a neutral node byte-exact through the compositor and cache reset (RGBA8=%s)', async fallback => {
  const page = await browser.newPage();
  try {
    await page.goto(host.url);
    const result = await page.evaluate(async fallback => {
      const [{ Compositor }, { createDocument }, { createRasterLayer }] = await Promise.all([
        (0, eval)('import("/src/engine/Compositor.ts")') as Promise<typeof import('@/engine/Compositor')>,
        (0, eval)('import("/src/model/Document.ts")') as Promise<typeof import('@/model/Document')>,
        (0, eval)('import("/src/model/Layer.ts")') as Promise<typeof import('@/model/Layer')>,
      ]);
      const canvas = document.createElement('canvas');
      canvas.width=48; canvas.height=16;
      const gl=canvas.getContext('webgl2', { premultipliedAlpha: false, antialias: false });
      if (!gl) throw new Error('WebGL2 unavailable');
      const getExtension=gl.getExtension.bind(gl);
      if (fallback) gl.getExtension=name=>name==='EXT_color_buffer_float' ? null : getExtension(name);
      const renderer=new Compositor(canvas);
      try {
        const layer=createRasterLayer({ id:'photo', name:'Photo', width:48, height:16 });
        const document=createDocument({ id:'neutral-proof', name:'Neutral Proof', width:48, height:16, layers:[layer] });
        const pixels=Uint8Array.from({length:48*16*4},(_,i)=>i%4===3 ? 255 : (i*31)%256);
        renderer.uploadPixelsToLayer(layer.id,48,16,pixels);
        const before=renderer.readCompositePixelsSrgb(document).data;
        const neutral={ id:'local-tones', type:'shadows-highlights', enabled:true, params:{shadows:0,highlights:0,radius:0} } as const;
        const adjusted={...document,revision:document.revision+1,layers:[{...layer,effects:[neutral]}]};
        const identity=renderer.readCompositePixelsSrgb(adjusted).data;
        const active={...adjusted,revision:adjusted.revision+1,layers:[{...layer,effects:[{...neutral,params:{shadows:.5,highlights:-.5,radius:0}}]}]};
        const changed=renderer.readCompositePixelsSrgb(active).data;
        const reset=renderer.readCompositePixelsSrgb({...adjusted,revision:active.revision+1}).data;
        return {
          identityExact:before.every((v,i)=>v===identity[i]),
          resetExact:before.every((v,i)=>v===reset[i]),
          activeChanges:before.some((v,i)=>v!==changed[i]),
          glError:gl.getError(),
        };
      } finally { renderer.dispose(); }
    },fallback);
    expect(result).toEqual({identityExact:true,resetExact:true,activeChanges:true,glError:0});
  } finally { await page.close(); }
}, 120_000);
