/**
 * Whether a named agent may accept a stuck photo when the owner tells it to. Off, its picks are suggestions: shown first,
 * nothing accepted, nothing packaged. Turn it on only in a change that cites a passed blind test of the reviewer on packs
 * this code wrote, with badges, captions, screenshots, off-center pictures and single-candidate items in them
 * (docs/adr, "a named reviewer may answer for stuck batch photos"). A suggestion recorded while it was off stays one: `effect` is saved.
 */
export const AGENTS_MAY_ACCEPT: boolean = false;

/** First line of the pack and of the command's output. */
export const NOTICE = 'Opening these pictures in an agent sends them to that agent\'s provider. Do it only if the owner of the photos asked you to in this session.';

/** What coding agents set in the shells they start. It stops an honest mistake; a shell without these gets past it. */
const AGENT_SHELL = ['CLAUDECODE', 'AI_AGENT', 'GEMINI_CLI', 'CURSOR_AGENT', 'CODEX_SANDBOX', 'CODEX_THREAD_ID'];
export const agentShell = (env: NodeJS.ProcessEnv = process.env): boolean => AGENT_SHELL.some(name => Boolean(env[name]));
