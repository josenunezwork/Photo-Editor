/** Of two questions only the page is the same, never the pictures. The `claude` command keeps all of both for the next one, at a quarter more; with a page of fewer characters than this nothing of it is ever read again. */
const PAGE_WORTH_KEEPING = 4000;

/**
 * Said to the person's own `claude` each time it is started to answer a question of ours: none of their notes files for it, global, of a project or written by
 * itself, goes along, nor the folder it stands in, the Mac's system or the day. `--setting-sources ''` beside it keeps their settings out. What it adds all
 * the same is said where the person agrees (src/lib/automation/provider/whatCommandsAdd.ts).
 */
export const CLAUDE_ALONE: Readonly<Record<string, string>> = Object.freeze({
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO: '1', CLAUDE_CODE_DISABLE_CURRENT_DATE: '1',
});

export const isWorthKeeping = (page: string): boolean => page.length >= PAGE_WORTH_KEEPING;

/**
 * What the command keeps of a question for the next one. By itself it keeps all of it for an hour, which costs twice the reading. The steps of a wish follow
 * within seconds or a few minutes, so five minutes are enough. After a short page, such as that of a look at a result, comes nothing that could read it again.
 */
export const claudeKeeps = (page: string): Readonly<Record<string, string>> => (isWorthKeeping(page) ? { FORCE_PROMPT_CACHING_5M: '1' } : { DISABLE_PROMPT_CACHING: '1' });
