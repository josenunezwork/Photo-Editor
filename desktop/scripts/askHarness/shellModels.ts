/** The cutting models as the Mac app has them: its own models section, set up by a `desktop.json`, asked through the app's own doors. */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import { coverAt } from '@/lib/automation/askSet/coverAt';
import { samCutFinder } from '@/lib/automation/cutTool/samCutFinder';
import type { SamFinder } from '@/lib/automation/cutTool/samLooks';
import type { DesktopErrorCode } from '@/lib/platform/host/desktopBridgeContract';
import { webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { nativeSegment } from '@/ui/canvas/segmentation-lazy/desktopNativeSegmentation';

import type { SectionContext } from '../../src/ipcRouter';
import { createSection } from '../../src/sections/models';

export interface ShellModels {
  /** Null where that `desktop.json` sets up no SAM, as in the app. */
  readonly sam: SamFinder | null;
  /** The free finder as the app runs it; its answers differ a little from those of the web's. */
  readonly cutout: (photo: Pixels, signal: AbortSignal) => Promise<Uint8Array>;
  /** Questions to SAM so far, and how long they took. */
  readonly asked: { times: number; ms: number };
  close(): Promise<void>;
}

/** `folder`: where a `desktop.json` lies. Never the person's own app folder: only that file is read, and nothing is written. */
export async function openShellModels(folder: string): Promise<ShellModels> {
  const home = resolve(folder);
  if (!existsSync(join(home, 'desktop.json'))) throw new Error(`There is no desktop.json in ${home}.`);
  const section = createSection({ userDataPath: home, isPackaged: false, isSmoke: false, getWindow: () => null, emit: () => undefined } satisfies SectionContext), { handlers } = section, asked = { times: 0, ms: 0 };
  /** For each model the section lets two wait and refuses the next; cuts side by side wait here instead. */
  const line = (): (<T>(work: () => Promise<T>) => Promise<T>) => { let isFree: Promise<unknown> = Promise.resolve(); return (work) => { const mine = isFree.then(work); isFree = mine.catch(() => undefined); return mine; }; }, forSam = line(), forFinder = line();
  const models: NonNullable<PlatformHost['models']> = {
    status: async (request) => ({ ok: true, value: await handlers['models.status']!(request) as never }),
    segment: async (request) => {
      try { return { ok: true, value: await handlers['models.segment']!(request) as never }; } catch (error) { return { ok: false, code: (error as { desktopCode?: DesktopErrorCode }).desktopCode ?? 'failed' }; }
    },
  };
  const host: PlatformHost = { ...webPlatformHost, models }, finder = await samCutFinder(host);
  const timed = async <T,>(work: () => Promise<T>): Promise<T> => { const from = Date.now(); try { return await work(); } finally { asked.times += 1; asked.ms += Date.now() - from; } };
  return {
    asked,
    sam: finder && { byName: (...given) => forSam(() => timed(() => finder.byName(...given))), inBox: (...given) => forSam(() => timed(() => finder.inBox(...given))) },
    cutout: ({ data, height, width }, signal) => forFinder(async () => {
      const found = await nativeSegment('isnet', { width, height, rgba: new Uint8Array(data) }, { host, signal });
      if (!found) throw new NoAnswer('The cut-out model on this Mac did not answer.');
      return coverAt(found, { width, height });
    }),
    close: async () => { await section.stop?.(); },
  };
}
