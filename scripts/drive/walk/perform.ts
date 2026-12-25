// Performs one step of a walk with the real mouse and keyboard, and says what it found to press. It never waits for the
// app beyond what a step needs: a step whose control is not there is skipped, as a person would look elsewhere.
import type { Page } from '@playwright/test';

import { TOOL_DEFINITIONS } from '@/model/toolRegistry';

import type { Pointer } from '../lib/pointer';
import type { WalkArea, WalkControl } from '../page/walkProbe';
import type { WalkStep } from './steps';

/**
 * Never pressed: what asks Ask, a model download, a sign-in or another program for something, what opens a system dialog,
 * and what throws the person's stored projects away.
 */
const NEVER = /\bask\b|\bengine\b|download|sign in|connect|account|subscription|\bAI\b|generat|automation|recipe|activity|diagnostic|browse|choose (?:a )?(?:file|folder)|import|open(?: recent| folder|…|$)|open (?:a )?(?:file|folder)|place as|replace contents|save (?:project )?as|export|marketplace|prepare image|linked file|delete project|empty trash|clear (?:all )?(?:data|storage)|reload|full ?screen|print|help|about|report|website|learn more|remove (?:background|object)|select subject|select sky|object select|install|search commands/iu;

/** Buttons that finish a dialog, in the order a person would look for them. */
const FINISH = /^(?:apply|ok|done|create|resize|rotate|keep|fill|add|rename|group|crop|trim|convert|merge|save|select|don.t save|discard(?: changes)?|close without saving|close anyway|close)\b/iu;
const LEAVE = /^(?:cancel|close|not now|dismiss|don.t save)\b/iu;

export interface Performed {
  /** The step with what its fractions chose written in. */
  readonly step: WalkStep;
  /** Why nothing was done, or null. */
  readonly skipped: string | null;
  /** A dialog that was settled first, in words. */
  readonly first: string | null;
  /** What was pressed and did nothing, with no notice on screen: a fault. */
  readonly ignored?: string;
}

export interface Hand {
  readonly page: Page;
  readonly pointer: Pointer;
}

const middle = (box: WalkControl): { x: number; y: number } => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

async function click(hand: Hand, at: { x: number; y: number }, hurry: boolean): Promise<void> {
  await hand.pointer.to(at.x, at.y, hurry ? 0 : 70, 4);
  await hand.page.mouse.down();
  await hand.page.waitForTimeout(hurry ? 15 : 40);
  await hand.page.mouse.up();
}

/** A real double click: the browser counts it, which two single clicks do not make it do. */
async function doubleClick(hand: Hand, at: { x: number; y: number }, hurry: boolean): Promise<void> {
  await hand.pointer.to(at.x, at.y, hurry ? 0 : 70, 4);
  await hand.page.mouse.dblclick(at.x, at.y, { delay: 20 });
}

function controls(page: Page, area: WalkArea, part?: string): Promise<WalkControl[]> {
  return page.evaluate((ask) => window.__gimpshopWalk!.controls(ask.area, ask.part), { area, part });
}

/** The control the step names, or the one its fraction picks among those of `roles`. */
async function choose(page: Page, step: { area: WalkArea; part?: string; pick: number; on?: string }, roles: RegExp): Promise<WalkControl | null> {
  if (step.on !== undefined) await page.evaluate((ask) => window.__gimpshopWalk!.reveal(ask.area, ask.on, ask.part), { area: step.area, on: step.on, part: step.part });
  let found = (await controls(page, step.area, step.part)).filter((control) => roles.test(control.role) && control.name !== '' && !NEVER.test(control.name));
  if (step.on !== undefined) found = found.filter((control) => control.name === step.on);
  return found[Math.floor(step.pick * found.length)] ?? null;
}

const PRESSED = /^(?:button|tab|menuitem|menuitemradio|menuitemcheckbox|option|switch|radio|checkbox|combobox)$/u;
const SLID = /^slider$/u;
const TYPED = /^(?:spinbutton|input|textbox)$/u;

