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

## Old code never runs

A build is used only when all of this is as it was when it was made: every source file in it, the names in every folder
above them that an import could mean, `vite.config.ts` and what it imports, the settings it evaluates to (defines, aliases,
endings, plugin names), the lockfiles, `package.json` of each package a worker loads, `tsconfig.json`, `.env` files, Node,
`NODE_ENV` and `VITE_*`, the checkout's own path, and the built files. The check reads about a thousand files and evaluates
the settings in a process of its own, 0.4 s at the start of each stage of a run. When something differs, a new build is
made (3 to 6 s) and the run says so. A commit is a difference too, because the settings name it.

**Limit:** a plugin of `vite.config.ts` that takes a file into account must say so with `addWatchFile`, and one that behaves
differently under an environment variable must show it in its name or a define. Otherwise the check cannot see a change.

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

Start it with `workerProgram(<its .ts file>)` and list it in `workers.mjs`. `import.meta.glob` is only known in the form
`import.meta.glob('/one/plain/path.ts', { eager: true })`: with any other, a new matching file would go unnoticed, so the
build stops and the run uses the source.
