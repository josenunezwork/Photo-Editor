# Draft ADR: finding AI command-line tools installed with a version manager

**Status:** accepted (amends the location list of ADR 0267)

**Context.** The Mac app looked for `codex`, `claude` and `agy` in four folders. Tools installed with nvm, fnm, Bun or
pnpm were shown as not installed. npm's tools are scripts that also need the `node` they were installed with.

**Decision.**
- After the four folders, look for `codex`, `claude` and `gemini` in the default folders of nvm, fnm, Bun and pnpm, and
  for `claude` in `~/.claude/local`. The list stays fixed: no shell file, `PATH` or tool variable is read, so a custom
  folder is not found.
- A file there counts only when it, every folder above it, and its links' target belong to this person or root and are
  not writable by group or others.
- For nvm and fnm, the program inside npm's `codex` package comes before the script, because it needs no `node`.
- A tool runs with its own folder first on the search path, then the fixed list. The folder is left out when it, or the
  `node` in it, fails the same rule.

**Consequences.** Copies in the four original folders keep their place. A person whose folders are group-writable
(umask 002) still sees "Not installed".
