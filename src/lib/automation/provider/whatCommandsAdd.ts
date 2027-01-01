/** What a person's own command sends beside what the app gives it, in a sentence for wherever they agree to a question. Measured with a stand-in for the provider. */
const ADDED: ReadonlyMap<string, string> = new Map([
  ['claude', 'Claude’s own program on this Mac adds the e-mail address and number of your account, a number for this Mac and which system it runs, as it does with everything you ask it.'],
  ['codex', 'Codex’s own program on this Mac adds your account and, if you keep any, your own notes for it (AGENTS.md).'],
  ['agy', 'Antigravity’s own program on this Mac adds your account and, if you keep any, your own notes for it (GEMINI.md).'],
]);
/** Null for a model of this Mac, and for a key, with which no command is started. */
export const addedBy = (sourceId: string): string | null => ADDED.get(sourceId) ?? null;
