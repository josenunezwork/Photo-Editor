/** The cutting models as the Mac app has them: its own models section, set up by a `desktop.json`, asked through the app's own doors. */
import { existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import { coverAt } from '@/lib/automation/askSet/coverAt';
import { samCutFinder } from '@/lib/automation/cutTool/samCutFinder';
import type { SamFinder } from '@/lib/automation/cutTool/samLooks';
import type { DesktopErrorCode } from '@/lib/platform/host/desktopBridgeContract';
import { webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { nativeSegment } from '@/ui/canvas/segmentation-lazy/desktopNativeSegmentation';

import { appFolder } from '../../../scripts/claudeKey/askWayChoice';
import { engineSettingsPath, readEngineSettings } from '../../../scripts/generalImageWorker/engineSettings';
import type { DesktopSection } from '../../src/ipcRouter';
import { createModelsSection, MODEL_TIMEOUTS, nodeDeps } from '../../src/sections/models';
import { afterWork } from '../pydesk/workTime';
import { inTurn } from './largeModels';

export interface ShellModels {
  /** Null where that `desktop.json` sets up no SAM, as in the app. */
  readonly sam: SamFinder | null;
  /** The free finder as the app runs it; its answers differ a little from those of the web's. */
  readonly cutout: (photo: Pixels, signal: AbortSignal) => Promise<Uint8Array>;
  /** Questions to SAM so far, and how long they took. */
  readonly asked: { times: number; ms: number };
  close(): Promise<void>;
}

/** So long a question may take, in work that this Mac could do for it. Before the first one the model starts, too: about 8 seconds on a quiet Mac. */
const ANSWER_MS = 90_000;
/** So long nobody waits again for a model that did not answer in time: each cut would take minutes to learn the same. */
const RESTS_MS = 5 * 60_000;

/** `folder`: where a `desktop.json` lies. Only that file is read, and nothing is written. */
export async function openShellModels(folder: string): Promise<ShellModels> {
  const home = resolve(folder);
  if (!existsSync(join(home, 'desktop.json'))) throw new Error(`There is no desktop.json in ${home}.`);
  return modelsOf(createModelsSection(nodeDeps({ userDataPath: home })));
}

/** SAM 3.1, which finds a thing by its name. */
export interface FinderByWords { readonly sam: SamFinder; readonly close: () => void }
/** The engine's own settings name the same three places as a `desktop.json` does. */
async function asEngineHasIt(): Promise<string | null> {
  const { 'sam31-checkpoint': sam31Checkpoint, 'sam31-code-root': sam31CodeRoot, 'sam31-python': modelsPython } = await readEngineSettings(engineSettingsPath(process.env)).catch(() => ({}) as Awaited<ReturnType<typeof readEngineSettings>>);
  return sam31Checkpoint && sam31CodeRoot && modelsPython ? JSON.stringify({ engineRepo: resolve(import.meta.dirname, '../../..'), modelsPython, sam31Checkpoint, sam31CodeRoot }) : null;
}
/**
 * The finder by words as this Mac has it: where the Mac app has it, else where the engine has it (docs/SAM_LOCAL_SETUP.md). Null where neither
 * has it. It fetches nothing and is quick to say so: the model starts with the first question, and again with the next one after another large model was asked (largeModels.ts).
 */
export async function finderByWordsHere(app = appFolder(), engine = asEngineHasIt): Promise<FinderByWords | null> {
  const own = nodeDeps({ userDataPath: app }), { requestMs, startMs } = MODEL_TIMEOUTS.sam31;
  // To start and to answer is work, to rest and to end is none. A command that is done waits for the child to end, and not for the time in which it would have to.
  const deps: typeof own = { ...own, setTimer: (callback, ms) => (ms === startMs || ms === requestMs ? afterWork(ms, callback) : setTimeout(callback, ms).unref()), clearTimer: (timer) => { if (typeof timer === 'function') (timer as () => void)(); else own.clearTimer(timer); } };
  for (const text of [deps.readText(join(app, 'desktop.json')), await engine()]) {
    if (text === null) continue;
    const { close, sam } = await modelsOf(createModelsSection({ ...deps, readText: (path) => (basename(path) === 'desktop.json' ? text : null) }));
    if (!sam) continue;
    const own = { rest: close, end: () => { void close(); } };
    return { sam: { byName: (part, text, signal) => inTurn(own, () => sam.byName(part, text, signal), signal), inBox: (part, box, signal) => inTurn(own, () => sam.inBox(part, box, signal), signal) }, close: own.end };
  }
  return null;
}

async function modelsOf(section: DesktopSection): Promise<ShellModels> {
  const { handlers } = section, asked = { times: 0, ms: 0 };
  /** For each model the section lets two wait and refuses the next; cuts side by side wait here instead. */
  const line = (): (<T>(work: () => Promise<T>) => Promise<T>) => { let isFree: Promise<unknown> = Promise.resolve(); return (work) => { const mine = isFree.then(work); isFree = mine.catch(() => undefined); return mine; }; }, forSam = line(), forFinder = line();
  type Segment = NonNullable<PlatformHost['models']>['segment'];
  const once: Segment = async (request) => { try { return { ok: true, value: await handlers['models.segment']!(request) as never }; } catch (error) { return { ok: false, code: (error as { desktopCode?: DesktopErrorCode }).desktopCode ?? 'failed' }; } };
  /** Until when nobody waits again for a model that did not answer in time. */
  const restsTo = new Map<string, number>(), late = { ok: false, code: 'timeout' } as const;
  let closings = 0;
  const models: NonNullable<PlatformHost['models']> = {
    status: async (request) => ({ ok: true, value: await handlers['models.status']!(request) as never }),
    segment: async (request) => {
      if (performance.now() < (restsTo.get(request.model) ?? 0)) return late;
      const before = closings;
      // One that broke off starts anew, and gives the same answer; not one that we ended.
      const answer = async (): ReturnType<Segment> => { const first = await once(request); return first.ok || first.code !== 'failed' || closings !== before ? first : once(request); };
      let stop = (): void => undefined;
      const said = await Promise.race([answer(), new Promise<typeof late>((done) => { stop = afterWork(ANSWER_MS, () => { done(late); }); })]);
      stop();
      if (!said.ok && said.code === 'timeout') restsTo.set(request.model, performance.now() + RESTS_MS);
      return said;
    },
  };
  const host: PlatformHost = { ...webPlatformHost, models }, finder = await samCutFinder(host, null);
  const timed = async <T,>(work: () => Promise<T>): Promise<T> => { const from = Date.now(); try { return await work(); } finally { asked.times += 1; asked.ms += Date.now() - from; } };
  return {
    asked,
    sam: finder && { byName: (...given) => forSam(() => timed(() => finder.byName(...given))), inBox: (...given) => forSam(() => timed(() => finder.inBox(...given))) },
    cutout: ({ data, height, width }, signal) => forFinder(async () => {
      const found = await nativeSegment('isnet', { width, height, rgba: new Uint8Array(data) }, { host, signal });
      if (!found) throw new NoAnswer('The cut-out model on this Mac did not answer.');
      return coverAt(found, { width, height });
    }),
    close: async () => { closings += 1; await section.stop?.(); },
  };
}
