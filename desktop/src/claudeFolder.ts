/**
 * The folder the `claude` command keeps its sign-in in, where the person chose another one than `~/.claude`. They say so with
 * CLAUDE_CONFIG_DIR in a file of their shell, and an app opened from the Dock never sees that: the command it runs then looks in the
 * usual folder and says that nobody is signed in. The files are only read; nothing in them is run. A line that names the folder for one
 * command alone (an alias, `CLAUDE_CONFIG_DIR=… claude`) is another sign-in and not the usual one, so it does not count.
 */
import { readFileSync, statSync } from 'node:fs';
import * as nodePath from 'node:path';

/** In the order the shell reads them: a later line wins. */
const FILES = { zsh: ['.zshenv', '.zprofile', '.zshrc', '.zlogin'], bash: ['.bash_profile', '.profile', '.bashrc'] } as const;
const MOST_LETTERS = 1_000_000;
const LINE = /^[ \t]*export[ \t]+CLAUDE_CONFIG_DIR=(?:"([^"`\\\n]*)"|'([^'\n]*)'|([^\s"'`\\;&|#()]+))[ \t]*(?:;[ \t]*)?(?:#.*)?$/gmu;

const textOf = (file: string): string => { try { const text = readFileSync(file, 'utf8'); return text.length > MOST_LETTERS ? '' : text; } catch { return ''; } };
const isFolder = (path: string): boolean => { try { return statSync(path).isDirectory(); } catch { return false; } };

export function claudeFolder(env: Readonly<Record<string, string | undefined>>, home: string): string | null {
  const given = env.CLAUDE_CONFIG_DIR;
  if (given) return given;
  let last: string | null = null;
  for (const file of env.SHELL?.endsWith('/bash') ? FILES.bash : FILES.zsh) {
    for (const [, inDouble, inSingle, bare] of textOf(nodePath.join(home, file)).matchAll(LINE)) {
      const open = inDouble ?? bare, said = open === undefined ? inSingle! : open.replace(/\$(?:HOME\b|\{HOME\})/gu, () => home);
      last = bare === undefined ? said : said.replace(/^~(?=\/|$)/u, () => home);
    }
  }
  // Another variable in it, or a folder that is not there: nothing is guessed.
  return last !== null && nodePath.isAbsolute(last) && !last.includes('$') && isFolder(last) ? last : null;
}
