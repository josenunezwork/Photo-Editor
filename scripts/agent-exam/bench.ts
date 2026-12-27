/** One browser with the built app, and one window of it for each run: opens the photo, prepares it, hands on the tools, reads the result. */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import type { Box, Seen } from './measure';

export type Preparation =
  | Readonly<{ text: string; name?: string; x: number; y: number; size: number; color?: string }>
  | Readonly<{ look: string }>
  | Readonly<{ command: string; parameters?: Record<string, unknown> }>
  /** Drawn with the selection tool and the mouse, as a person does. */
  | Readonly<{ select: Box }>;
export type ToolCall = Readonly<{ tool: string; input: Record<string, unknown> }>;
export type ToolAnswer = Readonly<{ text?: string; jpeg?: string; refused?: string }>;

const PHOTO_EDGE = 1024;

export class Bench {
  private constructor(private readonly browser: Browser, private readonly url: string) {}
  static async start(url: string): Promise<Bench> {
    return new Bench(await chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] })), url);
  }
  close(): Promise<void> { return this.browser.close(); }

  async open(photo: string | { width: number; height: number }, preparations: readonly Preparation[]): Promise<Desk> {
    const context = await this.browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', serviceWorkers: 'block' });
    // The exam is about what works on this computer: nothing is fetched from anywhere else, and nothing is sent.
    const origin = new URL(this.url).origin;
    await context.route((address) => address.protocol.startsWith('http') && address.origin !== origin, (route) => route.abort());
    const page = await context.newPage();
    const desk = new Desk(page);
    try {
      await page.goto(this.url);
      await page.waitForFunction(() => document.documentElement.dataset.gimpshopAutomation === 'ready' && window.__gimpshopDriver?.ready !== undefined, undefined, { timeout: 60_000 });
      if (typeof photo === 'string') {
        await page.evaluate(async ({ name, bytes }) => { await window.__gimpshopDriver!.seed!.openImage({ name, type: 'image/jpeg', bytes }); },
          { name: basename(photo), bytes: readFileSync(photo).toString('base64') });
      } else await page.evaluate((size) => window.gimpshopAutomation!.createBlankDocument({ ...size, name: 'Page' }), photo);
      await desk.settle();
      for (const one of preparations) { await desk.prepare(one); await desk.settle(); }
      return desk;
    } catch (error) { await context.close(); throw error; }
  }
}

export class Desk {
  constructor(readonly page: Page) {}
  close(): Promise<void> { return this.page.context().close(); }
  settle(): Promise<unknown> { return this.page.evaluate(() => window.__gimpshopDriver!.idle!({ quietMs: 300, timeoutMs: 20_000 }).catch(() => null)); }

  async prepare(one: Preparation): Promise<void> {
    if ('select' in one) {
      const [left, top, right, bottom] = one.select;
      await this.page.evaluate(() => window.gimpshopAutomation!.runEditorCommand({ id: 'editor.tool.marquee' }));
      const [from, to] = await this.page.evaluate(([l, t, r, b]) => [window.__gimpshopDriver!.photoPoint!(l!, t!), window.__gimpshopDriver!.photoPoint!(r!, b!)], [left, top, right, bottom]);
      await this.page.mouse.move(from!.x, from!.y); await this.page.mouse.down();
      await this.page.mouse.move(to!.x, to!.y, { steps: 6 }); await this.page.mouse.up();
      return;
    }
    if ('command' in one) { await this.page.evaluate((request) => window.gimpshopAutomation!.runEditorCommand(request), { id: one.command, ...(one.parameters ? { parameters: one.parameters } : {}) }); return; }
    const step = 'look' in one ? { type: 'apply-look-preset', presetId: one.look }
      : { type: 'add-text-layer', text: { content: one.text, name: one.name ?? one.text, fontSize: one.size, color: one.color ?? '#ffffff', position: { x: one.x, y: one.y } } };
    const done = await this.page.evaluate((json) => window.gimpshopAutomation!.runRecipeJson(json),
      JSON.stringify({ id: 'exam-start', name: 'Exam start', description: 'Prepares a task', loop: 'social-variants', tags: [], parameters: [], steps: [step] }));
    if (done.steps.some((ran) => ran.status !== 'ran')) throw new Error(`The start could not be prepared: ${JSON.stringify(done)}`);
  }

  async see(): Promise<Seen> {
    await this.settle();
    const { doc, px } = await this.page.evaluate((edge) => ({ doc: window.__gimpshopDriver!.openDocument!(), px: window.__gimpshopDriver!.photoPixels!(edge) }), PHOTO_EDGE);
    if (!doc || !px) throw new Error('The open photo could not be read.');
    return { doc, px: { width: px.width, height: px.height, data: new Uint8Array(Buffer.from(px.rgba, 'base64')) } };
  }

  /** The tools of the program under test. All but `look` and `done` hand on to `window.gimpshopAutomation` and to nothing else. */
  async use({ tool, input }: ToolCall): Promise<ToolAnswer> {
    if (tool === 'look') return { jpeg: await this.jpeg() };
    const answer = await this.page.evaluate(async ({ tool: name, input: given }) => {
      const editor = window.gimpshopAutomation!;
      const run = async (request: Parameters<typeof editor.runEditorCommand>[0]) => {
        // The command and the status before it are what the program has just read; left out to keep the answer short.
        const { command: _command, statusBefore: _statusBefore, ...answered } = await editor.runEditorCommand(request);
        return answered;
      };
      try {
        switch (name) {
          case 'find_commands': return { text: JSON.stringify(editor.listEditorCommands({ query: String(given.query ?? ''), limit: 25 })) };
          case 'read_command': return { text: JSON.stringify(editor.previewEditorCommand({ id: String(given.id) }).command) };
          case 'run_command': return { text: JSON.stringify(await run({ id: String(given.id), ...(given.parameters === undefined ? {} : { parameters: given.parameters }) })) };
          case 'status': return { text: JSON.stringify(editor.getStatus()) };
          case 'undo': return { text: JSON.stringify(await run({ id: 'editor.edit.undo' })) };
          default: return { refused: `There is no tool ${name}.` };
        }
      } catch (error) {
        const code = (error as { code?: string }).code;
        return { refused: `${error instanceof Error ? error.message : String(error)}${code ? ` [code: ${code}]` : ''}` };
      }
    }, { tool, input });
    await this.settle();
    return answer;
  }

  jpeg(edge = PHOTO_EDGE): Promise<string> {
    return this.page.evaluate((longest) => {
      const read = window.__gimpshopDriver!.photoPixels!(longest);
      if (!read) throw new Error('The photo could not be read.');
      const canvas = Object.assign(document.createElement('canvas'), { width: read.width, height: read.height });
      canvas.getContext('2d')!.putImageData(new ImageData(Uint8ClampedArray.from(atob(read.rgba), (letter) => letter.charCodeAt(0)), read.width, read.height), 0, 0);
      return canvas.toDataURL('image/jpeg', 0.8).replace(/^data:image\/jpeg;base64,/u, '');
    }, edge);
  }
}
