/** The one place of this command that handles a key: where it comes from, and what may never be written. */
import { takeSecrets } from '../askHarness/takeSecrets';

export const KEY_PLACE = 'ANTHROPIC_API_KEY';

/** Made up: what a relay on this computer is told in the place of a key. */
export const RELAY_KEY = 'sk-ant-test-made-up-key-0000';

const KEY = /sk-ant-[\w-]*/giu;
export const holdsKey = (text: string): boolean => text.search(KEY) >= 0;
export const withoutKeys = (text: string): string => text.replace(KEY, '[key]');

/** Where start.mjs has put it. */
const HELD = Symbol.for('gimpshop.ask.key');
/**
 * Everything secret out of this process, before anything is started, and the key alone back. Claude's command takes a key, or
 * another account that pays for each request, from its surroundings before it takes the plan: those names go, too.
 */
export function takeKey(): string | null {
  const held: unknown = Reflect.get(globalThis, HELD), all = takeSecrets(), key = (typeof held === 'string' ? held : all[KEY_PLACE])?.trim();
  Reflect.deleteProperty(globalThis, HELD);
  for (const name of Object.keys(process.env)) if (/^(?:ANTHROPIC_|CLAUDE_CODE_USE_)/iu.test(name)) Reflect.deleteProperty(process.env, name);
  if (!key) return null;
  return /^[\x21-\x7e]+$/u.test(key) ? key : null;
}
