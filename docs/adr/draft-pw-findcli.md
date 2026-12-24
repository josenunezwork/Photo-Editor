# Draft ADR: finding AI command-line tools installed with a version manager

**Status:** accepted (amends the location list of ADR 0267)

**Context.** The Mac app looked for `codex`, `claude` and `agy` in four folders. Tools installed with nvm, fnm, Bun or
pnpm were shown as not installed. npm's tools are scripts that also need the `node` they were installed with.

**Decision.**
- After the four folders, look for `codex`, `claude` and `gemini` in the default folders of nvm, fnm, Bun and pnpm, and
  for `claude` in `~/.claude/local`. The list stays fixed: no shell file, `PATH` or tool variable is read, so a custom
  folder is not found.
- A file there counts only when it and every folder and link on the way to it, through every link hop, belong to this
  person or root and are closed to other writers, by mode and by macOS access list (read with `/bin/ls -lde`; an
  unreadable list refuses).
- The app then runs the resolved real path, checked again just before each run, so a changed link cannot redirect it.
- For nvm and fnm, the program inside npm's `codex` package comes before the script, because it needs no `node`.
- At most 12 copies per version manager are listed, newest Node first, counting only versions that hold the tool.
- A tool runs with its own folder first on the search path, then the fixed list. The folder is left out when it, or the
  `node` in it, fails the same rule.

**Consequences.** Copies in the four original folders keep their place and their older rule (file mode only), because
Homebrew's folder is often group-writable; they run by real path only when the full rule holds. A person whose folders are group-writable
(umask 002) still sees "Not installed".
