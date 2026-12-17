// Drives Ask in a real page, and reads what the app holds: one `AskPage` is one open photo.
// Waits always depend on what the page shows, never on a fixed time.
/* global __laneCheck */
import { renameSync } from 'node:fs';
import { refuseHeldOut } from './app.mjs';
import { photo } from './photos.mjs';

const BAR = 'section[aria-label="Draft on your photo"]';
/** Rule 2: nothing may stay busy longer than this. Generous, because the machine may be. */
export const SETTLE_LIMIT_MS = 25_000;
const SLACK_MS = 4_000;

/** Runs in the page before the app. Everything the checker reads goes through `__laneCheck`. */
function installReaders(barSelector) {
  for (const name of ['showDirectoryPicker', 'showOpenFilePicker', 'showSaveFilePicker']) delete window[name];
  const lane = globalThis.__laneCheck ??= {};
  const shots = lane.shots = [];
  const visible = (node) => node.checkVisibility();
  lane.look = () => {
    const bar = document.querySelector(barSelector), state = lane.store?.getState(), doc = state?.document;
    const buttons = [...document.querySelectorAll('button')].filter(visible);
    const keep = bar && [...bar.querySelectorAll('button')].find((node) => /^Keep/.test(node.textContent.trim()));
    const texts = (selector) => [...document.querySelectorAll(selector)].map((node) => node.textContent.trim()).filter(Boolean);
    // The conversation's last answer; a refusal may only be said in a status line, where an old "Undid …" can linger.
    const said = [...texts('[role="status"]:not([data-state])').sort((a, b) => Number(/^Undid|^Redid/.test(b)) - Number(/^Undid|^Redid/.test(a))), ...texts('[data-ask-reply]')];
    const status = bar?.querySelector('[data-ask-draft-status]');
    return {
      open: !!doc, bar: !!bar, status: status?.textContent ?? '',
      keepReady: !!keep && !keep.disabled && keep.getAttribute('aria-disabled') !== 'true',
      busy: buttons.some((node) => node.textContent.trim() === 'Stop') || /^Working on your draft/.test(said.at(-1) ?? '') || /^(Checking|Keeping)…/.test(status?.textContent ?? ''),
      reply: said.at(-1) ?? '', kept: said.some((text) => /^Kept|was kept/.test(text)), requests: document.querySelectorAll('[data-ask-request-options] li').length, left: document.querySelector('textarea')?.value ?? '', dirty: state?.dirty ?? false,
      depth: state?.history.undoStack.length ?? 0, redo: state?.history.redoStack.length ?? 0,
      step: state?.history.undoStack.at(-1)?.label ?? '', revision: doc?.revision, w: doc?.width, h: doc?.height,
      layers: doc?.layers.map((layer) => `${layer.type}${layer.hasMask ? '+mask' : ''}${layer.opacity === 1 ? '' : `@${layer.opacity}`}[${layer.effects.map((effect) => effect.type).join(',')}]`) ?? [],
      draft: bar && lane.draft ? lane.draft.graph.operations : [],
    };
  };
  /** Waits until the page is not busy and has stopped changing; false when it never does. */
  lane.settle = async (quietMs, limitMs) => {
    const end = performance.now() + limitMs;
    let last = '', since = performance.now();
    for (;;) {
      const look = lane.look(), key = JSON.stringify(look), now = performance.now();
      if (look.busy || key !== last) { last = key; since = now; }
      if (now - since >= quietMs) return true;
      if (now > end) return false;
      await new Promise((done) => setTimeout(done, 30));
    }
  };
  const digest = async (bytes) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].slice(0, 6).map((v) => v.toString(16).padStart(2, '0')).join('');
  /** The kept photo's pixels and every mask, never the draft's. Bytes stay in the page; the id names them. */
  lane.shoot = async () => {
    const doc = lane.store.getState().document, whole = lane.renderer.readCompositePixelsSrgb({ ...doc, selection: null });
    const masks = doc.layers.filter((layer) => layer.hasMask).map((layer) => lane.renderer.readMaskPixelsSrgb(layer)?.data ?? null);
    shots.push({ w: doc.width, h: doc.height, data: whole.data, masks });
    return { id: shots.length - 1, w: doc.width, h: doc.height, pixels: await digest(whole.data), masks: (await Promise.all(masks.map((mask) => (mask ? digest(mask) : 'missing')))).join('+') };
  };
  /**
   * The draft as a person sees it: what lies inside the crop frame Ask draws over it, or the whole draft when Ask draws
   * no frame. Read from the page, never from the draft's operations, so a draft that is already cropped is not cut again.
   */
  lane.shootDraft = () => {
    const doc = lane.draft.document, frame = [...document.querySelectorAll('[data-ask-crop-frame]')].find(visible);
    const whole = lane.renderer.readCompositePixelsSrgb({ ...doc, selection: null });
    const at = (name, limit) => Math.min(limit, Math.max(0, Math.round(Number(frame.dataset[name]))));
    const x = frame ? at('askCropX', doc.width - 1) : 0, y = frame ? at('askCropY', doc.height - 1) : 0;
    const box = { x, y, width: frame ? at('askCropW', doc.width - x) : doc.width, height: frame ? at('askCropH', doc.height - y) : doc.height };
    const data = new Uint8Array(box.width * box.height * 4);
    for (let row = 0; row < box.height; row++) data.set(whole.data.subarray(((box.y + row) * doc.width + box.x) * 4, ((box.y + row) * doc.width + box.x + box.width) * 4), row * box.width * 4);
    shots.push({ w: box.width, h: box.height, data, masks: [], framed: !!frame });
    return shots.length - 1;
  };
  /** The share of a box's pixels that changed by more than 2/255 in a colour between two shots of one size. */
  lane.changed = (a, b, box) => {
    const [x, y] = [shots[a], shots[b]];
    if (x.w !== y.w || x.h !== y.h) return null;
    let changed = 0;
    for (let row = box.y; row < box.y + box.h; row++) for (let column = box.x; column < box.x + box.w; column++) {
      const at = (row * x.w + column) * 4;
      if (Math.max(Math.abs(x.data[at] - y.data[at]), Math.abs(x.data[at + 1] - y.data[at + 1]), Math.abs(x.data[at + 2] - y.data[at + 2])) > 2) changed++;
    }
    return changed / (box.w * box.h);
  };
  /** The most any pixel became more or less see-through. */
  lane.alpha = (a, b) => {
    const [x, y] = [shots[a], shots[b]];
    let most = x.w === y.w && x.h === y.h ? 0 : 255;
    for (let i = 3; most < 255 && i < x.data.length; i += 4) most = Math.max(most, Math.abs(x.data[i] - y.data[i]));
    return most;
  };
  /** The darkest channel near the corners of a shot, and that colour: on a white background it stays 255. */
  lane.corners = (id) => {
    const s = shots[id];
    let min = 255, rgb = [255, 255, 255];
    for (const [left, top] of [[4, 4], [s.w - 9, 4], [4, s.h - 9], [s.w - 9, s.h - 9]]) {
      for (let y = top; y < top + 5; y++) for (let x = left; x < left + 5; x++) {
        const at = (y * s.w + x) * 4, low = Math.min(s.data[at], s.data[at + 1], s.data[at + 2]);
        if (low < min) { min = low; rgb = [s.data[at], s.data[at + 1], s.data[at + 2]]; }
      }
    }
    return { min, rgb };
  };
  lane.compare = (a, b) => {
    let x = shots[a];
    const y = shots[b];
    // Two shapes are two framings: `size` says so, and a check that needs the same picture reports it. The same shape at
    // another size (a turned photo fills its frame; the kept one is smaller) is compared at the second shot's size.
    if (x.w !== y.w || x.h !== y.h) {
      if (Math.abs(x.w / x.h - y.w / y.h) >= 0.01) return { size: `${x.w}x${x.h} and ${y.w}x${y.h}`, most: 255, mean: 255, masks: 255, far: 1 };
      const data = new Uint8Array(y.data.length), at = (column, row, channel) => x.data[(Math.min(x.h - 1, row) * x.w + Math.min(x.w - 1, column)) * 4 + channel];
      for (let i = 0; i < data.length; i++) {
        const u = Math.max(0, ((i >> 2) % y.w + 0.5) * x.w / y.w - 0.5), v = Math.max(0, (Math.floor((i >> 2) / y.w) + 0.5) * x.h / y.h - 0.5), c = Math.floor(u), r = Math.floor(v);
        data[i] = (at(c, r, i & 3) * (1 - u + c) + at(c + 1, r, i & 3) * (u - c)) * (1 - v + r) + (at(c, r + 1, i & 3) * (1 - u + c) + at(c + 1, r + 1, i & 3) * (u - c)) * (v - r);
      }
      x = { ...x, w: y.w, h: y.h, data };
    }
    // `far`: the share of pixels more than 32/255 off in a colour, which a look shown in another place leaves.
    let most = 0, sum = 0, far = 0, masks = x.masks.length === y.masks.length ? 0 : 255;
    for (let i = 0; i < x.data.length; i += 4) {
      let off = 0;
      for (let k = 0; k < 4; k++) { const d = Math.abs(x.data[i + k] - y.data[i + k]); sum += d; if (d > most) most = d; if (k < 3 && d > off) off = d; }
      if (off > 32) far++;
    }
    for (let k = 0; k < x.masks.length && masks < 255; k++) {
      const p = x.masks[k], q = y.masks[k];
      if (!p || !q || p.length !== q.length) masks = p === q ? masks : 255;
      else for (let i = 0; i < p.length; i++) masks = Math.max(masks, Math.abs(p[i] - q[i]));
    }
    return { most, mean: sum / x.data.length, masks, far: far / (x.data.length / 4) };
  };
  const pack = async (bytes) => bytes && new Promise((done) => { const reader = new FileReader(); reader.onload = () => done(reader.result.slice(reader.result.indexOf(',') + 1)); reader.readAsDataURL(new Blob([bytes])); });
  const unpack = (text) => text && Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  lane.give = async (id) => { const s = shots[id]; return { w: s.w, h: s.h, data: await pack(s.data), masks: await Promise.all(s.masks.map(pack)) }; };
  lane.take = (s) => shots.push({ w: s.w, h: s.h, data: unpack(s.data), masks: s.masks.map(unpack) }) - 1;
}

