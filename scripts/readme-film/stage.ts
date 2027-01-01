import { join } from 'node:path';

import type { Locator, Page } from '@playwright/test';

import type { ColorLabelId } from '@/driver/driverApi';
import { driverAnchorSelector, type DriverAnchorId } from '@/driver/driverAnchors';
import { easedPath, emptyRunEvents, launchDriveBrowser, Pointer, readSample, sliderTrackBox, type Box, type DriveBrowser, type DriveMouse, type RunEvents, type SeedFile } from '../drive/lib';
import type { Step } from './cut';
import { seedLocalModels } from './models';
import { readPhoto } from './photos';

export interface StageOptions {
  readonly url: string;
  readonly outDir: string;
  readonly scheme: 'dark' | 'light';
  readonly width: number;
  readonly height: number;
  readonly scale?: number;
  readonly models: boolean;
  readonly rehearse?: boolean;
  readonly isPlain?: boolean;
}

export type Target = Locator | { readonly x: number; readonly y: number };

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

class Hand extends Pointer {
  readonly way: Step[] = [];

  constructor(private readonly own: DriveMouse, start: { readonly x: number; readonly y: number }) {
    super(own, undefined, start);
  }

  override async to(x: number, y: number, ms = 600): Promise<void> {
    if (ms <= 0) {
      await super.to(x, y, 0);
      this.way.push({ t: Date.now() / 1000, x, y });
      return;
    }
    const path = easedPath({ x: this.x, y: this.y }, { x, y }, ms);
    const start = Date.now();
    for (let index = 0; index < path.length; index += 1) {
      index = Math.min(path.length - 1, Math.max(index, Math.floor(((Date.now() - start) * path.length) / ms)));
      await this.own.move(path[index]!.x, path[index]!.y);
      this.way.push({ t: Date.now() / 1000, ...path[index]! });
      await sleep(Math.max(0, start + (ms * (index + 1)) / path.length - Date.now()));
    }
    this.x = x;
    this.y = y;
  }
}

export class Stage {
  readonly pointer: Hand;
  readonly page: Page;
  private readonly marks: { label: string; t: number; at?: Box }[] = [];
  private projectId = null as string | null;
  private shots = 0;

  private constructor(private readonly browser: DriveBrowser, private readonly events: RunEvents, readonly options: StageOptions) {
    this.page = browser.page;
    this.pointer = new Hand(browser.page.mouse, { x: options.width * 0.5, y: options.height * 0.62 });
  }

