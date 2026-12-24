// The two smoke checks that use the app the way a person does. The other checks ask whether a part answers; both
// faults these guard against (2026-12-23) passed all of them: a Look held every photo of a linked folder as edited, and
// opening the engine panel took its dialog down.
//
// - `linked-folder-look`: import a folder of drawn photos, make a Look on three of them, apply it to all. Passes only
//   when every photo has a result.
// - `engine-panel-opens`: Turn On Image Engine shows the panel. It is not pressed again, so no engine starts. When an
//   engine already runs on this Mac, the Look shows the panel itself and has no such button; that passes too.
//
// Runs only under `--smoke`, on the throwaway data folder. The photos are plain shapes drawn in the page, so the look
// needs no model and nothing is downloaded. The folder panel is answered here, in the smoke's own process: no flag or
// variable can answer it for a person's app. A step that does not happen names itself on stderr.

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

export interface SmokePage {
  /** Runs a script in the page's main world, as a person's action, and resolves its value. */
  readonly run: (script: string) => Promise<unknown>;
  /** Loads the page again and resolves once it has loaded. */
  readonly reload: () => Promise<void>;
}

export interface SmokeFolderPanel {
  showOpenDialog: (...args: never[]) => Promise<{ canceled: boolean; filePaths: string[] }>;
}

export interface RealUseOptions {
  readonly page: SmokePage;
  readonly dialog: SmokeFolderPanel;
  readonly log: (line: string) => void;
  /** How long one step may take before the check fails on it. */
  readonly stepMs?: number;
}

const STEP_MS = 20_000;
const POLL_MS = 100;
const PHOTOS = 4;

/**
 * Four plain products of different colour and shape on near-white backdrops, as base64 PNG. Each nearly fills its photo,
 * so no margin the Look may start with has to enlarge it.
 */
const DRAW_PHOTOS = `(async () => {
  const drawn = [];
  for (const [backdrop, colour, width, height, x] of [
    ['#ececec', '#2f6fae', 420, 820, 505], ['#e4e2dc', '#a8442f', 820, 640, 495],
    ['#f1f1f1', '#2f7d4f', 340, 840, 510], ['#e8e8ea', '#7a4fa0', 700, 830, 500],
  ]) {
    const canvas = new OffscreenCanvas(1000, 1000);
    const pen = canvas.getContext('2d');
    pen.fillStyle = backdrop; pen.fillRect(0, 0, 1000, 1000);
    pen.fillStyle = colour; pen.beginPath(); pen.roundRect(x - width / 2, 510 - height / 2, width, height, 28); pen.fill();
    pen.fillStyle = '#ffffff55'; pen.fillRect(x - width * 0.35, 540 - height / 2, width * 0.12, height - 60);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
    let text = '';
    for (let at = 0; at < bytes.length; at += 8192) text += String.fromCharCode(...bytes.subarray(at, at + 8192));
    drawn.push(btoa(text));
  }
  return drawn;
})()`;

/** Clicks the one control `find` names once it is on screen and enabled; answers whether it did. */
function clickScript(find: string): string {
  return `(() => {
    const button = ${find};
    if (!button || button.getClientRects().length === 0 || button.disabled || button.getAttribute('aria-disabled') === 'true') return false;
    button.click();
    return true;
  })()`;
}

const bySelector = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const inDialog = (label: string) =>
  `[...document.querySelectorAll('[role=dialog] button')].find(button => button.innerText.trim().startsWith(${JSON.stringify(label)}))`;

const showProjects = `[...document.querySelectorAll('button')].find(button => button.innerText.trim() === 'Projects')?.click()`;

/** The end of what the open window (else the page) says, for the line that names a step that did not happen. */
const ON_SCREEN = `([...document.querySelectorAll('[role=dialog]')].at(-1) ?? document.body).innerText.replace(/\\s+/g, ' ').trim().slice(-400)`;

/**
 * Whether an open window shows the engine panel with its answer. The panel also draws while it still looks for an
 * engine ("checking"); that must not count, or the check would pass before Turn On Image Engine is there to press.
 */
const ENGINE_PANEL = `[...document.querySelectorAll('[role=dialog] [data-engine-door]')].some(door =>
  door.getAttribute('data-engine-door') !== 'checking' && door.getClientRects().length > 0
  && ((door.querySelector('[data-engine-door-sentence]')?.innerText ?? '').trim() !== '' || door.querySelector('[data-engine-door-action=restart-engine]') !== null))`;

/** Answers "shown" for a panel already on screen, "pressed" once it pressed Turn On Image Engine, false before either. */
export const OPEN_ENGINE_PANEL = `(${ENGINE_PANEL}) ? 'shown' : ${clickScript(inDialog('Turn On Image Engine'))} && 'pressed'`;

/** For the line that names a failed panel step: every engine panel's state, then what is on screen. */
export const ENGINE_PANEL_SEEN = `'engine panel: ' + ([...document.querySelectorAll('[data-engine-door]')]
  .map(door => door.getAttribute('data-engine-door') + (door.getClientRects().length > 0 ? '' : ' (hidden)')).join(', ') || 'none') + '; ' + ${ON_SCREEN}`;

