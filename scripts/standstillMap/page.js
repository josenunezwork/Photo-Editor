// Runs in the app's page before the app does (see map.mjs): a heartbeat that notes every hole in which the window could not
// answer, a clock on each graphics call that can make the page wait, and hands for running commands.
(() => {
  const map = window.__standstill = { gaps: [], calls: [], startedAt: 0 };
  const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

  const WAITING = ['checkFramebufferStatus', 'readPixels', 'getBufferSubData', 'getError', 'getParameter', 'finish', 'clientWaitSync',
    'getProgramParameter', 'texImage2D', 'texSubImage2D', 'bufferData'];
  for (const name of WAITING) {
    const call = WebGL2RenderingContext.prototype[name];
    WebGL2RenderingContext.prototype[name] = function timed(...args) {
      const at = performance.now(), result = call.apply(this, args), ms = performance.now() - at;
      if (ms > 1 && map.calls.length < 5000) map.calls.push([name, at, ms]);
      return result;
    };
  }

  let last = performance.now();
  const { port1, port2 } = new MessageChannel();
  const beat = () => { const now = performance.now(); if (now - last > 30) map.gaps.push([last, now - last]); last = now; };
  port1.onmessage = () => { beat(); setTimeout(() => { beat(); port2.postMessage(0); }, 4); };
  port2.postMessage(0);

  map.start = () => { map.gaps.length = 0; map.calls.length = 0; map.startedAt = performance.now(); };
  /** The longest standstill since start(), what the graphics card kept it waiting for, and when the last thing happened. */
  map.read = () => {
    const gaps = map.gaps.filter(([at, ms]) => at + ms > map.startedAt), longest = gaps.toSorted((a, b) => b[1] - a[1])[0], waited = {};
    for (const [name, at, ms] of map.calls) if (longest && at >= longest[0] - 1 && at < longest[0] + longest[1]) waited[name] = Math.round((waited[name] ?? 0) + ms);
    const drawnAt = (window.__gimpshopDriver.pending().draws?.lastAt ?? 0) - map.startedAt;
    return { longest: Math.round(longest?.[1] ?? 0), done: Math.round(Math.max(0, drawnAt, ...gaps.map(([at, ms]) => at + ms - map.startedAt))), waited };
  };
  /** Resolves when nothing was in flight, drawn or standing for `quiet` ms; 'busy' after `limit` ms. */
  map.settled = async (quiet, limit) => {
    for (const from = performance.now(); ;) {
      await wait(30);
      const now = performance.now(), { jobs, draws } = window.__gimpshopDriver.pending(), gap = map.gaps.at(-1);
      if (now - from > quiet && !jobs?.length && now - (draws?.lastAt ?? 0) > quiet && (!gap || now - gap[0] - gap[1] > quiet)) return 'settled';
      if (now - from > limit) return 'busy';
    }
  };

  /** The editor's store, taken from the scripts the page has loaded already: importing one again gives the same module. */
  map.findStore = async () => {
    const scripts = performance.getEntriesByType('resource').map(({ name }) => name).filter((name) => name.startsWith(location.origin) && /\.js$/.test(name));
    for (const url of new Set([...scripts, ...[...document.querySelectorAll('script[src],link[rel=modulepreload]')].map((tag) => tag.src || tag.href)])) {
      const module = await import(url).catch(() => ({}));
      for (const value of Object.values(module)) {
        const state = typeof value === 'function' && typeof value.getState === 'function' ? value.getState() : null;
        if (state && 'document' in state && 'history' in state && 'viewport' in state) { map.store = value; return; }
      }
    }
    throw new Error('The editor store was not found.');
  };
  /** The registry of commands, found where React hands it down. */
  const registry = () => {
    const root = document.getElementById('root'), open = [root[Object.keys(root).find((key) => key.startsWith('__reactContainer'))]];
    while (open.length > 0) {
      const fiber = open.pop(), value = fiber?.memoizedProps?.value;
      if (value && typeof value === 'object' && 'registerCommands' in value) return value;
      if (fiber?.sibling) open.push(fiber.sibling);
      if (fiber?.child) open.push(fiber.child);
    }
    throw new Error('The command registry was not found.');
  };
  map.commands = () => { map.registry ??= registry(); return map.registry.getCommands(); };
  map.list = () => map.commands().map(({ id, enabled, group, automation }) => ({ id, enabled, group, effect: automation?.sideEffect, input: !!automation?.requiresInput }));
  map.run = async (id) => {
    const result = map.commands().find((command) => command.id === id).run();
    if (typeof result?.then === 'function') await Promise.race([result, wait(15_000)]);
  };
  map.dialogs = () => [...document.querySelectorAll('[role=dialog],[role=alertdialog],dialog[open]')]
    .filter((dialog) => dialog.getClientRects().length > 0 && getComputedStyle(dialog).visibility !== 'hidden')
    .map((dialog) => [...dialog.querySelectorAll('button')].filter((button) => button.getClientRects().length > 0)
      .map((button) => ({ name: button.textContent.trim() || button.getAttribute('aria-label') || '?', off: button.disabled || button.getAttribute('aria-disabled') === 'true' })));
  map.state = () => {
    const { document: open, history, activeTool, quickMaskActive, effectDraft, opacityDraft } = map.store.getState();
    return { undo: history.undoStack.length, layers: open.layers.map((layer) => layer.id).join(), size: `${open.width}x${open.height}`, selection: open.selection?.id,
      active: open.activeLayerId, tool: activeTool, quickMask: !!quickMaskActive, draft: !!(effectDraft || opacityDraft) };
  };

  // For comparing two builds: one number for the shown photo at its own size and one for everything the document holds.
  const mix = (hash, value) => Math.imul(hash ^ value, 16777619) >>> 0;
  const VOLATILE = new Set(['id', 'revision', 'updatedAt', 'modifiedAt', 'lastEditedAt', 'thumbnail', 'thumbnailUrl', 'contentRevision', 'pixelRevision']);
  const digest = (value, seen, hash = 2166136261) => {
    if (value === null || typeof value !== 'object') { for (const letter of `${typeof value}${String(value)}`) hash = mix(hash, letter.charCodeAt(0)); return hash; }
    if (seen.has(value)) return hash;
    seen.add(value);
    if (ArrayBuffer.isView(value)) { for (const byte of new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) hash = mix(hash, byte); return hash; }
    for (const [key, item] of value instanceof Map ? value : Object.entries(value)) {
      if (VOLATILE.has(key) || /Id$|Ids$/.test(key) || item === undefined || typeof item === 'function') continue;
      hash = digest(item, seen, digest(key, seen, hash));
    }
    return hash;
  };
  map.picture = (edge) => {
    const { document: open } = map.store.getState(), shown = window.__gimpshopDriver.photoPixels(edge);
    return { shown: shown && digest(shown.rgba, new Set()).toString(16), layers: open.layers.map((layer) => digest(layer, new Set()).toString(16)).join() };
  };

  const layers = () => map.store.getState().document.layers.length;
  const command = async (id) => { await map.run(id); await map.settled(150, 15_000); };
  const copy = async () => {
    // Refused until the photo is there in full size.
    for (let turn = 0, before = layers(); turn < 60 && layers() === before; turn += 1) { await command('editor.layer.duplicate-layer'); await wait(100); }
  };
  const select = async () => {
    const { width, height } = map.store.getState().document, data = new Float32Array(width * height);
    const bounds = { x: Math.round(width * 0.2), y: Math.round(height * 0.2), w: Math.round(width * 0.5), h: Math.round(height * 0.6) };
    for (let y = bounds.y; y < bounds.y + bounds.h; y += 1) data.fill(1, y * width + bounds.x, y * width + bounds.x + bounds.w);
    map.store.getState().setSelectionDirect({ id: `selection-${Math.random()}`, width, height, data, bounds, feather: 0 }, 'Selection');
    await wait(80);
  };
  /** Five layers each, and what some commands need besides. */
  map.situations = {
    selection: async () => { for (let i = 0; i < 4; i += 1) await copy(); await command('editor.image.exposure'); await select(); },
    text: async () => { for (let i = 0; i < 3; i += 1) await copy(); map.store.getState().addTextLayer({ x: 800, y: 800 }); await wait(150); await select(); },
    mask: async () => { for (let i = 0; i < 4; i += 1) await copy(); await select(); await command('editor.layer.add-mask-from-selection'); },
    several: async () => { for (let i = 0; i < 4; i += 1) await copy(); const ids = map.store.getState().document.layers.slice(-2).map((layer) => layer.id); map.store.getState().setLayerSelection(ids, ids[1]); await wait(80); },
    group: async () => { for (let i = 0; i < 4; i += 1) await copy(); map.store.getState().groupActiveLayer(); await wait(100); },
    smart: async () => { for (let i = 0; i < 4; i += 1) await copy(); await command('editor.layer.convert-to-smart-object'); },
  };
})();