export class AskPage {
  errors = [];

  static async open(browser, url, { photoName, file } = {}) {
    const self = new AskPage();
    self.browser = browser; self.url = url;
    self.context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', acceptDownloads: true });
    try {
      await self.start({ photoName, file });
    } catch (error) {
      const why = self.errors[0] ?? String(error.message).split('\n')[0];
      await self.close();
      throw new Error(`the app did not open the photo: ${why}`);
    }
    return self;
  }

  async start({ photoName, file }) {
    await this.context.addInitScript(installReaders, BAR);
    // Nothing leaves this machine: no model, no provider, no other port.
    await this.context.route('**/*', (route) => (route.request().url().startsWith(this.url) || /^(blob|data):/u.test(route.request().url()) ? route.continue() : route.abort()));
    const page = this.page = await this.context.newPage();
    page.setDefaultTimeout(SETTLE_LIMIT_MS);
    page.on('pageerror', (error) => this.errors.push(String(error.message).split('\n')[0].slice(0, 200)));
    page.on('dialog', (dialog) => void dialog.accept().catch(() => undefined));
    await page.goto(this.url);
    await page.locator('input[type="file"]').first().setInputFiles(file ? refuseHeldOut(file) : { name: 'photo.png', mimeType: 'image/png', buffer: photo(photoName) });
    await this.ready();
    if (photoName === 'masked') await this.addMask();
  }