/** How many photos of the newest run ended each way ("succeeded", or the reason it was held); null while it is still going. */
const RUN_OUTCOME = `(async () => {
  const settle = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  if (!(await indexedDB.databases()).some(entry => entry.name === 'gimpshop-automation-jobs')) return null;
  const database = await settle(indexedDB.open('gimpshop-automation-jobs'));
  try {
    const all = store => settle(database.transaction(store).objectStore(store).getAll());
    const job = (await all('jobs')).sort((a, b) => a.createdAt - b.createdAt).at(-1);
    if (!job || !['succeeded', 'failed', 'cancelled', 'interrupted'].includes(job.status)) return null;
    const outcome = {};
    for (const item of (await all('jobItems')).filter(entry => entry.jobId === job.id)) {
      const end = item.status === 'succeeded' ? 'succeeded' : String(item.skipReason ?? item.status);
      outcome[end] = (outcome[end] ?? 0) + 1;
    }
    return outcome;
  } finally { database.close(); }
})()`;

export async function realUseChecks({ page, dialog, log, stepMs = STEP_MS }: RealUseOptions): Promise<Record<string, boolean>> {
  /** Asks the page until it answers something other than false or null. */
  const until = async (step: string, script: string, seen = ON_SCREEN): Promise<unknown> => {
    const deadline = Date.now() + stepMs;
    for (;;) {
      const answer = await page.run(script);
      if (answer !== false && answer !== null && answer !== undefined) return answer;
      if (Date.now() >= deadline) throw new Error(`this did not happen: ${step}. On screen: ${String(await page.run(seen))}`);
      await new Promise(resolve => setTimeout(resolve, POLL_MS));
    }
  };
  const press = (label: string) => until(`press ${label}`, clickScript(inDialog(label)));
  const openLooks = () => until('open Looks', clickScript(bySelector('[data-project-methods-open]')));
  const check = async (name: string, work: () => Promise<boolean>): Promise<boolean> => {
    try {
      return await work();
    } catch (error) {
      log(`desktop: smoke ${name}: ${error instanceof Error ? error.message : 'failed'}`);
      return false;
    }
  };

  const folder = await mkdtemp(nodePath.join(tmpdir(), 'gimpshop-smoke-photos-'));
  const ownPanel = dialog.showOpenDialog;
  try {
    const look = await check('linked-folder-look', async () => {
      const drawn = await page.run(DRAW_PHOTOS) as string[];
      for (const [index, photo] of drawn.entries()) {
        await writeFile(nodePath.join(folder, `product-${String(index + 1)}.png`), Buffer.from(photo, 'base64'));
      }
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
      const importFolder = bySelector('[data-project-import-folder], [data-project-import-folder-first]');
      await until('open Projects', `(() => {
        if (${importFolder}) return true;
        ${showProjects};
        return false;
      })()`);
      await until('press Import Folder', clickScript(importFolder));
      await openLooks();
      await press('Continue');
      await press('Try on Samples');
      // The button works as soon as the first sample is ready, so it is pressed again until all three are accepted.
      await until('accept the samples and save the Look',
        `${clickScript(inDialog('Save Look'))} || (${clickScript(inDialog('Accept All Remaining'))}, false)`);
      await press('Apply Look to');
      // The window closes when the run starts. It may first offer the model download: refuse it and apply again.
      await until('start the run', `(() => {
        if (!document.querySelector('[role=dialog]')) return true;
        if (${clickScript(inDialog('Not Now'))}) setTimeout(() => ${clickScript(inDialog('Apply Look to'))}, 300);
        return false;
      })()`);
      const outcome = await until('finish the run', RUN_OUTCOME) as Record<string, number>;
      if (outcome.succeeded === PHOTOS && Object.keys(outcome).length === 1) return true;
      throw new Error(`the run ended with ${JSON.stringify(outcome)}`);
    });
    const panel = await check('engine-panel-opens', async () => {
      // A fresh page, so what the first check left open or answered cannot decide this one.
      await page.reload();
      await until('open the project again', `(() => {
        if (${bySelector('[data-project-methods-open]')}) return true;
        const card = ${bySelector('button[data-project-card]')};
        if (card) card.click(); else ${showProjects};
        return false;
      })()`);
      await openLooks();
      await until('choose samples', `${clickScript(inDialog('Continue'))} || (${clickScript(inDialog('New Look'))}, false)`);
      const opened = await until('press Turn On Image Engine, or find the engine panel already shown', OPEN_ENGINE_PANEL, ENGINE_PANEL_SEEN);
      if (opened === 'pressed') await until('show the engine panel', ENGINE_PANEL, ENGINE_PANEL_SEEN);
      return true;
    });
    return { 'linked-folder-look': look, 'engine-panel-opens': panel };
  } finally {
    dialog.showOpenDialog = ownPanel;
    await rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}
