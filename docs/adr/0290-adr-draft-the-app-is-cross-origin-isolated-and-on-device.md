# ADR 0290 — ADR — Draft: The app is cross-origin isolated, and on-device models use several threads where that is safe

Decided by the wasmthreads lane (Claude Opus 5.5), 2026-12-16, under the delegated product decisions. This is the
separate decision that [ADR 0011](0011-raw-ingest-wasm.md) asked for under "Threads". Raises the LiteRT byte limits in
`scripts/check-bundle-budget.ts`. Amended the same day after review: isolation is turned on in two deploys.

## Context

The cut-out and upscale models run on the CPU when WebGPU is missing. With WebGPU, the cut-out model still runs once
a week on the CPU, to check that the GPU gives the same answer. That check sits in front of a person's first suggested
look. All of it used one core. WebAssembly threads need `SharedArrayBuffer`, which a browser gives only to a
cross-origin isolated page.

## Decision

- **Two deploys.** A tab keeps the build it opened on. An isolated page refuses a worker script that arrives without
  `Cross-Origin-Embedder-Policy`, so a tab opened on an isolated build and left open across a rollback to a build that
  does not send the header on its scripts cannot start workers: autosave and Save to Projects fail. Isolation is
  therefore turned on in two steps, and the second may only be published once the first is live:
  1. `public/_headers` sends `Cross-Origin-Embedder-Policy: require-corp` on every folder the build emits (`/assets/*`,
     `/worker-lazy/*`, `/segmentation-lazy/*`, `/agent-lazy/*` and the rest), and not on the page. The page is not
     isolated, so models stay on one thread, with the same results and speed as before.
     `scripts/check-isolation-headers.ts` lists the folders from the build itself and fails the build when one has no
     rule, or when the page has the header too early.
  2. A later deploy sends the header once, on `/*` (`PAGE_ISOLATED` in that file), which isolates the page and turns
     threads on. A rollback from it to step 1 keeps workers starting. `scripts/check-isolation-ready.ts`, run by
     `deploy-static.yml` before it uploads, refuses step 2 until the live build sends the header on a script in each
     folder step 2 uses. A folder the live build does not have passes only when the live page is itself isolated.

  The order protects tabs left open on an earlier build. Where nothing has been live yet, a first deployment starts
  with step 2, and the check passes because it finds no live build.
- **One rule, not one per folder.** Cloudflare Pages and Netlify apply every rule that matches a path, and `/*` matches
  files in every folder, so the header on `/*` reaches all workers and the folder rules of step 1 are not needed.
  Repeating it would be harmful: a host joins two values of one header, and a browser reads `require-corp,
  require-corp` as no policy. Step 2 therefore sends it once and the build refuses a repeat. The file has 12 rules;
  the build also fails above Cloudflare Pages' limits of 100 rules and 2,000 characters per header line, which that
  host enforces by silently ignoring what goes past them.
- **Hosted.** The hosted build is never isolated: its sign-in frame comes from another site and would be refused. The
  build removes every embedder line there, and `scripts/inspect-hosted-dist.ts` fails if one returns.
- **Files.** The threaded pair comes unchanged from the installed `@litertjs/core` 2.5.3. It is fetched on first use,
  in place of the one-thread pair, and is in no install list.
- **Who uses threads.** Only the cut-out worker and the upscale worker. One CPU model holds the threads at a time.
- **How many.** Half the cores, at most four; one when the device reports 4 GB of memory or less. Four is where the
  cut-out model stops gaining enough to take more cores from the page.
- **One thread remains the fallback.** It is used when the page is not isolated, when the threaded files fail or, once
  their bytes are here, do not start within 30 s, and when a model cannot be prepared with threads. If a run with
  threads fails or is busy for 60 s, the page ends that worker, that request fails with the usual message, and every
  later worker in the tab uses one thread.
- **Every start ends, and the page hears how; no download is ever cut off.** A download that is still moving, or may
  still move, is never a failure. A model worker's script is imported untimed. Its runtime's script and `.wasm` are
  fetched whole first, untimed, with progress to the page, and LiteRT is handed those bytes. Workers that start together
  take turns on each file (Web Locks), so one downloads it and the rest read the service worker's copy; the first waits
  up to 2 s for that copy only while another is waiting its turn. Only the start is timed, from all bytes being here to
  ready: a minute, and the clock waits while the worker waits for an answer or reads a body, so it never ends a worker
  that is downloading a model. A body nobody is reading yet does not hold it. A stall with no error keeps waiting, as before, until the person
  cancels. A fetch or import that errors ends the start at once, with its reason. The worker's first code reports a
  script that could not load, because a failed import inside a worker never reaches the page as an error and every
  request would wait forever. Whether the device lacked a connection is asked of the server itself with a HEAD request,
  which the service worker never answers from its store; a server that has not answered after 5 s is an ordinary
  failure. Only when the server cannot be reached do callers say "This
  feature needs to load once while you're online", in their own place (Select Subject and Select Background, Ask's
  Point mark, Ask's subject and background areas, the subject cut-out step of recipes, and on-device upscale). A
  missing or damaged file, WebAssembly blocked, or a start that timed out gives each caller's usual failure message
  (`src/lib/segmentation/modelStart.ts`). The next request starts a new worker, so trying again needs no reload.
  Saved-Look methods that use the object model fail and retry as before; their wording is unchanged because that code
  is covered by the method digest.
