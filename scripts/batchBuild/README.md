# Built files for batch workers

A batch starts twenty or so processes. Each used to translate the TypeScript source again through vite-node, and Prepare's
page asked a Vite development server for every module. Now the first worker a run starts looks for built files in
`node_modules/.cache/gimpshop-batch/`, and the workers and the page run from them. Nothing has to be built by hand and no
command changes: every command that starts these workers uses them.

| File | Does |
| --- | --- |
| `built.ts` | `workerProgram(source)` says what to run for a worker; finds, makes or refuses a build; never throws |
| `workers.mjs` | the workers that are built; one that is not listed runs from source |
| `sourceRoute.mjs` | vite-node's own server with the repository's settings, and a digest of those settings as evaluated |
| `build.mjs` | makes one build: takes the workers' modules from `sourceRoute.mjs`, and bundles the page with Vite |
| `run.mjs` | starts a worker from a build, with vite-node's own runner |
| `checkout.mjs` | the commit that is checked out unchanged, or why there is none; refuses what no commit or lockfile holds |
| `manifest.mjs` | records what a build was made from and compares it with the disk |
| `foundBuild.ts` | null in the source; in a build, the folder of that build |
| `editorPage.mjs`, `pageServer.ts` | the page's Vite settings, shared by both ways; serves the built page on 127.0.0.1 |
| `sourceWorkers.ts` | for tests that start a command with an environment of their own |

## The build decides nothing

Which file an import means, what its code becomes and which packages stay outside are answered by vite-node's server, the
one `vite-node <worker>` starts, with the repository's `vite.config.ts`, plugins included. The build stores its answers, and
`run.mjs` gives them to vite-node's runner. Do not add a bundler or a resolver here: two earlier versions had their own
rules, and each differed somewhere from the source. An import whose name is made while running is not stored; the worker
asks the source route for it then.

The page is bundled by Vite with the settings its development server gets. Every import is also put to such a server, and a
build that would take another file stops.

## Old code never runs: track or refuse

Built files belong to one commit. They are made and used only for a checkout that is exactly that commit, so whoever edits
code always runs the source, at the old speed, and one line says why. There is no list of ways code can change: what cannot
be tied to the commit or the lockfile is refused.

1. **The code** (`checkout.mjs`): one `git status` finds no modified, staged, untracked or ignored file in `src/`,
   `scripts/`, `desktop/`, `native/` or directly in the checkout. `.DS_Store`, `__pycache__/` and `*.tsbuildinfo` do not
   count, because every used checkout has them and no import can mean them. `.env` files do not count either: their contents
   are recorded.
2. **Links and places**: a symbolic link in those folders or among the packages, or a file read from anywhere else, stops the build.
3. **The packages**: `package-lock.json` and `node_modules/.package-lock.json` are the ones recorded, and both exist.
4. **Indirect settings**: a `tsconfig.json` with `extends` or `references` stops the build, and so does any
   `import.meta.glob` except `import.meta.glob('/one/plain/path.ts', { eager: true })`.

Vite's evaluated settings, Node, `NODE_ENV`, `VITE_*`, the checkout's own path and the built files must also be the recorded
ones, and the contents of the files read are compared as before, which finds a change git was told to overlook. The check
takes about 0.5 s at the start of each stage of a run. A new commit makes a new build (4 to 6 s), and the run says so.
Workers that a built worker starts use that same build, so an edit during a run reaches only its later stages.

**Limits:** a file edited by hand inside `node_modules` is noticed only if a worker or Prepare's page loads that very
file, or if it is the `package.json` of a file a worker loads; run `npm ci` or delete the cache after any other. A plugin of
`vite.config.ts` that behaves differently under an environment variable must show it in its name or a define.

A build that fails, a cache that cannot be read or written, or one deleted while a run uses it never stops a run: the
workers start from source and one line says why (a deletion noticed inside a worker is said on that worker's own output,
which some stages keep to themselves). A failed build is tried again after ten minutes at the earliest. A worker
that has started keeps its files open, so deleting the cache does not disturb it.

A run marks a build as its own before it checks or makes it, and until it ends, so runs that start together never delete
each other's. The two newest builds are kept, about 50 MB each.

## Tests run the source

Under Vitest `workerProgram` always answers with the source, and commands a test starts inherit that. A test that gives a
command an environment of its own must spread `SOURCE_WORKERS` into it. Only `batchBuild.heavy.test.ts` makes builds, of a
checkout in miniature. `GIMPSHOP_BATCH_BUILD=off` does the same for a run, to compare the two.

## Adding a worker

Start it with `workerProgram(<its .ts file>)` and list it in `workers.mjs`. If it reads code from a folder not named above, add
the folder to `CODE_FOLDERS` in `checkout.mjs`.
