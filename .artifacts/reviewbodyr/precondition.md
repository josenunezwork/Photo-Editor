## Production precondition — GO

Both production builds open the default desktop project Review at 1440 × 900 on the merged main source `40a5d0f31`. Node 24.20.0, Vite 6.4.3, Chromium 149.0.7827.55, dark Graphite, DPR 1. The previous startup crashes did not reproduce.

| Preview | Warm opening task maxima (ms) | Scroll p95 (ms) | Scroll frames |
| --- | --- | ---: | ---: |
| Standalone | 157, 155, 155 | 25.0 | 135 |
| Agentic | 157, 154, 157 | 25.0 | 132 |

Both fail the 50 ms opening limit. The recorded p95 is the sorted frame interval at index floor(0.95 × n). The 20 real wheel events advanced the pane from 139 to 13,139 CSS px. Both opened with all 1,000 shells and 743 prepared rows and settled with complete visible Before/After pairs. The replay uses 199 native-reader-validated records whose saved digests were unchanged. The valid runs had zero missing reads, zero page errors, and zero external requests. The agentic initial run caught two requests before their success callbacks fired. The repeat waited for settled reads and a 120 ms read lull before validating completeness.

The dev open/scroll profile sampled 1,418.4 ms in React render and reconciliation, 474.4 ms in render-time DOM construction/diff, and 213.0 ms in commit/effects. Candidate validation/comparison accounted for 1,157.3 ms and unattributed native activity 1,018.6 ms. React render is the largest attributed category and outweighs commit. Opening tasks were 198, 103 and 50 ms. Dev scroll p95 was 35.1 ms. These are diagnostic measurements. Production determines go/no-go.

The corrected card and judge's file guards govern the work. Only the prepared/pending body mounting change proceeds. The archived timing profile was cloned into this worktree and served on its existing, verified-free origin so its OPFS and IndexedDB records remained available. Provider spend was $0.