- **No deadlock on a full pool.** LiteRT normally starts another worker when its pool is empty, and then waits for it
  on the thread that has to start it. After start-up that is refused, so it becomes an error instead.
- **Service worker.** An isolated page refuses a worker script that lacks the header, and stored files may predate it.
  From step 1 the service worker adds the header to every worker script it serves, which also covers a tab on a step 2
  build after a rollback. It stores a page with the header set aside under another name, so that an older service
  worker, still in control just after an update, serves it as an ordinary page. In step 1 it never puts the header back
  on a page; only the step 2 worker does.

## Measurements

The production build in headless Chromium on a 30-core Apple silicon Mac that was also doing other work, with the page
isolated as in step 2. "Before" is the same build with the header removed, which is also what step 1 gives. Models were
already stored.

| What a person waits for | Before | After |
| --- | --- | --- |
| First suggested look, weekly check due, WebGPU | 8.9–9.5 s | 5.4–5.9 s |
| First suggested look, no WebGPU | 18.2–18.6 s | 7.7 s |
| First cut-out, weekly check due, WebGPU | 6.1 s | 2.5 s |
| Each later cut-out, no WebGPU | 4.7–4.9 s | 1.3 s |
| Upscale, 1000 × 1000 to 2000 × 2000 | 1.0 s | 0.5–0.6 s |

Later cut-outs with WebGPU do not change (about 0.1 s). The raw output of the cut-out, people and upscale models
has the same SHA-256 with one thread and with several, on eight varied inputs each. So do a finished cut-out and a
finished upscale, and the finished looks are identical pixel for pixel. Saved looks therefore stay valid.

With a fault forced, each of these still gave the same cut-out on one thread: loader or binary refused (5 s), thread
workers blocked (5 s), binary or thread workers never arriving (35 s). A worker stuck in a run failed its request after
60 s, and the next one worked.

Checked with the header on: the image engine on localhost, provider calls (answered by stubs), the sandboxed frame for
project capabilities, the export preview window, links to other sites, and the desktop shell's own smoke test. The host
of the Ask marking model allows cross-origin reads, which is what the app uses. The app does not open images by link.

## Cost

The production build bundles at most four workers at once (`scripts/worker-build-gate.ts`). Without that bound, which
before came only from the order modules were found in, the project workers built together and the build went past
CI's 4 GB heap.

The threaded binary is 9,445,834 bytes, 2,864,090 compressed. The total WebAssembly limits rise by that and no more: to
28,546 kB raw and 8,714 kB gzip. A device downloads one LiteRT pair for these models, as before, unless it falls back.
First load does not grow: the entry and boot figures move by 0.02 kB or less. The hosted build carries the files unused.

## Consequences

- Anything embedded from another site must be fetched with CORS or sent with `Cross-Origin-Resource-Policy`.
- A new kind of worker needs nothing. A new output folder needs a rule in `public/_headers` until step 2; the build
  names it.
- With step 2 live, republishing a build from before step 1 stops workers in tabs that are still open: autosave and
  Save to Projects fail there until each tab is reloaded, and unsaved work can be lost. Roll back no further than
  step 1. `docs/DEPLOYMENT.md` says so beside the rollback steps.
- A visitor whose service worker is still from before step 1 when step 2 is published, and who arrives on a link with a
  query string, gets an isolated page while that old worker still serves stored worker scripts without the header,
  until the new worker takes over. Not fixed here; it affects only visitors who did not open the app while step 1 was
  live.
- Cloudflare Pages reads at most 100 rules from `_headers`; step 1 uses 86, and the build check fails above 100.
  Step 2 drops the folder rules again.
- Hosts that ignore `_headers` stay on one thread. `npm run dev` and `npm run preview` do not read that file either, but
  send its two isolation headers (`localIsolation` in `vite.config.ts`); a hosted dev server sends only the opener one.
- Not measured: Safari, Firefox, Windows, phones, and a device with few cores.
