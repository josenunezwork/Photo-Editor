# ADR 2041 — Draft ADR: a landing checks every build its change can break

Date: 2026-12-22

Status: Draft

## Context

Project pages closed an import cycle between two chunks, and Ask could no longer open in the desktop (agentic) build. The
landing was green: the gate made that build only for a hand-kept list of folders, and `src/ui/projects/` and
`src/lib/library/` were not on it. The web build held the same cycle. Its chunk check evaluated all 754 import orders
and passed, because no order read a value across the cycle yet. The static cycle check, 0.3 s, ran only on the desktop build.

## Decision

- `check-chunk-evaluation.ts` refuses a static import cycle on every build it is given, before it starts a browser.
- Anything the web build takes in also selects the desktop build, except the bundle pins and any test, `.md` or `.snap` file
  under `src/` that no source imports. There is no list of folders.
- The desktop build's checks run only after that build succeeded, never on the folder an earlier landing left.
- Following the import graph from the entry was tried and rejected: it takes 0.2 s, but it leaves out only 270 of 4,282
  source files and misses those loaded through `import.meta.glob`.
- Every test under `scripts/gate/` runs on every landing (about 5 s).

## Consequences

- A change to scripts alone makes neither build. A change to any source file adds the desktop build, 35 to 60 s on the
  Studio, whichever folder it is in.
- An allow-listed cycle must still prove that nothing reads across it while loading.
