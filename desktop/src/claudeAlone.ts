/**
 * Said to the person's own `claude` each time it is started to answer a question of ours: none of their notes files for it, global, of a project or written by
 * itself, goes along, nor the folder it stands in, the Mac's system or the day. `--setting-sources ''` beside it keeps their settings out. What it adds all
 * the same is said where the person agrees (src/lib/automation/provider/whatCommandsAdd.ts).
 */
export const CLAUDE_ALONE: Readonly<Record<string, string>> = Object.freeze({
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO: '1', CLAUDE_CODE_DISABLE_CURRENT_DATE: '1',
});
