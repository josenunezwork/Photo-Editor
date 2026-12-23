# Draft: package order, network doors and giant files are held by a check

Status: draft (lane cx/mb-f0-edges, Stage 0 of the foundations plan). Decided by the lane under the owner's delegation.

Context: imports between folders had one lint rule, nothing noticed a new network call or key name, and the largest files
grew without limit. A reviewer had to see each of these.

Decision: `npm run edges:check` (`scripts/gate/edges/edges.mjs`) compares the whole tree with records of today's state.
It runs in `verify:quick` and the gate. The eslint rule `edges/structure` runs the same code per file, so a landing, which
lints only changed files, meets it before merge.

- **Order.** `layers.json` puts every folder of `src/` in one of 13 ordered layers, and `scripts/` in `tools` or
  `research`. A file imports its own layer or lower. Scripts use `src/` only up to `image-engine`, never the screens;
  tools never import research; `src/` never imports `scripts/`.
- **Type-only imports count.** A type that points up still ties the two folders together. The record keeps the kind, so a
  recorded type import may not become a runtime one.
- **Network doors.** `fetch`, sockets, beacons, Node network modules, provider packages, provider hosts and provider key
  names appear only in the files under `network/`, each with a reason. A new door needs a review of what leaves the
  device, then its own line.
- **Size.** A file over 2,000 lines may pass its recorded size by at most 20 lines, so a small fix lands; a new
  file gets the same 20 over 2,000. The record never rises, so the 20 lines are shared by all later landings. The record follows once a
  file is 100 lines smaller; the slack keeps two lanes that each trim a little from meeting in the record.
- **Records only shrink.** Import and size records may not grow against main, by total, so a moved file can carry its
  lines along. `npm run edges:check -- --shrink` removes what is no longer needed, and `-- --record`
  re-records the tree; once main has records it writes nothing if they would grow.

Limits: this detects, it does not block a request. Tests, fixtures, Python, `supabase/` and vendored files in `public/` are
not read. An address or module name put together at run time is not seen, nor is a request made by an image or a link.
