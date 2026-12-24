# Draft ADR: finding AI command-line tools installed with a version manager

**Status:** accepted (amends the location list of ADR 0267)

**Context.** The Mac app looked for `codex`, `claude` and `agy` in four folders. Tools installed with nvm, fnm, Bun or
pnpm were shown as not installed. npm's tools are scripts that also need the `node` they were installed with.

**Decision.**
- After the four folders, look for `codex`, `claude` and `gemini` in the default folders of nvm, fnm, Bun and pnpm, and
  for `claude` in `~/.claude/local`. The list stays fixed: no shell file, `PATH` or tool variable is read, so a custom
  folder is not found.
- A copy counts only when it and every folder and link on the way to it, through every link hop, belong to this
  person or root and are closed to other writers, by mode and by macOS access list (read with `/bin/ls -lde`; an
  unreadable list refuses).
- The same rule holds for `~/.local/bin` and `~/.npm-global/bin`. This is stricter than before, when only the file's own
  mode was checked.
- In `/opt/homebrew/bin` and `/usr/local/bin`, the admin group may also write that one folder. Everything beyond it is held
  to the full rule. The Ollama app keeps the older file-mode rule.
- The rule is checked again just before each run. The CLI runs by the path it was found at, not by its resolved file:
  nobody else can redirect the link, and some shims choose their tool by the name they are called by.
- For nvm and fnm, the program inside npm's `codex` package comes before the script, because it needs no `node`.
- At most 12 copies per version manager are listed, newest Node first, counting only versions that hold the tool.
- A tool runs with its own folder first on the search path, then the fixed list. The folder is left out when it, or the
  `node` in it, fails the same rule.

**Consequences.** A CLI that worked before can now be refused, including one in `~/.local/bin` whose link passes through a
folder others can write. Today the person sees "Not installed" for it. The intended line, not built yet, names the folder:
"Not used, because other people on this Mac can change files in <folder>."
