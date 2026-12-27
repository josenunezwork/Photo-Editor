import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';

let host: Awaited<ReturnType<typeof startModuleBrowser>>;
beforeAll(async () => {
  host = await startModuleBrowser();
  await inPage('return 0;'); // Loads the engine, which takes a busy computer longer than any test here.
}, 180_000);
afterAll(() => host?.close(), 60_000);

/** A real renderer holding a photo `p`, a second copy `was` of its bits, and a `result` that is another picture. */
async function inPage(body: string): Promise<unknown> {
  const page = await host.browser.newPage();
  await page.goto(host.url);
  return await page.evaluate(async source => {
    const load = (path: string) => (0, eval)(`import(${JSON.stringify(path)})`);
    const [{ Compositor }, policy, layers] = await Promise.all(['/src/engine/Compositor.ts', '/src/engine/gl/glErrorPolicy.ts', '/src/model/Layer.ts'].map(load));
    policy.setGlPerCallErrorChecks(false); // As in the shipped build.
    const r = new Compositor(document.createElement('canvas')), gl = r.gl, w = 60, h = 40;
    const picture = (by: number) => Uint8Array.from({ length: w * h * 4 }, (_, i) => i % 4 === 3 ? 255 : (i * by) % 251);
    r.uploadPixelsToLayer('p', w, h, picture(7));
    r.copyLayerTexture('p', 'was');
    const result = picture(11), box = { x: 0, y: 0, w, h }, photo = layers.createRasterLayer({ id: 'p', name: 'P', width: w, height: h });
    const prepare = (signal?: AbortSignal) => r.prepareLayerExchangeAsync('p', 'before', 'after', w, h, result, box, signal);
    const holds = (id: string, other: string) => r.verifyLayerMatchesBackupBitExact(id, other);
    const shows = (bytes: Uint8Array) => { const { data } = r.readLayerPixelsSrgb(photo); return bytes.every((value, i) => data[i] === value); };
    const left = () => ['before', 'after'].filter(id => r.resources.getTexture(id));
    const settled = () => new Promise(done => { setTimeout(done, 60); });
    const run = new Function('r', 'gl', 'result', 'prepare', 'holds', 'shows', 'left', 'settled', `return (async () => { ${source} })()`);
    return await run(r, gl, result, prepare, holds, shows, left, settled) as unknown;
  }, body).finally(() => page.close());
}

describe('A whole-layer edit by exchange', () => {
  it('puts in what was checked, and Undo and Redo pressed at once give back every bit', async () => {
    expect(await inPage(`
      const unchanged = await prepare();
      const before = [unchanged(), holds('p', 'was')];
      const kept = [r.exchangeLayerPixels('p', 'before'), shows(result), holds('p', 'after'), holds('before', 'was')];
      const undone = [r.restoreLayerForUndo('before', 'p'), holds('p', 'was'), r.restoreLayerForUndo('after', 'p'), holds('p', 'after'),
        r.restoreLayerForUndo('before', 'p'), holds('p', 'was')];
      await settled();
      const later = [holds('before', 'was'), r.restoreLayerForUndo('after', 'p'), shows(result), holds('before', 'was')];
      return { before, kept, undone, later };`)).toEqual({ before: [true, true], kept: [true, true, true, true], undone: [true, true, true, true, true, true], later: [true, true, true, true] });
  });

  it('refuses a photo edited meanwhile, a copy that is not the same to the bit, and a stopped or lost edit, and leaves nothing behind', async () => {
    expect(await inPage(`
      const unchanged = await prepare();
      r.uploadPixelsToLayer('p', 60, 40, result);
      const edited = unchanged();
      r.restoreLayerForUndo('was', 'p');
      for (const id of left()) r.disposeBackupResource(id);
      const copy = r.copyTexture;
      r.copyTexture = function (from, to) { copy.call(this, from, to); gl.bindFramebuffer(gl.FRAMEBUFFER, null); to.uploadSubPixels(9, 9, 1, 1, new Uint16Array([1, 1, 1, 15360]), gl.RGBA, gl.HALF_FLOAT); };
      const spoiled = [await prepare(), left()];
      r.copyTexture = copy;
      const stop = new AbortController(), stopping = prepare(stop.signal);
      stop.abort();
      const stopped = [await stopping, left(), holds('p', 'was')];
      const losing = prepare();
      gl.getExtension('WEBGL_lose_context').loseContext();
      const lost = [await losing, r.exchangeLayerPixels('p', 'was')];
      return { edited, spoiled, stopped, lost };`)).toEqual({ edited: false, spoiled: [null, []], stopped: [null, [], true], lost: [null, false] });
  });

  it('makes a copy again that did not come out right, and has it before the layer changes', async () => {
    expect(await inPage(`
      await prepare();
      r.exchangeLayerPixels('p', 'before');
      const fill = r.blitLazyBackupTiles;
      r.blitLazyBackupTiles = () => { r.blitLazyBackupTiles = fill; };
      r.restoreLayerForUndo('before', 'p');
      await settled();
      const again = [holds('p', 'was'), holds('before', 'was')];
      r.restoreLayerForUndo('after', 'p');
      r.restoreLayerForUndo('before', 'p');
      r.uploadPixelsToLayer('p', 60, 40, result);
      return [...again, shows(result), holds('before', 'was')];`)).toEqual([true, true, true, true]);
  });

  it('a layer set aside for its Redo comes back as it was, and only the last one is held', async () => {
    expect(await inPage(`
      r.copyLayerTexture('p', 'q');
      const textures = r.resources.allocationStats().textures, held = () => r.resources.allocationStats().textures;
      r.disposeLayerResource('p', true);
      const aside = [r.layerResourceAbsent('p'), held() === textures, r.resources.takeBack('q'), r.resources.takeBack('p'), holds('p', 'was'), r.resources.takeBack('p')];
      r.disposeLayerResource('p', true);
      r.disposeLayerResource('q', true);
      const last = [r.resources.takeBack('p'), held() === textures - 1];
      r.resources.letGoOfSetAside('q');
      return { aside, last, after: [r.resources.takeBack('q'), held() === textures - 2, gl.getError()] };`))
      .toEqual({ aside: [true, true, false, true, true, false], last: [false, true], after: [false, true, 0] });
  });
});
