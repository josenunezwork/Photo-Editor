/**
 * `npm run engine -- --save-settings`: changes the settings named on the command line and leaves every other one alone.
 *
 * A save that cannot be understood changes nothing. The one thing a save removes unasked is what cannot go with the new
 * choice: another provider's program, model and effort, or the other spelling of the same choice.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import { boundedEditDistanceV1 } from '@/lib/automation/agent/creativePartner/spellingRepair';
import { CRITIC_OWN_SETTINGS, ENGINE_SETTINGS_FLAGS, INSTALLED_PROFILE, parseEngineSettings, PLANNER_OWN_SETTINGS, type EngineSettings } from './engineSettings';
import { GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER, GENERAL_IMAGE_PLANNER_PROVIDERS, generalImagePlannerUsesCli, type GeneralImagePlannerProvider } from './launcherBackend';

type Name = keyof EngineSettings;

/** The command or the saved file is not usable as it is, so nothing was saved. */
export class EngineSettingsSaveError extends Error {
  constructor(message: string, readonly exitCode: 64 | 1 = 64) { super(message); }
}

export interface EngineSettingsChange { readonly set: EngineSettings; readonly unset: readonly Name[] }

/** Two spellings of one choice; the engine refuses to start with both, so saving one replaces the other. */
const SAME_CHOICE: readonly (readonly [Name, Name])[] = [['planner-model', 'routine-model'], ['image-provider', 'image-providers']];

function settingNamed(typed: string): Name {
  // What follows `=` is never repeated: someone may have typed a key there.
  const [name = '', ...rest] = typed.split('=');
  if ((ENGINE_SETTINGS_FLAGS as readonly string[]).includes(name)) {
    if (rest.length > 0) throw new EngineSettingsSaveError(`Write --${name} and its value with a space between them, not "=".`);
    return name as Name;
  }
  const near = ENGINE_SETTINGS_FLAGS.map(flag => ({ flag, distance: boundedEditDistanceV1(name, flag, 2) })).sort((a, b) => a.distance - b.distance)[0]!;
  throw new EngineSettingsSaveError(`--${name} is not a setting the engine can save.${near.distance <= 2 ? ` Did you mean --${near.flag}?` : ' To see them all: npm run engine -- --help'}`);
}

/** Reads the settings a command names. Refuses anything it would otherwise have to ignore. */
export function engineSettingsChange(args: readonly string[]): EngineSettingsChange {
  const set: Partial<Record<Name, string>> = {}, unset = new Set<Name>();
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index]!;
    if (token === '--save-settings') continue;
    if (!token.startsWith('--')) throw new EngineSettingsSaveError('Write each setting as --name value. One of the words has no --name before it.');
    const value = args[index + 1], usable = value !== undefined && value !== '' && !value.startsWith('-');
    index += 1;
    if (token === '--unset') {
      if (!usable) throw new EngineSettingsSaveError('--unset needs the name of a setting without dashes, for example: --unset planner-model');
      unset.add(settingNamed(value));
      continue;
    }
    const name = settingNamed(token.slice(2));
    if (!usable) throw new EngineSettingsSaveError(`--${name} needs a value.`);
    if (set[name] !== undefined) throw new EngineSettingsSaveError(`--${name} is there twice.`);
    if ((name === 'planner-provider' || name === 'critic-provider') && !(GENERAL_IMAGE_PLANNER_PROVIDERS as readonly string[]).includes(value)) {
      throw new EngineSettingsSaveError(`--${name} must be one of: ${GENERAL_IMAGE_PLANNER_PROVIDERS.join(', ')}.`);
    }
    set[name] = value;
  }
  const both = [...unset].find(name => set[name] !== undefined);
  if (both) throw new EngineSettingsSaveError(`--${both} is both set and unset.`);
  if (unset.size === 0 && Object.keys(set).length === 0) throw new EngineSettingsSaveError('Name at least one setting to save, for example: npm run engine -- --save-settings --planner-provider codex-cli');
  return { set, unset: [...unset] };
}

export interface DroppedEngineSetting { readonly name: Name; readonly value: string; readonly because: string }