  static async open(options: StageOptions): Promise<Stage> {
    const events = emptyRunEvents();
    const browser = await launchDriveBrowser({ width: options.width, height: options.height, scale: options.scale ?? 2, scheme: options.scheme, profile: null, cursor: true, headed: false, browser: 'chromium' }, events, new URL(options.url).origin, () => undefined);
    const stage = new Stage(browser, events, options);
    if (options.isPlain) return stage;
    if (options.models) await seedLocalModels(stage.page, new URL(options.url).origin);
    await stage.page.goto(options.url, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    await stage.page.waitForFunction(() => window.__gimpshopDriver !== undefined, null, { timeout: 60_000 });
    await stage.page.evaluate(() => window.__gimpshopDriver!.ready!({ timeoutMs: 60_000 }));
    return stage;
  }

  async close(): Promise<string[]> {
    const errors = await this.page.evaluate(() => (window.__gimpshopDriver?.errors?.() ?? []).map((entry) => JSON.stringify(entry))).catch(() => []);
    const problems = [...this.events.pageErrors, ...errors].filter((text) => !text.includes('ResizeObserver loop')).map((text) => `page error: ${text}`);
    await this.browser.close();
    return [...problems, ...this.events.egress.blocked().map((address) => `blocked request: ${address}`)];
  }

  async sampleProject(): Promise<void> {
    this.projectId = (await this.page.evaluate(() => window.__gimpshopDriver!.seed!.sampleProject())).projectId;
    await this.goto('project');
  }

  async photoProject(project: { readonly name: string; readonly colorLabel?: ColorLabelId; readonly photos: readonly (string | readonly [photo: string, title: string] | SeedFile)[] }): Promise<void> {
    const files = await Promise.all(project.photos.map((photo) => (typeof photo === 'string' ? readPhoto(photo) : 'bytes' in photo ? photo : readPhoto(...photo))));
    const { projectId } = await this.page.evaluate((arg) => window.__gimpshopDriver!.seed!.project({ name: arg.name, colorLabel: arg.colorLabel, files: arg.files.map((file) => ({ ...file })) }), { name: project.name, colorLabel: project.colorLabel ?? 'none', files });
    this.projectId = projectId;
    await this.goto('project');
  }

  async openPhoto(photo: string | SeedFile, o: { as?: 'document' | 'layer'; ask?: 'open' | 'closed'; workspace?: 'simple' | 'pro' } = {}): Promise<void> {
    const { as = 'document', ...view } = o;
    await this.page.evaluate((arg) => window.__gimpshopDriver!.seed!.openImage({ ...arg.file }, { as: arg.as }), { file: typeof photo === 'string' ? await readPhoto(photo) : photo, as });
    await this.goto('editor', { ask: 'closed', workspace: 'pro', ...view });
  }

  async openSample(file: string, o: { ask?: 'open' | 'closed'; workspace?: 'simple' | 'pro' } = {}): Promise<void> {
    await this.page.evaluate((image) => window.__gimpshopDriver!.seed!.openImage({ ...image }, { as: 'document' }), await readSample(file));
    await this.goto('editor', { ask: 'closed', workspace: 'pro', ...o });
  }

  async goto(screen: 'hub' | 'projects' | 'project' | 'editor', o: { ask?: 'open' | 'closed'; workspace?: 'simple' | 'pro' } = {}): Promise<void> {
    await this.page.evaluate((arg) => window.__gimpshopDriver!.goto!(arg.screen, arg.o as never), { screen, o: { ...o, ...(screen === 'project' && this.projectId ? { projectId: this.projectId } : {}) } });
  }

  async idle(timeoutMs = 120_000, quietMs = 600): Promise<void> {
    await this.page.evaluate((o) => window.__gimpshopDriver!.idle!(o), { timeoutMs, quietMs });
  }

  async tidy(): Promise<void> {
    await this.page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
    await this.page.evaluate(() => window.__gimpshopDriver!.clearToasts!());
  }

  async record(): Promise<void> {
    if (!this.options.rehearse) await this.browser.drivePage.startScreencast(join(this.options.outDir, 'frames'));
    await this.mark('start');
  }

  async stop(): Promise<void> {
    await this.mark('end');
    // The screencast sends a frame only when the page changes; move the mouse by 1 px to flush the final state.
    await this.page.mouse.move(this.pointer.x + 1, this.pointer.y);
    await sleep(300);
    if (!this.options.rehearse) await this.browser.drivePage.stopScreencast(this.marks);
  }

  async mark(label: string, at?: Box): Promise<void> {
    this.marks.push({ label, t: Date.now() / 1000, ...(at && { at }) });
    if (this.options.rehearse) await this.shot(label);
  }

  async still(path: string): Promise<void> {
    await this.pointer.to(this.options.width - 1, this.options.height - 1, 0);
    await this.page.evaluate(() => { document.getElementById('__drive-cursor')?.remove(); });
    await sleep(800);
    await this.browser.drivePage.screenshot(path, null);
  }

  async shot(name: string): Promise<void> {
    this.shots += 1;
    await this.browser.drivePage.screenshot(join(this.options.outDir, `${String(this.shots).padStart(2, '0')}-${name}.png`), null);
  }

  role(role: Parameters<Page['getByRole']>[0], name: string | RegExp, within: Page | Locator = this.page): Locator {
    return within.getByRole(role, typeof name === 'string' ? { name, exact: true } : { name }).locator('visible=true').first();
  }

  anchor(id: DriverAnchorId): Locator {
    return this.page.locator(driverAnchorSelector(id)!).locator('visible=true').first();
  }

  async photo(fx: number, fy: number): Promise<{ x: number; y: number }> {
    const point = await this.page.evaluate((f) => window.__gimpshopDriver!.photoPoint!(f.fx, f.fy), { fx, fy });
    if (!point) throw new Error('No photo is open.');
    return point;
  }

  async photoBox(): Promise<Box> {
    const [from, to] = await Promise.all([this.photo(0, 0), this.photo(1, 1)]);
    return { ...from, width: to.x - from.x, height: to.y - from.y };
  }

  async box(target: Locator, timeout = 20_000): Promise<Box> {
    await target.waitFor({ state: 'visible', timeout });
    await target.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => undefined);
    const box = await target.boundingBox();
    if (!box) throw new Error(`No box for ${target.toString()}`);
    return box;
  }

