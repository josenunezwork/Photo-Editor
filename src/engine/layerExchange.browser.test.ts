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
    // Every copy that an Undo leaves to be made again once the card is idle, checked and mended.
    const copies: Promise<void>[] = [], exchange = r.layerExchange, makeCopyAgain = exchange.makeCopyAgain;
    exchange.makeCopyAgain = (...given: unknown[]) => { const made = makeCopyAgain.apply(exchange, given); copies.push(made); return made; };
    const settled = () => Promise.all(copies);
    const run = new Function('r', 'gl', 'result', 'prepare', 'holds', 'shows', 'left', 'settled', 'picture', `return (async () => { ${source} })()`);
    return await run(r, gl, result, prepare, holds, shows, left, settled, picture) as unknown;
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

  /** After this Undo `before` has no pixels of its own, and the card is never idle; `unfilled()` says whether it still has none. */
  const UNDONE = `
    await prepare(); r.exchangeLayerPixels('p', 'before'); r.whenGpuIdle = () => new Promise(() => {}); r.restoreLayerForUndo('before', 'p');
    const unfilled = () => !!r.lazyLayerBackups.get('before')?.held, first = unfilled();`;
  /** The graphics card takes no copy from here on, and says so when asked. */
  const FULL = `
    let refusing = true, waiting = false;
    const blit = gl.blitFramebuffer.bind(gl), error = gl.getError.bind(gl);
    gl.blitFramebuffer = (...args) => { if (refusing) waiting = true; else blit(...args); };
    gl.getError = () => { if (!waiting) return error(); waiting = false; return gl.OUT_OF_MEMORY; };
    const attempt = step => { try { return step(); } catch (thrown) { return thrown.constructor.name; } };`;

  it.each([
    ['its local page', `await r.resources.pageLayerResource('before'); await r.resources.hydrateLayerResource('before');`],
    ['the local page of the layer', `for (const id of ['p', 'before']) await r.resources.pageLayerResource(id); for (const id of ['p', 'before']) await r.resources.hydrateLayerResource(id);`],
    ['a duplicate', `r.copyLayerTexture('before', 'other'); if (!holds('other', 'was')) return 'wrong duplicate';`],
    ['a direct look', `r.resources.getTexture('before');`],
    ['a change of the layer', `r.uploadPixelsToLayer('p', 60, 40, result);`],
    ['a brush stroke begun and drawn', `r.beginLazyLayerBackup('p', 'stroke'); r.clearLayer('p', [1, 0, 0, 1]); if (!holds('stroke', 'was')) return 'wrong stroke copy';`],
    ['the end of the layer', `r.disposeLayerResource('p');`],
    ['the end of the layer on a full card', `${FULL} r.disposeLayerResource('p'); refusing = false;`],
  ])('a copy that is still to be filled has its pixels for %s', async (_name, step) => {
    expect(await inPage(`${UNDONE} ${step} return [first, unfilled(), holds('before', 'was')];`)).toEqual([true, false, true]);
  });

  it('a page or checkpoint begun before an Undo is not kept, and one taken right after it restores every picture', async () => {
    expect(await inPage(`
      ${UNDONE}
      const { Compositor } = await import('/src/engine/Compositor.ts');
      const early = r.resources.pageLayerResource('after');
      r.restoreLayerForUndo('after', 'p');
      const stale = await early;
      const cut = r.captureResidentResourceSnapshotAsync(1e8).then(() => 'kept', () => 'dropped');
      r.restoreLayerForUndo('before', 'p');
      const dropped = await cut;
      r.restoreLayerForUndo('after', 'p');
      const snapshot = await r.captureResidentResourceSnapshotAsync(1e8);
      r.restoreLayerForUndo('before', 'p');
      r.restoreResourceSnapshot(snapshot, 1e8);
      const same = [holds('p', 'after'), holds('before', 'was'), shows(result), unfilled()];
      gl.getExtension('WEBGL_lose_context').loseContext();
      const next = new Compositor(document.createElement('canvas'));
      next.restoreResourceSnapshot(snapshot, 1e8);
      const is = (a, b) => next.verifyLayerMatchesBackupBitExact(a, b);
      const fresh = [is('p', 'after'), is('before', 'was'), is('p', 'was'), next.restoreLayerForUndo('before', 'p'), is('p', 'was'), next.restoreLayerForUndo('after', 'p'), is('p', 'after')];
      next.dispose();
      return { stale, dropped, same, fresh };`)).toEqual({ stale: false, dropped: 'dropped', same: [true, true, true, false], fresh: [true, true, false, true, true, true, true] });
  });

  it('ten presses in one go ask the card for nothing, not even a full one, and each shows its picture', async () => {
    expect(await inPage(`
      await prepare(); r.exchangeLayerPixels('p', 'before');
      r.copyLayerTexture('p', 'is');
      const layer = r.resources.getTexture('p').handle;
      ${FULL}
      const pressed = Array.from({ length: 10 }, (_, at) => r.restoreLayerForUndo(at % 2 ? 'after' : 'before', 'p'));
      const asked = waiting;
      // Whatever would overwrite the only good pixels is refused, and the layer stays as it was.
      const refused = [attempt(() => r.uploadPixelsToLayer('p', 60, 40, picture(3))), attempt(() => r.resources.getTexture('after'))];
      await settled();
      refusing = false;
      const after = [holds('p', 'is'), holds('after', 'is'), holds('before', 'was')];
      const back = [r.restoreLayerForUndo('before', 'p'), holds('p', 'was'), r.restoreLayerForUndo('after', 'p'), holds('p', 'is')];
      return { pressed: pressed.every(Boolean), asked, refused, after, back };`))
      .toEqual({ pressed: true, asked: false, refused: ['TextureRefusedError', 'TextureRefusedError'], after: [true, true, true], back: [true, true, true, true] });
  });

  it('a new edit right after an Undo, refused by a full card, is not made in part', async () => {
    expect(await inPage(`
      const idle = r.whenGpuIdle;
      ${UNDONE}
      r.whenGpuIdle = idle;
      const again = await r.prepareLayerExchangeAsync('p', 'before 2', 'after 2', 60, 40, result, { x: 0, y: 0, w: 60, h: 40 });
      r.whenGpuIdle = () => new Promise(() => {});
      r.restoreLayerForUndo('after', 'p'); r.restoreLayerForUndo('before', 'p');
      ${FULL}
      const refused = again();
      refusing = false;
      return [refused, unfilled(), holds('p', 'was'), holds('before', 'was')];`)).toEqual([false, true, true, true]);
  });

  it('holds no more after fifty edits and Undos than before the first', async () => {
    expect(await inPage(`
      const count = () => JSON.stringify([r.resources.allocationStats(), r.creativeNativeAllocationStats().stagingBytes]);
      const round = async (wait) => {
        await prepare(); r.exchangeLayerPixels('p', 'before'); r.restoreLayerForUndo('before', 'p');
        if (wait) await settled();
        for (const id of ['after', 'before']) r.disposeBackupResource(id);
      };
      await round(false);
      const start = count();
      for (let at = 0; at < 50; at += 1) await round(at % 5 === 0);
      return [count() === start, holds('p', 'was'), gl.getError()];`)).toEqual([true, true, 0]);
  });
});
