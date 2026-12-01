# Local worker authority verification

The implementation was exercised on `c5d9fd158` with no paid provider calls. Synthetic loopback credentials were used only by the fixtures. The candidate was compared with the behavior at `e39c3b168` for the four defects.

| Path | Observed evidence |
| --- | --- |
| Pairing | The original pairing handler returned 200 for discovery plus an unauthenticated challenge. The restored handler refused missing and mismatched proof and a reused challenge, issued one session with valid proof, and accepted that session for status. A deliberately omitted proof check turned a required 403 into 200. |
| Model spend | The original ledger refused a model hold for an ordinary assignment and the service did not send ordinary turns through it. The worker settled an ordinary planner and critic call, refused the next task before creating a hold after restart, and dispatched a third call after an authenticated cap increase. Tests separately broke reserve and dispatch checks. Lowering only the session limit after the hold caused the worker to release it before dispatch. |
| Caps | Authenticated GET originally returned 404. The updated worker refused writes with missing proof or the wrong origin and rejected a negative limit. An authorized write persisted. Chromium exercised the browser controls at 1440 × 900 and 1280 × 720. Editing values generated zero writes and keyboard Save generated one write at each size. Reopening read back the worker limits. |
| Provider disclosure | The original OpenAI stub saw one correctly named multipart request but found no disclosure on disk. The new stub read the disclosure before each of two POSTs. Both receipt byte counts equaled the 14,023-byte encoded body and the ledger associated the known success and failure with their settlement. The Gemini stub matched its 14,982-byte JSON body and reached the provider POST once. Planner and critic payload checks both detected an intentionally restored original asset name. |
| Transport guards | A modified recipient URL, model or execution revision each prevented upload. A refused audit write and an abort during the audit each prevented upload. Removing each applicable check caused its negative test to fail. |

Both Node 24.20.0 typechecks exited zero. The focused spend policy run reported `Tests  4 passed | 4 skipped (8)`. The catalogue test reported `Tests  4 passed (4)` and passed 30 saved-look and 30 role-program comparisons with zero provider requests.

The full run reported `Test Files  4 failed | 443 passed (447)` and `Tests  5 failed | 4773 passed | 1 todo (4779)` after 1,142.70 seconds. The three worker failures were assertions against the old pairing response and the old ledger version after a planner turn. The focused rerun reported `Test Files  2 passed (2)` and `Tests  110 passed | 19 skipped (129)` after 4.16 seconds, including all three corrected assertions. The complete Node 24.20.0 worker and runtime rerun then reported `Test Files  186 passed (186)` and `Tests  2419 passed (2419)` after 173.02 seconds.

| Folder | Full run |
| --- | --- |
| Worker | 1,877 passed and 3 failed across 147 files. The complete rerun passed all 1,880. |
| Runtime | 539 passed across 39 files. |
| Editor library | 1,579 passed, 2 failed and 1 todo across 172 files. |
| Editor UI | 778 passed across 89 files. |

The two editor-library assertions reproduce at `40bf5141d`, `e39c3b168` and the candidate using the same source checks. Vitest in an archive of `e39c3b168` reported `Test Files  2 failed (2)` and `Tests  2 failed | 2 passed (4)` after 385 milliseconds. The catalogue implementation hash computed from each revision is `4fb25a81fb1b38441898dde3f60de904d06562e5aaccbbbc79abdcb3ec1f1dca`. The checked-in expectation starts with `9677061f`. The supposedly types-only LayerProgram module exports `FRAME_EXTENSION_PART` and `isFrameExtensionMatte` on all three revisions.

The identity replay used an explicit empty allow-list and serial arms with a 900-second per-case signal. The baseline finished seven retained cases, then its 1 GiB Docker sandbox exited with code 137 and Docker recorded an out-of-memory event. I stopped the candidate arm because the baseline produced no digest. A retry with a fresh 1 GiB sandbox per retained case waited for a shared test slot for more than 12 minutes. I canceled it in the queue. The 52-case removal identity comparison against `40bf5141d` remains open. The identity driver uses a local removal worker with provider dispatch disabled, so it supplies rendering parity evidence. The loopback and adapter fixtures exercise pairing, spend admission and outbound disclosure directly.
