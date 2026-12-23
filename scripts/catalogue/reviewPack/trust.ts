/**
 * Whether a named agent may accept a stuck photo when the owner tells it to. Off, its picks are suggestions: shown first,
 * nothing accepted, nothing packaged. The text in method.txt has passed its blind test; what is left before this may be
 * turned on is in docs/adr, "a named reviewer may answer for stuck batch photos". A suggestion recorded while it was off
 * stays one: `effect` is saved.
 */
export const AGENTS_MAY_ACCEPT: boolean = false;

/** First line of the pack and of the command's output. */
export const NOTICE = 'Opening these pictures in an agent sends them to that agent\'s provider. Do it only if the owner of the photos asked you to in this session.';
/** Second line, when no agent can answer the pack any more. */
export const PERSON_ONLY = 'This pack is for a person only: an agent has had its look at these photos, and its answers to them would not be recorded.';

/** What coding agents set in the shells they start. It stops an honest mistake; a shell without these gets past it. */
const AGENT_SHELL = ['CLAUDECODE', 'AI_AGENT', 'GEMINI_CLI', 'CURSOR_AGENT', 'CODEX_SANDBOX', 'CODEX_THREAD_ID'];
export const agentShell = (env: NodeJS.ProcessEnv = process.env): boolean => AGENT_SHELL.some(name => Boolean(env[name]));
