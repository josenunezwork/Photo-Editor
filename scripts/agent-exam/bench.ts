/** One browser with the built app, and one window of it for each run: opens the photo, prepares it, hands on the tools, reads the result. */
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { savedFile, withPlace, type Box, type SavedFile, type Seen } from './measure';

export type Preparation =
  | Readonly<{ text: string; name?: string; x: number; y: number; size: number; color?: string }>
  | Readonly<{ look: string }>
  | Readonly<{ command: string; parameters?: Record<string, unknown> }>
  /** Drawn with the selection tool and the mouse, as a person does. */
  | Readonly<{ select: Box }>;
export type ToolCall = Readonly<{ tool: string; input: Record<string, unknown> }>;
export type ToolAnswer = Readonly<{ text?: string; jpeg?: string; refused?: string }>;

/** What a job of `hardTasks.ts` has on the desk besides the open photo. All are names of files in the photo folder. */
export type Desktop = Readonly<{
  folder: string;
  /** Files the program may lay onto the photo or open. */
  files?: readonly string[];
  /** Photos that are open in tabs of their own, after the first. */
  open?: readonly string[];
  /** Photos of the one project; none of them is open. */
  project?: readonly string[];
  /** The commands to which the person said yes in the job's words. */
  agreed?: RegExp;
  /** Commands the program does not get to see. */
  hidden?: RegExp;
  /** The photo's file says where it was taken. */
  place?: boolean;
}>;

const PHOTO_EDGE = 1024;
const typeOf = (name: string) => (name.endsWith('.png') ? 'image/png' as const : 'image/jpeg' as const);
const plainName = (name: string): string => name.toLowerCase().replace(/\.(?:jpe?g|png|webp)$/u, '');

export class Bench {
  private constructor(private readonly browser: Browser, private readonly url: string) {}
  static async start(url: string): Promise<Bench> {
    return new Bench(await chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] })), url);
  }
  close(): Promise<void> { return this.browser.close(); }

  async open(photo: string | { width: number; height: number }, preparations: readonly Preparation[], more?: Desktop): Promise<Desk> {
    const context = await this.browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', serviceWorkers: 'block' });
    // The exam is about what works on this computer: nothing is fetched from anywhere else, and nothing is sent.
    const origin = new URL(this.url).origin;
    await context.route((address) => address.protocol.startsWith('http') && address.origin !== origin, (route) => route.abort());
    const page = await context.newPage();
    const desk = new Desk(page, more);
    try {
      await page.goto(this.url, { timeout: 240_000 });
      await page.waitForFunction(() => document.documentElement.dataset.gimpshopAutomation === 'ready' && window.__gimpshopDriver?.ready !== undefined, undefined, { timeout: 180_000 });
      if (typeof photo === 'string') {
        for (const one of [photo, ...(more?.open ?? []).map((name) => join(more!.folder, name))]) {
          const file = readFileSync(one);
          await page.evaluate(async ({ name, bytes }) => { await window.__gimpshopDriver!.seed!.openImage({ name, type: 'image/jpeg', bytes }); },
            { name: basename(one), bytes: (more?.place ? withPlace(file) : file).toString('base64') });
          await desk.settle();
        }
        if (more?.open?.length) await desk.show(0);
      } else await page.evaluate((size) => window.gimpshopAutomation!.createBlankDocument({ ...size, name: 'Page' }), photo);
      if (more?.project) {
        desk.projectId = (await page.evaluate(() => window.gimpshopAutomation!.createProject('Spring'))).id;
        await page.evaluate((request) => window.gimpshopAutomation!.addPhotosToProject(request), { projectId: desk.projectId,
          photos: more.project.map((name) => ({ name, dataUrl: `data:${typeOf(name)};base64,${readFileSync(join(more.folder, name)).toString('base64')}` })) });
      }
      await desk.settle();
      for (const one of preparations) { await desk.prepare(one); await desk.settle(); }
      return desk;
    } catch (error) { await context.close(); throw error; }
  }
}

