# General Image Worker

Loopback worker service for bounded image tasks, local sandboxed execution, and authoritative paid image-call accounting.

## Spending Ledger Limits

- The on-disk reservation ledger (`imageReservationLedger.ts`) guards against software bugs, concurrent worker starts, and crashes:
  - One writer is enforced per ledger path via an exclusive lock file with serialized stale-lock recovery.
  - Truncation, unknown versions, malformed fields, status/field contradictions (such as a `released` record carrying a charge or a `settled` record missing one), records referencing absent assignments, and a missing ledger alongside its `.initialized` marker all fail closed as `unreadable` and refuse paid dispatches until explicitly reset from Details.
- **Out of scope:** The ledger protects against bugs and crashes, not against the person editing their own files. A hand-edited record that is internally consistent but false, or deleting both the ledger and its initialization marker by hand, is out of scope.
- **App boundary:** Code running as the paired app itself is out of scope for worker HTTP endpoints. The boundary for `resetUnreadableSpendLedger` and `clearUnconfirmedHold` is that exactly one controller method calls each, invoked only from the Details button handlers (enforced by source-scan tests).
