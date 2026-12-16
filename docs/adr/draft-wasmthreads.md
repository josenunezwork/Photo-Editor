# ADR — Draft: The app is cross-origin isolated, and on-device models use several threads where that is safe

Decided by the wasmthreads lane (Claude Opus 5.5), 2026-12-16, under the delegated product decisions. This is the
separate decision that [ADR 0011](0011-raw-ingest-wasm.md) asked for under "Threads". Raises the LiteRT byte limits in
`scripts/check-bundle-budget.ts`.

## Context

The cut-out and upscale models run on the CPU when WebGPU is missing. With WebGPU, the cut-out model still runs once
a week on the CPU, to check that the GPU gives the same answer. That check sits in front of a person's first suggested
look. All of it used one core. WebAssembly threads need `SharedArrayBuffer`, which a browser gives only to a
cross-origin isolated page.

## Decision

- **Headers.** `public/_headers` sends `Cross-Origin-Embedder-Policy: require-corp` beside the existing
  `Cross-Origin-Opener-Policy: same-origin`. The hosted build does not: its sign-in frame comes from another site and
  would be refused. The build removes the line there, and `scripts/inspect-hosted-dist.ts` fails if it returns.
- **Files.** The threaded pair comes unchanged from the installed `@litertjs/core` 2.5.3. It is fetched on first use,
  in place of the one-thread pair, and is in no install list.
- **Who uses threads.** Only the cut-out worker and the upscale worker. One CPU model holds the threads at a time.
- **How many.** Half the cores, at most four; one when the device reports 4 GB of memory or less. Four is where the
  cut-out model stops gaining enough to take more cores from the page.
- **One thread remains the fallback.** It is used when the page is not isolated, when the threaded files fail or do not
  start within 30 s, and when a model cannot be prepared with threads. If a run with threads fails or is busy for 60 s,
  the page ends that worker, that request fails with the usual message, and every later worker in the tab uses one
  thread.
- **No deadlock on a full pool.** LiteRT normally starts another worker when its pool is empty, and then waits for it
  on the thread that has to start it. After start-up that is refused, so it becomes an error instead.
- **Service worker.** An isolated page refuses a worker script that lacks the header, and stored files may predate it.
  The new service worker adds the header to worker scripts it serves. It stores a page with the header set aside under
  another name, so that an older service worker, still in control just after an update, serves it as an ordinary page.

## Measurements

The production build in headless Chromium on a 30-core Apple silicon Mac that was also doing other work. "Before" is
the same build with the header removed. Models were already stored.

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

The threaded binary is 9,445,834 bytes, 2,864,090 compressed. The total WebAssembly limits rise by that and no more: to
28,546 kB raw and 8,714 kB gzip. A device downloads one LiteRT pair for these models, as before, unless it falls back.
First load does not grow: the entry and boot figures move by 0.02 kB or less. The hosted build carries the files unused.

## Consequences

- Anything embedded from another site must be fetched with CORS or sent with `Cross-Origin-Resource-Policy`.
- A new kind of worker needs nothing: the host sends the header for every file, and the service worker repairs old ones.
- Republishing a build from before this decision, without the header, stops workers in tabs that are still open until
  they are reloaded. `docs/DEPLOYMENT.md` says how to roll back without that.
- `npm run dev`, `vite preview` and hosts that ignore `_headers` stay on one thread.
- Not measured: Safari, Firefox, Windows, phones, and a device with few cores.