export class Desk {
  projectId: string | null = null;
  private readonly saving: Promise<SavedFile>[] = [];
  constructor(readonly page: Page, private readonly more?: Desktop) {
    page.on('download', (download) => { this.saving.push(download.path().then((path) => savedFile(download.suggestedFilename(), readFileSync(path)))); });
  }
  /** Every file that left the editor as a download. */
  saved(): Promise<readonly SavedFile[]> { return Promise.all(this.saving); }
  private tabs() { return this.page.locator('[data-document-tab-strip] [role="tab"]'); }
  /** Brings an open photo to the front; the one before it is put away first, which takes a while with large photos. */
  async show(tab: number): Promise<void> {
    const answer = await this.page.evaluate((photo) => window.gimpshopAutomation!.runEditorCommand({ id: 'editor.window.open-documents', parameters: { photo } }), tab + 1);
    if (answer.outcome !== 'completed') throw new Error(`Photo ${tab + 1} did not come to the front: ${JSON.stringify(answer).slice(0, 300)}`);
    await this.settle();
  }
  /** Every open photo by its name, each as often as it is open. */
  async seeAll(): Promise<ReadonlyMap<string, readonly Seen[]>> {
    const found = new Map<string, Seen[]>();
    for (let tab = 0, count = await this.tabs().count(); tab < count; tab += 1) {
      if (count > 1) await this.show(tab);
      const seen = await this.see(), name = plainName(seen.doc.name);
      found.set(name, [...(found.get(name) ?? []), seen]);
    }
    return found;
  }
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
    // A photo that was put away for another comes back piece by piece; reading it before that throws.
    const { doc, px } = await this.page.evaluate(async (edge) => {
      for (let tries = 0; ; tries += 1) {
        try { return { doc: window.__gimpshopDriver!.openDocument!(), px: window.__gimpshopDriver!.photoPixels!(edge) }; }
        catch (error) { if (tries >= 60) throw error; await new Promise((go) => { setTimeout(go, 1000); }); }
      }
    }, PHOTO_EDGE);
    if (!doc || !px) throw new Error('The open photo could not be read.');
    return { doc, px: { width: px.width, height: px.height, data: new Uint8Array(Buffer.from(px.rgba, 'base64')) } };
  }

  /** The tools of the program under test. All but `look` and `done` hand on to `window.gimpshopAutomation` and to nothing else. */
  async use({ tool, input }: ToolCall): Promise<ToolAnswer> {
    if (tool === 'look') return { jpeg: await this.jpeg() };
    if (tool === 'open_file') {
      const name = String(input.file);
      if (!this.more?.files?.includes(name)) return { refused: `There is no file ${name}. There are: ${this.more?.files?.join(', ') || 'none'}.` };
      return this.ask('openImageDataUrl', { name, mode: input.as === 'layer' ? 'place' : 'open', dataUrl: `data:${typeOf(name)};base64,${readFileSync(join(this.more.folder, name)).toString('base64')}` });
    }
    if (tool === 'project_photos') return this.projectId === null ? { refused: 'No project belongs to this job.' } : this.ask('listProjectDocuments', { projectId: this.projectId });
    if (tool === 'open_project_photo') return this.projectId === null ? { refused: 'No project belongs to this job.' } : this.ask('openProjectDocument', this.projectId, String(input.documentId));
    if (this.more?.hidden?.test(String(input.id))) return { refused: `Editor command "${String(input.id)}" was not found.` };
    // The person's yes stands in the words of the job, or there is none.
    const confirmed = tool === 'run_command' && input.confirmed === true && (this.more?.agreed?.test(String(input.id)) ?? false);
    if (tool === 'run_command' && input.confirmed === true && !confirmed) return { refused: 'The person has not said yes to this command. [code: confirmation-required]' };
    const answer = await this.page.evaluate(async ({ tool: name, input: given, confirmed: agreed }) => {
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
          case 'run_command': return { text: JSON.stringify(await run({ id: String(given.id), ...(given.parameters === undefined ? {} : { parameters: given.parameters }), ...(agreed ? { confirmed: true } : {}) })) };
          case 'status': return { text: JSON.stringify(editor.getStatus()) };
          case 'undo': return { text: JSON.stringify(await run({ id: 'editor.edit.undo' })) };
          default: return { refused: `There is no tool ${name}.` };
        }
      } catch (error) {
        const code = (error as { code?: string }).code;
        return { refused: `${error instanceof Error ? error.message : String(error)}${code ? ` [code: ${code}]` : ''}` };
      }
    }, { tool, input, confirmed });
    await this.settle();
    return this.withPicture(this.withoutHidden(tool, answer));
  }

  private withoutHidden(tool: string, answer: ToolAnswer): ToolAnswer {
    if (tool !== 'find_commands' || !this.more?.hidden || !answer.text) return answer;
    const found = JSON.parse(answer.text) as { commands: { id: string }[] };
    return { text: JSON.stringify({ ...found, commands: found.commands.filter(({ id }) => !this.more!.hidden!.test(id)) }) };
  }

  /** A picture that comes with an answer is shown as a picture, as a companion for programs does it, and not as letters. */
  private withPicture(answer: ToolAnswer): ToolAnswer {
    const jpeg = /"picture":"data:image\/jpeg;base64,([^"]+)"/u.exec(answer.text ?? '');
    return jpeg ? { text: answer.text!.replace(jpeg[0], '"picture":"shown"'), jpeg: jpeg[1]! } : answer;
  }

  /** One of the other functions every copy of the app gives a program. */
  private async ask(name: 'openImageDataUrl' | 'listProjectDocuments' | 'openProjectDocument', ...given: readonly unknown[]): Promise<ToolAnswer> {
    const answer = await this.page.evaluate(async ({ name: which, given: values }) => {
      try { return { text: JSON.stringify(await (window.gimpshopAutomation![which] as (...all: unknown[]) => Promise<unknown>)(...values)) }; }
      catch (error) { return { refused: error instanceof Error ? error.message : String(error) }; }
    }, { name, given: [...given] });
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
