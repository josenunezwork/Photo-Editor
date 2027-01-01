# General Image Worker

Loopback worker service for bounded image tasks, local sandboxed execution, and authoritative paid image-call accounting.

## Image Provider Order

To enable fallback, replace the single `image-provider` in the engine settings with `"image-providers": "gemini,openai"`, or pass `--image-providers gemini,openai` when starting the engine. Keep an `image-cost-micros` ceiling that both providers accept. The engine doctor checks that credentials are available for each listed provider.

A billing refusal, quota refusal, or documented unbilled failure puts that provider on a 15-minute cooldown in the running worker. The engine settles the original call and shows which service the person can choose for a new request. Each paid dispatch needs consent for the named recipient and room under the selected spending limit.

## Spending Ledger Limits

- The on-disk reservation ledger (`imageReservationLedger.ts`) guards against software bugs, concurrent worker starts, and crashes:
  - One writer is enforced per ledger path via a kernel-owned exclusive loopback listener on `127.0.0.1` (port derived deterministically from the ledger's canonical real path into `49152–65535`). The kernel releases the lock automatically on any exit, including `SIGKILL`, leaving no stale lock files. If another image engine or foreign program already holds that port, paid calls are refused without touching the ledger; the worker retries the bind only when the person starts a new paid action.
  - On a normal stop (`SIGTERM`/`SIGINT` / `service.close()`), the worker keeps the ledger lock and waits for in-flight upstream image calls to settle up to `WORKER_SHUTDOWN_SETTLEMENT_DRAIN_MS` (120 s) before marking any still-open holds unconfirmed and exiting. Started with `npm run engine`, it stops this way after Ctrl+C and after a closed Terminal window too, because `scripts/engine-launch.mjs` tells it once and waits; started on its own (`npm run automation:image-worker`), a closed window is a hard kill. A hard kill (`SIGKILL` or power loss) cannot be drained: the kernel releases the lock immediately and open holds remain counted as unconfirmed on the next startup. What a picture from Gemini counts then: its real price where the answer names it; the most that it can cost by the price table, and not the full hold, where an answer came whose price cannot be read; nothing after a failure that is documented as not billed; and the full hold where no answer came.
  - Truncation, unknown versions, malformed fields, status/field contradictions (such as a `released` record carrying a charge or a `settled` record missing one), records referencing absent assignments, and a missing ledger alongside its `.initialized` marker all fail closed as `unreadable` and refuse paid dispatches until explicitly reset from Details.
- **Out of scope:** The ledger protects against bugs and crashes, not against the person editing their own files. A hand-edited record that is internally consistent but false, or deleting both the ledger and its initialization marker by hand, is out of scope.
- **App boundary:** Code running as the paired app itself is out of scope for worker HTTP endpoints. The boundary for `resetUnreadableSpendLedger` and `clearUnconfirmedHold` is that exactly one controller method calls each, invoked only from the Details button handlers (enforced by source-scan tests).
