import { launchModuleBrowser } from '@/test/moduleBrowser';
import { type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ViteDevServer } from 'vite';

import { startModuleBrowserServer } from '@/test/moduleBrowserServer';

describe('native textarea splice bridge', () => {
  let browser: Browser;
  let origin = '';
  let server: ViteDevServer;

  beforeAll(async () => {
    ({ server, url: origin } = await startModuleBrowserServer());
    try {
      browser = await launchModuleBrowser();
    } catch (error) {
      await server.close().catch(() => undefined);
      throw error;
    }
  });

  afterAll(async () => {
    try {
      await browser?.close();
    } finally {
      await server?.close();
    }
  });

  async function mountProbe(page: Page): Promise<void> {
    await page.goto(origin);
    await page.evaluate(async () => {
      const module = await (0, eval)('import("/src/ui/hooks/useTextInputSplices.browserProbe.tsx")') as typeof import('./useTextInputSplices.browserProbe');
      const records = module.mountNativeTextInputProbe(document.querySelector('#root')!);
      Object.assign(window, { __textInputProbe: records });
    });
    await expect.poll(async () => page.locator('textarea').count()).toBe(1);
  }

  it('observes Chromium beforeinput types for typing, backward delete, and forward delete', async () => {
    const page = await browser.newPage();
    try {
      await mountProbe(page);
      const input = page.getByRole('textbox', { name: 'native splice probe' });
      await input.focus();
      await page.evaluate(() => {
        const node = document.querySelector('textarea')!;
        node.setSelectionRange(2, 2);
      });
      await page.keyboard.type('X');
      await page.keyboard.press('Backspace');
      await page.keyboard.press('Delete');
      const records = await page.evaluate(() => (window as unknown as { __textInputProbe: unknown }).__textInputProbe) as Array<{ inputType: string; splice: { start: number; end: number; insert: string } }>;
      expect(records).toEqual([
        { inputType: 'insertText', isComposing: false, splice: { start: 2, end: 2, insert: 'X' } },
        { inputType: 'deleteContentBackward', isComposing: false, splice: { start: 2, end: 3, insert: '' } },
        { inputType: 'deleteContentForward', isComposing: false, splice: { start: 2, end: 3, insert: '' } },
      ]);
    } finally {
      await page.close();
    }
  });

  it('observes Chromium paste through the same native bridge', async () => {
    const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage();
    try {
      await mountProbe(page);
      await page.evaluate(async () => { await navigator.clipboard.writeText('paste'); });
      const input = page.getByRole('textbox', { name: 'native splice probe' });
      await input.focus();
      await page.evaluate(() => document.querySelector('textarea')!.setSelectionRange(2, 2));
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+V' : 'Control+V');
      const records = await page.evaluate(() => (window as unknown as { __textInputProbe: unknown }).__textInputProbe) as Array<{ inputType: string; splice: { start: number; end: number; insert: string } }>;
      expect(records).toEqual([{ inputType: 'insertFromPaste', isComposing: false, splice: { start: 2, end: 2, insert: 'paste' } }]);
    } finally {
      await context.close();
    }
  });

  it('observes CDP IME composition as provisional native mutations', async () => {
    const page = await browser.newPage();
    try {
      await mountProbe(page);
      const input = page.getByRole('textbox', { name: 'native splice probe' });
      await input.focus();
      await page.evaluate(() => document.querySelector('textarea')!.setSelectionRange(2, 2));
      const session = await page.context().newCDPSession(page);
      await session.send('Input.imeSetComposition', { replacementEnd: 2, replacementStart: 2, selectionEnd: 2, selectionStart: 2, text: '日本' });
      await session.send('Input.insertText', { text: '日本' });
      const records = await page.evaluate(() => (window as unknown as { __textInputProbe: unknown }).__textInputProbe) as Array<{ inputType: string; isComposing: boolean; splice: { start: number; end: number; insert: string } }>;
      expect(records.some((record) => record.isComposing && record.splice.insert === '日本')).toBe(true);
    } finally {
      await page.close();
    }
  });
});