  async ready() {
    await this.page.waitForFunction(() => globalThis.__laneCheck.renderer && globalThis.__laneCheck.look().open);
    if (!(await this.page.locator('textarea').first().isVisible().catch(() => false))) {
      const ask = this.page.getByRole('button', { name: 'Open Ask' }).first();
      await Promise.race([this.page.locator('textarea').first().waitFor(), ask.waitFor()]);
      if (!(await this.page.locator('textarea').first().isVisible())) await ask.click();
    }
    await this.page.locator('textarea').first().waitFor();
    await this.settle(400);
  }

  /**
   * A masked layer, as Ask itself makes one (a look on the product only), then a reload so History starts empty. Black
   * and white moves the product by up to about 70/255, so a draft that shows it in another place is plain to see.
   * `Mask add` makes one by hand instead. `Mask paint` then hides part of it: Ask drafts looks, crops and turns on that photo and refuses the rest.
   */
  async addMask() {
    await this.send('make it black and white');
    await this.settle();
    await this.press(/^Keep/u);
    await this.settle();
    await this.autosave();
    if (!(await this.reload((await this.shoot()).id))) throw new Error('The masked photo could not be prepared.');
    if (!(await this.look()).layers.some((layer) => layer.includes('+mask'))) throw new Error('The masked photo has no mask.');
  }

