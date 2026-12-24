# ADR 2079 — ADR draft (mb-er-speed-batchstart): batch workers run from built files on a clean checkout

- Status: accepted (decided by the lane under the owner's delegation of architecture decisions)
- Date: 2026-12-23

## Context

A release of 24 small photos spent more than half its time starting: each of about twenty worker processes translated the
source again, and Prepare's page loaded its modules one by one from a development server.

## Decision

- The workers and Prepare's page run from files built from the commit that is checked out. The first worker of a run makes the build
  if there is none; nobody runs a build step, and no command or `package.json` script changes.
- Track or refuse: a build is made and used only when git says the code is exactly the commit it is named after, the
  lockfiles are the same, no symbolic link or file from elsewhere is involved, and no setting or glob is indirect. Otherwise
  the run uses the source and one line on stderr says why. Three reviews of a version that listed what could change each
  found one more way an old build was used silently, so the list was replaced by this rule.
- Someone editing code therefore always runs the source, at the old speed. A batch on a clean checkout is faster.
- `.DS_Store`, `__pycache__/` and `*.tsbuildinfo` do not make a checkout unclean: nearly every used one has them.
- The workers are not bundled. The build asks vite-node's own server, with `vite.config.ts` and its plugins, for every
  module and every import, stores the answers, and the workers run them with vite-node's own runner. Which file an import
  means, defines, package loading and module order are therefore the source route's by construction. An earlier version
  bundled them with esbuild; two reviews each found an import it understood differently, so its rules were removed rather
  than corrected.
- The freshness check compares the evaluated settings, not the text of `vite.config.ts`.
- Prepare's page is bundled by Vite, and the build stops if any import of it means another file to Vite's development server.
- Trouble with the cache never stops a run: the workers start from source and one line says why.
- The check is repeated when a later stage starts its workers, so an edit during a run has the effect it had before.

## Consequences

- The first run after a commit is slower by the build, and still faster than starting from source.
- A build takes about 50 MB in `node_modules/.cache`. The two newest and those in use are kept.
- The command itself and the person check's workers still start from source.
