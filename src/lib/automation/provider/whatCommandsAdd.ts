/** What a person's own command sends beside what the app gives it, in a sentence for wherever they agree to a question. Measured with a stand-in for the provider. */
const ADDED: ReadonlyMap<string, string> = new Map([
  ['claude', 'Claude’s own program on this Mac adds the e-mail address and number of your account, a number for this Mac and which system it runs, as it does with everything you ask it.'],
  ['codex', 'Codex’s own program on this Mac adds which account is yours, as it does with everything you ask it.'],
  ['agy', 'Antigravity’s own program on this Mac adds which account is yours and, if you keep any, your own rules for it.'],
]);
/** Null for a model of this Mac, and for a key, with which no command is started. */
export const addedBy = (sourceId: string): string | null => ADDED.get(sourceId) ?? null;
/** Where codex keeps its sign-in in the keychain, its notes file cannot be left out (desktop/src/sections/ai.ts). */
export const OWN_NOTES_WOULD_GO = 'Codex was not asked, because your own AGENTS.md would be sent along; choose your Claude plan or an API key under Power in Preferences instead.';
