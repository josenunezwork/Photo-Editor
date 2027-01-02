/** The one place of this command that handles a key: where it comes from, and what may never be written. */
import { takeSecrets } from '../askHarness/takeSecrets';

export const KEY_PLACE = 'ANTHROPIC_API_KEY';
export const GOOGLE_KEY_PLACES = 'GEMINI_API_KEY or GOOGLE_API_KEY';

/** Made up: what a relay on this computer is told in the place of a key. */
export const RELAY_KEY = 'sk-ant-test-made-up-key-0000';

/** Google writes its keys in two ways: AIza… and, newer, AQ.… */
const KEY = /sk-ant-[\w-]*|AIza[\w-]{20,}|\bAQ\.[\w-]{20,}/giu;
export const holdsKey = (text: string): boolean => text.search(KEY) >= 0;
export const withoutKeys = (text: string): string => text.replace(KEY, '[key]');

/** Where start.mjs has put them. */
const HELD = Symbol.for('gimpshop.ask.key'), HELD_GOOGLE = Symbol.for('gimpshop.ask.googleKey');
const cleanKey = (value: string | undefined): string | null => {
  const key = value?.trim();
  if (!key) return null;
  return /^[\x21-\x7e]+$/u.test(key) ? key : null;
};

/**
 * Everything secret out of this process, before anything is started, and the keys alone back. Claude's command takes a key, or
 * another account that pays for each request, from its surroundings before it takes the plan: those names go, too.
 */
export function takeKeys(): { readonly claude: string | null; readonly google: string | null } {
  const held: unknown = Reflect.get(globalThis, HELD), heldGoogle: unknown = Reflect.get(globalThis, HELD_GOOGLE), all = takeSecrets();
  Reflect.deleteProperty(globalThis, HELD);
  Reflect.deleteProperty(globalThis, HELD_GOOGLE);
  for (const name of Object.keys(process.env)) if (/^(?:ANTHROPIC_|CLAUDE_CODE_USE_|GEMINI_|GOOGLE_)/iu.test(name)) Reflect.deleteProperty(process.env, name);
  const claude = cleanKey(typeof held === 'string' && held.trim() ? held : all[KEY_PLACE]);
  const google = cleanKey(typeof heldGoogle === 'string' && heldGoogle.trim() ? heldGoogle : all.GEMINI_API_KEY?.trim() || all.GOOGLE_API_KEY);
  return { claude, google };
}

export function takeKey(): string | null { return takeKeys().claude; }
