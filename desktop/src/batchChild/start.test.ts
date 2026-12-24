// What the release is started with inside the app, with the quality choice off and on.

import { EventEmitter } from 'node:events';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Loading the whole release takes seconds.
vi.setConfig({ testTimeout: 60_000 });

const CHOICE = '../../../src/lib/run/quality/choice';
const typed = process.argv, connected = Object.getOwnPropertyDescriptor(process, 'connected');
let folder: string;

beforeEach(async () => { folder = await realpath(await mkdtemp(join(tmpdir(), 'gimpshop-batch-quality-'))); });
afterEach(async () => {
  process.argv = typed;
  Reflect.deleteProperty(process, 'parentPort');
  if (connected) Object.defineProperty(process, 'connected', connected);
  else Reflect.deleteProperty(process, 'connected');
  vi.doUnmock(CHOICE);
  vi.restoreAllMocks();
  await rm(folder, { recursive: true, force: true });
});

/** The arguments the release finds. There is no bundle beside this source, so the start ends right after them. */
async function releaseArgv(on: boolean): Promise<string[]> {
  vi.resetModules();
  vi.doMock(CHOICE, async original => ({ ...await original<object>(), QUALITY_CHOICE_ON: on }));
  const parentPort = Object.assign(new EventEmitter(), { postMessage: vi.fn() });
  Object.assign(process, { parentPort });
  // The test runner loads files over this process's own channel, so that one stays open whatever the start says.
  Object.defineProperty(process, 'connected', { configurable: true, get: () => true, set: () => undefined });
  const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await import('./start');
  parentPort.emit('message', { data: { op: 'start', program: 'releaseCli', args: ['--in', folder, '--out', join(folder, 'out')] }, ports: [] });
  const args = process.argv.slice(2);
  await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
  return args;
}

interface CommandLine {
  parseReleaseArgs(args: readonly string[]): { readonly input: string; readonly qualityFlag?: string };
  chooseReleaseQuality(options: { readonly input: string }, world: object): Promise<{ readonly record: { readonly choice: string }; readonly sending?: object }>;
  folderPlace(folder: string): Promise<object>;
  saveQualityChoice(directory: string, place: object, choice: object): Promise<unknown>;
}
/** The release's own code. Named by text: its sources need the web app's type settings, which this folder does not have. */
async function commandLine(): Promise<CommandLine> {
  const all = {};
  // One after another: they share the replaced switch, and loaded side by side they wait for each other for ever.
  for (const name of ['quality/choiceStore', 'catalogue/releaseQuality', 'catalogue/release']) Object.assign(all, await import(/* @vite-ignore */ `../../../scripts/${name}.ts`));
  return all as CommandLine;
}

it('sends nothing for a folder with a saved Best quality yes', async () => {
  const args = await releaseArgv(true);
  const { parseReleaseArgs, chooseReleaseQuality, folderPlace, saveQualityChoice } = await commandLine();
  const directory = join(folder, 'choices');
  await saveQualityChoice(directory, await folderPlace(folder), { quality: 'best', limitMicros: 2_000_000 });
  const world = { directory, person: () => false, missing: () => Promise.resolve(null), ask: () => Promise.resolve(null), log: () => undefined };
  // The same folder from the command line may send: the yes is real.
  expect((await chooseReleaseQuality({ input: folder }, world)).sending).toBeDefined();
  const chosen = await chooseReleaseQuality(parseReleaseArgs(args), world);
  expect(chosen.record.choice).toBe('this-mac');
  expect(chosen.sending).toBeUndefined();
});

it('gives the release only what it knows while the choice is off', async () => {
  const args = await releaseArgv(false);
  expect(args).toEqual(['--in', folder, '--out', join(folder, 'out')]);
  const { parseReleaseArgs } = await commandLine();
  expect(parseReleaseArgs(args).qualityFlag).toBeUndefined();
});
