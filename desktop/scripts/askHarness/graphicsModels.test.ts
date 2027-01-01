/** A hidden page that breaks off or stands still is asked once more as a new one, and one that says no is not. The page is played by a small program; the real one: deskCutters.test.ts. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { canTestBox } from './boxPort';
import { graphicsModel, type GraphicsModel } from './graphicsModels';

type Page = 'answers' | 'ends' | 'fails' | 'stands still' | 'says no' | 'leaves a helper';
const now = vi.hoisted(() => ({ pages: [] as string[], started: 0 }));
const PROGRAM = `const does = process.argv[1]; let held = Buffer.alloc(0);
const say = (op, bytes = Buffer.alloc(0)) => { const head = Buffer.alloc(5); head[0] = op; head.writeUInt32BE(bytes.length, 1); process.stdout.write(Buffer.concat([head, bytes])); };
const hear = (op, bytes) => {
  if (does === 'leaves a helper') { require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => undefined, 3000)'], { stdio: ['ignore', 1, 2] }); process.exit(1); }
  if (op === 1) return does === 'says no' ? say(4, Buffer.from('It is damaged.')) : say(3);
  if (does === 'ends') process.exit(1);
  if (does === 'fails') return say(4, Buffer.from('The chip is lost.'));
  if (does === 'answers') say(3, Buffer.from(bytes).reverse());
};
process.stdin.on('data', (piece) => { held = Buffer.concat([held, piece]); while (held.length >= 5 && held.length >= 5 + held.readUInt32BE(1)) { const end = 5 + held.readUInt32BE(1); hear(held[0], held.subarray(5, end)); held = held.subarray(end); } });
process.stdin.on('end', () => process.exit(0)); say(5);`;
vi.mock('node:child_process', async (original) => {
  const own = await original<typeof import('node:child_process')>();
  return { ...own, spawn: (_command: string, _args: readonly string[], options: object) => { now.started += 1; return own.spawn(process.execPath, ['-e', PROGRAM, now.pages.shift() ?? 'answers'], options); } };
});
/** So much work is done here in no time. */
vi.mock('../pydesk/workTime', () => ({ afterWork: (ms: number, onOver: () => void) => { const timer = setTimeout(onOver, ms / 40); return () => { clearTimeout(timer); }; } }));

describe.runIf(canTestBox())('a hidden page', () => {
  let model: GraphicsModel;
  const held = (): number => process.getActiveResourcesInfo().filter((one) => one === 'PipeWrap').length, before = held();
  beforeEach(() => { now.started = 0; model = graphicsModel({ is: 'usualCutter', files: [] }); });
  afterEach(() => { model.close(); });
  const ask = async (...pages: readonly Page[]): Promise<readonly [string, number]> => { now.pages = [...pages]; return [await model.run(Uint8Array.of(1, 2, 3)).then((made) => made.join(), (error: unknown) => (error as Error).message), now.started]; };

  it.each(['ends', 'fails', 'stands still'] as const)('that %s over a view leaves it to a new one', async (does) => { expect(await ask(does, 'answers')).toEqual(['3,2,1', 2]); });
  it('is given up after the second one', async () => { expect(await ask('ends', 'ends', 'answers')).toEqual(['The page of the graphics chip ended.', 2]); });
  it('that ends while it opens holds up nobody, though a helper that it left still has its pipes', async () => {
    expect(await ask('leaves a helper', 'answers')).toEqual(['3,2,1', 2]);
    await vi.waitFor(() => { expect(held()).toBe(before); });
  });
  it('is not asked again where it says no to the model itself', async () => { expect(await ask('says no', 'answers')).toEqual(['It is damaged.', 1]); });
});