/** Settles whatever is open: sometimes Escape, sometimes a changed value and the button that finishes it. */
export async function settleDialog(hand: Hand, how: number): Promise<string | null> {
  const { page } = hand;
  const name = (await page.evaluate(() => window.__gimpshopWalk!.read())).dialog;
  if (name === null) return null;
  let done = '';
  if (how >= 0.35) {
    const inside = (await controls(page, 'dialog')).filter((control) => !NEVER.test(control.name));
    const field = inside.filter((control) => SLID.test(control.role))[0];
    if (field && how > 0.6) {
      const at = middle(field);
      await hand.pointer.drag([at, { x: at.x + (how - 0.7) * 200, y: at.y }], 120, 6);
      done = `moved “${field.name}”, `;
    }
    const finish = inside.filter((control) => PRESSED.test(control.role) && FINISH.test(control.name)).at(-1);
    if (finish) {
      await click(hand, middle(finish), false);
      await page.waitForTimeout(250);
      done += `pressed “${finish.name}”`;
    }
  }
  for (let tries = 0; tries < 3 && (await page.evaluate(() => window.__gimpshopWalk!.read())).dialog !== null; tries += 1) {
    const leave = tries === 0 ? undefined : (await controls(page, 'dialog')).find((control) => LEAVE.test(control.name));
    if (leave) await click(hand, middle(leave), false);
    else await page.keyboard.press('Escape');
    done += `${done === '' ? '' : ', then '}${leave ? `pressed “${leave.name}”` : 'Escape'}`;
    await page.waitForTimeout(180);
  }
  return `in “${name}”: ${done}`;
}

async function chooseCommand(hand: Hand, step: Extract<WalkStep, { do: 'command' }>): Promise<Performed> {
  const { page } = hand;
  const list = (await page.evaluate(() => window.__gimpshopWalk!.commands())).filter((command) => !NEVER.test(command.title));
  const some = step.on !== undefined ? list.filter((command) => command.title === step.on)
    : step.group === 'any' ? list : list.filter((command) => command.group === step.group || command.title === step.group);
  const command = some[Math.floor(step.pick * some.length)];
  if (!command) return { step, skipped: `no command to choose in ${step.group}`, first: null };
  const chosen = { ...step, on: command.title };
  await page.keyboard.press('Meta+k');
  const search = page.getByRole('combobox', { name: /search/iu }).last();
  try {
    await search.waitFor({ state: 'visible', timeout: 4000 });
    await search.fill(command.title);
    const row = page.getByRole('option').filter({ hasText: command.title }).first();
    await row.click({ timeout: 2500 });
  } catch {
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    return { step: chosen, skipped: 'Search Commands did not offer it', first: null };
  }
  return { step: chosen, skipped: null, first: null };
}

const LINKED_BACK = '[data-tab-return-project]';

/** A photo on its project's grid that a double click did not open. */
const WOULD_NOT_OPEN = 'A double click on a photo in its project did not open it, and nothing said why';

/** Goes to the open photo's project and opens the photo `pick` chooses there, with a double click on its tile. Null when it opened. */
async function throughProject(hand: Hand, pick: number | null): Promise<string | null> {
  const { page } = hand;
  if (!await page.evaluate(() => window.__gimpshopWalk!.read().hub)) {
    const back = page.locator(LINKED_BACK).first();
    if (await back.count() === 0) return 'this photo belongs to no project';
    await back.click({ timeout: 2500 }).catch(() => undefined);
  }
  const deadline = Date.now() + 5000;
  let tiles: WalkControl[] = [];
  while (tiles.length === 0 && Date.now() < deadline) {
    await page.waitForTimeout(100);
    tiles = await page.evaluate(() => window.__gimpshopWalk!.tiles());
  }
  if (tiles.length === 0) return 'the project showed no photo';
  // The grid still slides in and fills up: a person clicks once it stands still.
  for (let before = ''; before !== JSON.stringify(tiles) && Date.now() < deadline;) {
    before = JSON.stringify(tiles);
    await page.waitForTimeout(120);
    tiles = await page.evaluate(() => window.__gimpshopWalk!.tiles());
  }
  const tile = tiles[pick === null ? 0 : Math.floor(pick * tiles.length)];
  if (!tile) return 'the project showed no photo';
  await page.evaluate(() => {
    delete document.documentElement.dataset.walkOpened;
    addEventListener('dblclick', (event) => { document.documentElement.dataset.walkOpened = String((event.target as Element).closest('[data-project-photo-target]') !== null); }, { capture: true, once: true });
  });
  await doubleClick(hand, middle(tile), false);
  const opened = await page.waitForFunction(() => !window.__gimpshopWalk!.read().hub || document.querySelector('[data-notification-tone]') !== null, null, { timeout: 8000 }).then(() => true, () => false);
  if (opened) return null;
  const onPhoto = await page.evaluate(() => document.documentElement.dataset.walkOpened === 'true');
  return onPhoto ? WOULD_NOT_OPEN : 'the double click met something else than the photo';
}

