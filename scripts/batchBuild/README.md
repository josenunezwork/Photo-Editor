# Built files for batch workers

A batch starts twenty or so processes. Each used to translate the TypeScript source again through vite-node, and Prepare's
page asked a Vite development server for every module. Now the first worker a run starts looks for built files in
`node_modules/.cache/gimpshop-batch/`, and the workers and the page run from them. Nothing has to be built by hand and no
command changes: every command that starts these workers uses them.

| File | Does |
| --- | --- |
| `built.ts` | `workerProgram(source)` says what to run for a worker; finds, makes or refuses a build |
| `workers.mjs` | the workers that are built; one that is not listed runs from source |
| `build.mjs` | makes one build: the workers with esbuild, the page with Vite |
| `manifest.mjs` | records what a build was made from and compares it with the disk |
| `foundBuild.ts` | null in the source; in a build, the folder of that build |
| `pageServer.ts` | serves the built page on 127.0.0.1 |

## Old code never runs

A build is used only when all of this is the same, byte for byte, as when it was made: every source file in it, the
names of the code files in every folder above them, `vite.config.ts` and what it imports, the environment variables
those read, the lockfiles, `tsconfig.json`, `.env` files, Node, `NODE_ENV` and `VITE_*`, the checkout's own path, and the
built files. The check reads about a thousand files in about 0.1 s, at the start of each stage of a run.
When something differs, a new build is made (3 to 6 s) and the run says so. When that fails, the run deletes it, says
why and in which file, and starts its workers from source, as before. It tries again after ten minutes at the earliest.

**Limit:** the built workers take the aliases and defines of `vite.config.ts`, not its plugins. A plugin that changes
code a worker runs needs its counterpart in `build.mjs`. `__BUILD_SHA__` is `batch` in a build, not the commit.

A run marks a build as its own before it checks or makes it, and until it ends, so runs that start together never delete
each other's. The two newest builds are kept.

`GIMPSHOP_BATCH_BUILD=off` starts them from source, to compare the two. Tests always do.

## Adding a worker

Start it with `workerProgram(<its .ts file>)` and list it in `workers.mjs`. In a build `import.meta.url` and
`import.meta.dirname` still name the source file, so models, WebAssembly and Python helpers are read from where they are.
A form of `import.meta.glob` the build does not know stops it, and the run uses the source.