  look() { return this.page.evaluate(() => __laneCheck.look()); }
  settle(quiet = 350, limit = SETTLE_LIMIT_MS) { return this.page.evaluate(([a, b]) => __laneCheck.settle(a, b), [quiet, limit]); }
  shoot() { return this.page.evaluate(() => __laneCheck.shoot()); }
  shootDraft() { return this.page.evaluate(() => (__laneCheck.draft ? __laneCheck.shootDraft() : null)); }
  compare(a, b) { return this.page.evaluate(([x, y]) => __laneCheck.compare(x, y), [a, b]); }
  alpha(a, b) { return this.page.evaluate(([x, y]) => __laneCheck.alpha(x, y), [a, b]); }
  corners(id) { return this.page.evaluate((x) => __laneCheck.corners(x), id); }
  changed(a, b, box) { return this.page.evaluate(([x, y, z]) => __laneCheck.changed(x, y, z), [a, b, box]); }
  wait(test, arg, limit = SLACK_MS) { return this.page.waitForFunction(test, arg, { timeout: limit, polling: 30 }).then(() => true, () => false); }

  /** Types a request and sends it: 'sent', 'ignored' (not even refused), or 'locked' (Ask takes no request at all). */
  async send(words) {
    // After an edit made by hand Ask waits for this click; a person would give it.
    const go = this.page.getByRole('button', { name: 'Continue From This Photo' }).first();
    if (await go.isVisible()) {
      if (!(await go.click({ timeout: SLACK_MS }).then(() => true, () => false))) return 'locked';
      await this.settle();
    }
    const box = this.page.locator('textarea').first(), before = await this.look();
    for (let attempt = 0; attempt < 3; attempt++) {
      await box.click();
      await box.fill(words);
      await this.page.keyboard.press('Enter');
      const answered = await this.wait((last) => {
        const look = __laneCheck.look();
        return look.busy || look.requests > last.requests || look.reply !== last.reply || JSON.stringify(look.draft) !== JSON.stringify(last.draft);
      }, before, 2_500);
      if (answered) return 'sent';
    }
    // The same refusal twice in a row changes nothing on the page, and leaves the words in the box.
    return (await this.look()).left === words && before.reply !== '' ? 'sent' : 'ignored';
  }

  button(name) { return this.page.locator(`${BAR} button`).filter({ hasText: name }).first(); }
  async press(name) { return this.button(name).click({ timeout: SLACK_MS }).then(() => true, () => false); }
  async key(key) {
    await this.page.evaluate(() => document.getElementById('canvas-workspace').focus());
    await this.page.keyboard.press(key);
  }

  /** Clicks Keep and, `ms` later, changes the photo's opacity. Returns the new opacity, or null when the app refused the change. */
  keepWhile(ms) {
    return this.page.evaluate(([selector, wait]) => new Promise((done) => {
      const change = () => {
        const store = __laneCheck.store.getState(), layer = store.document.layers[0], next = layer.opacity === 0.5 ? 0.7 : 0.5;
        // The editor locks the photo while it rewrites masks, and says so by throwing.
        try { store.setLayerOpacity(layer.id, next); } catch { done(null); return; }
        done(__laneCheck.store.getState().document.layers.some((entry) => entry.id === layer.id && entry.opacity === next) ? next : null);
      };
      [...document.querySelectorAll(`${selector} button`)].find((node) => /^Keep/.test(node.textContent.trim())).click();
      if (wait === 0) change(); else setTimeout(change, wait);
    }), [BAR, ms]);
  }