/** The settings after a change, and the ones that had to go because they do not go with it. */
export function changeEngineSettings(current: EngineSettings, { set, unset }: EngineSettingsChange): Readonly<{ settings: EngineSettings; dropped: readonly DroppedEngineSetting[] }> {
  const next: Partial<Record<Name, string>> = { ...current, ...set };
  for (const name of unset) delete next[name];
  const dropped: DroppedEngineSetting[] = [];
  const drop = (names: readonly Name[], because: string) => {
    for (const name of names) {
      const value = next[name];
      if (value === undefined || set[name] !== undefined) continue;
      dropped.push({ name, value, because });
      delete next[name];
    }
  };
  // The providers a start would use, so a default or a critic that follows the planner counts as a change too.
  const providers = (settings: EngineSettings) => {
    const planner = (settings['planner-provider'] ?? GENERAL_IMAGE_DEFAULT_PLANNER_PROVIDER) as GeneralImagePlannerProvider;
    return { planner, critic: (settings['critic-provider'] ?? planner) as GeneralImagePlannerProvider };
  };
  const before = providers(current), after = providers(next);
  for (const side of ['planner', 'critic'] as const) {
    if (before[side] === after[side]) continue;
    const because = `it was for ${before[side]}`, profile = `${side}-executable-profile` as const;
    drop(side === 'planner' ? PLANNER_OWN_SETTINGS : CRITIC_OWN_SETTINGS, because);
    // `installed` accepts whichever build is there, for any program; a fixed version names the old program's bytes.
    if (!generalImagePlannerUsesCli(after[side]) || next[profile] !== INSTALLED_PROFILE) drop([profile], because);
  }
  for (const [one, other] of SAME_CHOICE) {
    if (set[one] !== undefined) drop([other], `${one} replaces it`);
    if (set[other] !== undefined) drop([one], `${other} replaces it`);
  }
  return { settings: next, dropped };
}

const inFileOrder = (settings: EngineSettings): EngineSettings =>
  Object.fromEntries(ENGINE_SETTINGS_FLAGS.flatMap(name => settings[name] === undefined ? [] : [[name, settings[name]]]));
const reason = (error: unknown): string => error instanceof Error ? error.message : String(error);
const code = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;

/** Whole or not at all: a crash or a full disk leaves the file that was there. */
async function replaceFile(path: string, content: string | Uint8Array): Promise<void> {
  const pending = `${path}.pending-${randomUUID()}`;
  try {
    await writeFile(pending, content, { flag: 'wx', flush: true, mode: 0o600 });
    await rename(pending, path);
  } catch (error) {
    await rm(pending, { force: true });
    throw error;
  }
}

/** Saves the settings `args` names and returns what to tell the person. Throws `EngineSettingsSaveError` with the file untouched. */
export async function saveEngineSettings(path: string, args: readonly string[]): Promise<string> {
  if (!args.includes('--save-settings')) throw new EngineSettingsSaveError('--unset goes with --save-settings: npm run engine -- --save-settings --unset NAME');
  const change = engineSettingsChange(args);
  // A linked settings file stays a link: the file it points to is the one replaced.
  const target = await realpath(path).catch(() => path), previous = `${target}.previous`;
  const bytes = await readFile(target).catch((error: unknown) => {
    if (code(error) === 'ENOENT') return null;
    throw new EngineSettingsSaveError(`${target} could not be read: ${reason(error)}`, 1);
  });
  let current: EngineSettings;
  try { current = bytes === null ? {} : parseEngineSettings(bytes.toString('utf8')); }
  catch (error) { throw new EngineSettingsSaveError(`${reason(error)} Correct ${target}, or move it away, and save again.`, 1); }
  const { settings, dropped } = changeEngineSettings(current, change);
  const text = JSON.stringify(inFileOrder(settings), null, 2) + '\n';
  try { parseEngineSettings(text); } catch (error) { throw new EngineSettingsSaveError(reason(error)); }

  const named = Object.keys(change.set) as Name[];
  const lines = [
    ...named.map(name => current[name] === change.set[name] ? `  ${name}: ${current[name]!} (as before)` : `  ${name}: ${current[name] === undefined ? '' : `${current[name]} -> `}${change.set[name]!}`),
    ...change.unset.map(name => current[name] === undefined ? `  ${name} was not set` : `  ${name} removed (it was ${current[name]})`),
    ...dropped.map(({ name, value, because }) => `  ${name} removed too (it was ${value}): ${because}`),
  ];
  if (text === JSON.stringify(inFileOrder(current), null, 2) + '\n') return [`Nothing to change in ${target}`, ...lines, ''].join('\n');
  try {
    await mkdir(dirname(target), { recursive: true });
    if (bytes !== null) await replaceFile(previous, bytes);
    await replaceFile(target, text);
  } catch (error) { throw new EngineSettingsSaveError(`${target} could not be written: ${reason(error)}`, 1); }
  const others = Object.keys(settings).filter(name => !named.includes(name as Name)).length;
  return [
    `Saved in ${target}`,
    ...lines,
    ...(others > 0 ? [`${String(others)} other ${others === 1 ? 'setting stays' : 'settings stay'} as ${others === 1 ? 'it was' : 'they were'}.`] : []),
    ...(bytes === null ? [] : [`The file before this save: ${previous}`]),
    'Check the engine with them: npm run engine:doctor. They take effect the next time it starts: npm run engine',
    '',
  ].join('\n');
}