  async point(target: Target, at: { fx?: number; fy?: number } = {}): Promise<{ x: number; y: number }> {
    if ('x' in target) return target;
    const box = await this.box(target);
    return { x: box.x + box.width * (at.fx ?? 0.5), y: box.y + box.height * (at.fy ?? 0.5) };
  }

  async hover(target: Target, ms = 700, at?: { fx?: number; fy?: number }): Promise<void> {
    const point = await this.point(target, at);
    await this.pointer.to(point.x, point.y, ms);
  }

  async click(target: Target, ms = 700, at?: { fx?: number; fy?: number }): Promise<void> {
    if (!('x' in target)) {
      await target.waitFor({ state: 'visible', timeout: 60_000 });
      for (let wait = 0; wait < 600 && !(await target.isEnabled()); wait += 1) await sleep(100);
    }
    const point = await this.point(target, at);
    await this.pointer.click(point.x, point.y, { ms });
  }

  async doubleClick(target: Target, ms = 700): Promise<void> {
    const point = await this.point(target);
    await this.pointer.to(point.x, point.y, ms);
    await sleep(120);
    await this.page.mouse.dblclick(point.x, point.y, { delay: 40 });
  }

  async drag(points: readonly { x: number; y: number }[], ms: number): Promise<void> {
    await this.pointer.drag(points, ms);
  }

  async slide(slider: Locator, fractions: readonly number[], each = 900, hold = 250): Promise<void> {
    const own = await this.box(slider);
    const track = await sliderTrackBox(slider, own);
    const value = await slider.evaluate((element) => {
      const read = (name: string) => Number(element.getAttribute(`aria-value${name}`));
      return (read('now') - read('min')) / (read('max') - read('min'));
    });
    const y = own.y + own.height / 2;
    await this.pointer.to(track.x + track.width * value, y, 700);
    await this.pause(200);
    await this.page.mouse.down();
    for (const fraction of fractions) {
      await this.pointer.to(track.x + track.width * fraction, y, each);
      await this.pause(hold);
    }
    await this.page.mouse.up();
  }

  async type(text: string, perChar = 65): Promise<void> {
    for (const char of text) {
      await this.page.keyboard.type(char);
      await sleep(perChar);
    }
  }

  async key(key: string): Promise<void> {
    await this.page.keyboard.press(key);
  }

  async pause(ms: number): Promise<void> {
    const until = Date.now() + ms;
    while (until - Date.now() > 500) {
      await sleep(400);
      await this.page.evaluate(() => {
        const pixel = document.getElementById('__film-pixel') ?? document.documentElement.appendChild(Object.assign(document.createElement('i'), { id: '__film-pixel' }));
        pixel.style.cssText = `position:fixed;left:0;top:0;width:${pixel.style.width === '1px' ? 2 : 1}px;height:1px;background:rgba(127,127,127,.02);pointer-events:none;z-index:2147483645`;
      });
    }
    await sleep(Math.max(0, until - Date.now()));
  }
}
