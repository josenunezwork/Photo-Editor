export const AGENTS_MAY_ACCEPT: boolean = false;

export const NOTICE = 'Opening these pictures in an agent sends them to that agent\'s provider. Do it only if the owner of the photos asked you to in this session.';
export const PERSON_ONLY = 'This pack is for a person only: an agent has had its look at these photos, and its answers to them would not be recorded.';

const AGENT_SHELL = ['CLAUDECODE', 'AI_AGENT', 'GEMINI_CLI', 'CURSOR_AGENT', 'CODEX_SANDBOX', 'CODEX_THREAD_ID'];
export const agentShell = (env: NodeJS.ProcessEnv = process.env): boolean => AGENT_SHELL.some(name => Boolean(env[name]));
