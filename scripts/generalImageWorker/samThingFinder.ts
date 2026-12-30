import type { SamFinder } from '@/lib/automation/cutTool/samLooks';
import type { Pixels } from '@/lib/automation/askChain/types';
import type { WordFinds } from '@/lib/segmentation/findNamedThing';
import { SAM31_VERSION, type Sam31Request, type Sam31Response } from '@/lib/segmentation/sam31Protocol';

import { createHash } from 'node:crypto';

import { samWordFinder } from './samWordFinder';

interface Runner { segment(request: Sam31Request, signal: AbortSignal): Promise<Sam31Response> }

/** The runner takes one question at a time and refuses a second one: cuts made side by side wait here for their turn. */
const turns = new WeakMap<Runner, Promise<unknown>>();
function inTurn(runner: Runner): Runner {
  return { segment: (request, signal) => {
    const mine = (turns.get(runner) ?? Promise.resolve()).then(() => { signal.throwIfAborted(); return runner.segment(request, signal); });
    turns.set(runner, mine.catch(() => undefined));
    return mine;
  } };
}

/** The image worker's SAM as `cutOut` asks it: by name and by box. One that breaks off or does not start gave no answer, and the tool goes on without it. */
export function samThingFinder(oneAtATime: Runner): SamFinder {
  const runner = inTurn(oneAtATime);
  const raster = ({ data, height, width }: Pixels) => ({ width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });
  const orNothing = async (ask: Promise<WordFinds | null>, signal: AbortSignal): Promise<WordFinds | null> => { try { return await ask; } catch { signal.throwIfAborted(); return null; } };
  let asked = 0;
  return {
    byName: (part, words, signal) => orNothing(samWordFinder(runner, raster(part))(words, signal), signal),
    inBox: (part, box, signal) => {
      const { height, rgba, width } = raster(part), at = (x: number, y: number): readonly [number, number] => [Math.min(1, Math.max(0, x / width)), Math.min(1, Math.max(0, y / height))];
      const source = { width, height, rgbaBase64: Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength).toString('base64'), sha256: createHash('sha256').update(rgba).digest('hex') };
      const reply = runner.segment({ version: SAM31_VERSION, requestId: `boxed-${String(asked += 1)}`, source, mode: 'interactive', prompts: { foreground: [], background: [], box: [at(box.left, box.top), at(box.right, box.bottom)] } }, signal);
      return orNothing(reply.then(({ masks }) => ({ outlines: masks.map(({ alpha8Base64, score }) => ({ alpha: new Uint8Array(Buffer.from(alpha8Base64, 'base64')), score })) })), signal);
    },
  };
}