/** Back in the editor with a photo open; false when that did not work. */
export async function returnToPhoto(hand: Hand): Promise<boolean> {
  if ((await hand.page.evaluate(() => window.__gimpshopWalk!.read().hub))) await throughProject(hand, 0);
  return hand.page.evaluate(() => { const now = window.__gimpshopWalk!.read(); return !now.hub && now.photo !== null; });
}

export async function perform(hand: Hand, step: WalkStep): Promise<Performed> {
  const { page, pointer } = hand;
  const hurry = step.hurry === true;
  const first = hurry || step.do === 'key' ? null : await settleDialog(hand, step.settle);
  const result = await act();
  return { ...result, first };

  async function act(): Promise<Performed> {
    const done = (chosen: WalkStep = step): Performed => ({ step: chosen, skipped: null, first: null });
    const skip = (why: string): Performed => ({ step, skipped: why, first: null });
    const through = (why: string | null): Performed => (why === null ? done() : why === WOULD_NOT_OPEN ? { ...done(), ignored: why } : skip(why));
    switch (step.do) {
      case 'tool': {
        const tool = TOOL_DEFINITIONS.find((entry) => entry.id === step.tool)!;
        const { shortcut } = tool;
        // Tools that share a slot have no button of their own unless they were used last; a person takes the key then.
        const button = step.by === 'key' && shortcut ? undefined : (await controls(page, 'rail')).find((control) => control.name.startsWith(`${tool.label} tool`));
        if (!button && shortcut) {
          await page.keyboard.press(shortcut.kind === 'chord' ? shortcut.chord.replace('Cmd', 'Meta') : `${'shift' in shortcut && shortcut.shift ? 'Shift+' : ''}${shortcut.key}`);
          return done();
        }
        if (!button) return skip('the tool has no key, and no button of its own in the rail');
        await click(hand, middle(button), hurry);
        return done();
      }
      case 'stroke':
      case 'tap': {
        const stage = await page.evaluate(() => window.__gimpshopWalk!.stage());
        if (!stage) return skip('no photo on screen');
        const at = ([x, y]: readonly [number, number]): { x: number; y: number } => ({ x: stage.x + x * stage.width, y: stage.y + y * stage.height });
        if (step.hold) await page.keyboard.down(step.hold);
        try {
          if (step.do === 'tap') {
            await (step.twice ? doubleClick : click)(hand, at(step.at), hurry);
          } else {
            const points = step.points.map(at);
            await pointer.to(points[0]!.x, points[0]!.y, 0);
            await pointer.drag(points, step.ms, Math.max(4, Math.round(step.ms / 16)));
          }
        } finally {
          if (step.hold) await page.keyboard.up(step.hold);
        }
        return done();
      }
      case 'press': {
        const control = await choose(page, step, PRESSED);
        if (!control) return skip('nothing to press there');
        await click(hand, middle(control), hurry);
        return done({ ...step, on: control.name });
      }
      case 'slide': {
        const control = await choose(page, step, SLID);
        if (!control) return skip('no slider there');
        const at = middle(control);
        if (step.how === 'drag') await pointer.drag([at, { x: at.x + (step.to - 0.5) * 180, y: at.y }], hurry ? 60 : 200, hurry ? 4 : 12);
        else {
          await click(hand, at, hurry);
          for (let count = 1 + Math.floor(step.to * 5); count > 0; count -= 1) await page.keyboard.press(step.to > 0.5 ? 'ArrowRight' : 'ArrowLeft');
        }
        return done({ ...step, on: control.name });
      }
      case 'enter': {
        const control = await choose(page, step, TYPED);
        if (!control) return skip('no field there');
        await click(hand, middle(control), hurry);
        await page.keyboard.press('Meta+a');
        await page.keyboard.type(step.value);
        await page.keyboard.press(step.end);
        return done({ ...step, on: control.name });
      }
      case 'command':
        return chooseCommand(hand, step);
      case 'row': {
        const rows = await page.evaluate(() => window.__gimpshopWalk!.rows());
        const row = step.row === undefined ? rows[Math.floor(step.pick * rows.length)] : rows.find((entry) => entry.index === step.row);
        if (!row) return skip('no such layer row on screen');
        const chosen = { ...step, row: row.index };
        if (step.act === 'button') {
          const buttons = row.controls.filter((control) => !NEVER.test(control.name));
          const button = step.on === undefined ? buttons[Math.floor(step.to * buttons.length)] : buttons.find((control) => control.name === step.on);
          if (!button) return skip('no button on the row');
          await click(hand, middle(button), hurry);
          return done({ ...chosen, on: button.name });
        }
        const at = { x: row.box.x + row.box.width * 0.55, y: row.box.y + row.box.height / 2 };
        if (step.act === 'move') {
          if (rows.length < 2) return skip('only one layer');
          const target = rows[Math.floor(step.to * rows.length)]!.box;
          await pointer.to(at.x, at.y, 40, 3);
          await pointer.drag([at, { x: at.x + 4, y: at.y + 6 }, { x: target.x + target.width * 0.5, y: target.y + target.height * (step.to > 0.5 ? 0.85 : 0.15) }], 220, 10);
          return done(chosen);
        }
        if (step.act === 'add') await page.keyboard.down('Shift');
        try {
          await click(hand, at, hurry);
        } finally {
          if (step.act === 'add') await page.keyboard.up('Shift');
        }
        return done(chosen);
      }
      case 'undo':
      case 'redo':
        for (let count = 0; count < step.times; count += 1) await page.keyboard.press(step.do === 'undo' ? 'Meta+z' : 'Shift+Meta+z');
        return done();
      case 'key':
        await page.keyboard.press(step.key);
        return done();
      case 'write':
        await page.keyboard.type(step.text, { delay: hurry ? 0 : 12 });
        return done();
      case 'tab': {
        const tabs = (await controls(page, 'tabs')).filter((control) => control.role === 'tab');
        const title = (name: string): string => name.replace(/, unsaved changes$/u, '');
        const tab = step.on === undefined ? tabs[Math.floor(step.pick * tabs.length)] : tabs.find((control) => title(control.name) === step.on);
        if (!tab) return skip('no such tab');
        await click(hand, middle(tab), hurry);
        return done({ ...step, on: title(tab.name) });
      }
      case 'openPhoto': {
        return through(await throughProject(hand, step.pick));
      }
      case 'projectAndBack': {
        return through(await throughProject(hand, null));
      }
      case 'resize': {
        // A dragged window edge passes through many sizes.
        const from = page.viewportSize() ?? step;
        for (let part = 1; part <= 8; part += 1) {
          await page.setViewportSize({ width: Math.round(from.width + (step.width - from.width) * part / 8), height: Math.round(from.height + (step.height - from.height) * part / 8) });
        }
        return done();
      }
      case 'theme':
        await page.emulateMedia({ colorScheme: step.scheme });
        return done();
      case 'checkUndo':
      case 'checkSaved':
        return done();
    }
  }
}