  /** An ordinary edit, through the action its menu item calls. Returns why it cannot be done, or nothing. Mask steps are for the photo's own mask. */
  edit(kind, value) {
    return this.page.evaluate(([what, amount]) => {
      const store = __laneCheck.store.getState(), { width, height, layers } = store.document;
      const photo = layers[0], masked = photo.hasMask ? photo : layers.find((layer) => layer.hasMask);
      if (what === 'Mask add' && photo.hasMask) return 'the photo already has a mask; use another mask step, or take this one out';
      if (what.startsWith('Mask') && what !== 'Mask add' && !masked) return 'nothing here has a mask; put "Mask add" before it';
      if (what === 'Mask add') { store.setActiveLayer(layers[0].id); store.addLayerMask('white'); }
      if (what === 'Mask off') store.toggleLayerMaskEnabled(masked.id);
      if (what === 'Mask invert') store.setLayerMaskProperties(masked.id, { inverted: !masked.maskProperties?.inverted });
      if (what === 'Mask feather') store.setLayerMaskProperties(masked.id, { feather: amount });
      if (what === 'Mask density') store.setLayerMaskProperties(masked.id, { density: amount / 100 });
      if (what === 'Opacity') store.setLayerOpacity(layers[0].id, amount / 100);
      if (what === 'Rotate') store.rotateDocument(true);
      if (what === 'Flip') store.flipDocument('horizontal');
      if (what === 'Crop') store.resourceBridge.executeManualDocumentGeometry({ kind: 'crop', x: Math.round(width * 0.1), y: Math.round(height * 0.05), width: Math.round(width * 0.8), height: Math.round(height * 0.9) });
      return undefined;
    }, [kind, value]);
  }

  /** One brush stroke across the middle of the photo, on its mask. */
  async paintMask() {
    const tool = await this.page.evaluate(() => {
      const store = __laneCheck.store.getState(), masked = store.document.layers.find((layer) => layer.hasMask), was = store.activeTool;
      if (!masked) return null;
      store.setActiveLayer(masked.id);
      store.setActiveEditTarget({ kind: 'mask', layerId: masked.id });
      store.setForegroundColor('#000000');
      store.setActiveTool('brush');
      return was;
    });
    if (tool === null) return 'nothing here has a mask; put "Mask add" before it';
    const box = await this.page.locator('#canvas-workspace').boundingBox(), depth = (await this.look()).depth;
    const at = (x, y) => this.page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 6 });
    await at(0.4, 0.45);
    await this.page.mouse.down();
    await at(0.55, 0.55);
    await this.page.mouse.up();
    const painted = await this.wait((before) => __laneCheck.look().depth > before, depth);
    await this.page.evaluate((was) => __laneCheck.store.getState().setActiveTool(was), tool);
    return painted ? undefined : 'the brush did not paint the mask';
  }

  async strength(percent) {
    const slider = this.page.locator('[data-ask-strength] [role="slider"]').first();
    if (!(await slider.isVisible().catch(() => false))) return false;
    await slider.focus();
    await slider.press('Home');
    for (let at = 0; at < percent; at += 25) await slider.press('PageUp');
    return true;
  }

  async autosave() {
    const end = Date.now() + 10_000;
    let last;
    do {
      last = await this.page.evaluate(() => Promise.race([__laneCheck.autosave(), new Promise((done) => setTimeout(() => done({ ok: false, failed: ['no answer'] }), 10_000))]));
      if (last.ok) return { ok: true, saved: last.saved };
      await this.settle(400, 2_000);
    } while (Date.now() < end);
    return last;
  }

  /** Reloads the tab and takes the recovery copy. Returns how the photo compares, or null when none was offered. */
  async reload(shot) {
    const before = await this.page.evaluate((id) => __laneCheck.give(id), shot);
    await this.page.reload();
    const restore = this.page.locator('[data-recovery-startup-notice]').getByRole('button', { name: 'Restore', exact: true });
    if (!(await restore.click({ timeout: 15_000 }).then(() => true, () => false))) return null;
    await this.ready();
    return this.against(before);
  }

  /** Saves the project to a file and opens that file in a second browser profile. */
  async reopen(shot) {
    const before = await this.page.evaluate((id) => __laneCheck.give(id), shot);
    const download = this.page.waitForEvent('download', { timeout: 15_000 }).catch(() => null);
    await this.page.getByRole('menuitem', { name: 'File' }).or(this.page.getByRole('button', { name: 'File', exact: true })).first().click();
    await this.page.getByRole('menuitem', { name: 'Save Project File' }).first().click();
    const file = await (await download)?.path();
    if (!file) return null;
    const named = `${file}.gimpshop`;
    renameSync(file, named);
    const other = await AskPage.open(this.browser, this.url, { file: named });
    try { return await other.against(before); } finally { this.errors.push(...other.errors); await other.close(); }
  }

  async against(before) {
    const id = await this.page.evaluate((shot) => __laneCheck.take(shot), before);
    return this.compare(id, (await this.shoot()).id);
  }

  close() { return this.context.close().catch(() => undefined); }
}
