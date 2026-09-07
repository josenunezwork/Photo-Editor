# CP10 W0 complete-tile CPU feasibility

Source `3e291cfe`. Experiment: `tile-proof-feasibility.mjs`, outside production.

```sh
node experiments/cp10/tile-proof-feasibility.mjs
CP10_TILE_EDGE=256 node experiments/cp10/tile-proof-feasibility.mjs
```

Both runs passed eight size/storage cases, eleven rejection cases, and one producer
alias-after-copy case. Rejection cases: missing tile, repeated tile, reordered tile,
wrong placement, incorrect partial edge, wrong GL orientation, source drift, wrong
storage, nonfinite native value, fractional alpha, changed protected pixel. Positive
cases include partial edges and spatially asymmetric native/mask orientation. Every
pixel's four channels is examined; 24 MP requires 96,000,000 output channels.

The experiment generates synthetic native-shaped Float32/Uint8 arrays; they are not
GPU captures or camera images. It applies the unit-range independent preservation
equation and format bound, copies incoming tiles into private reusable buffers,
validates every pixel and hashes all accepted tile bytes. Its correlation digest
uses tile order and is deliberately not the legacy full-frame digest. It creates
no production proof/grant and tests no native publication/Undo/Redo or spatial op.
HDR and two-region composition profiles remain unimplemented in this prototype.
The synthetic generator and prototype live in the same file, so this is feasibility
and adversarial bookkeeping evidence, not independent full production oracle parity.

| Tile edge | Storage | Extent | Tiles | Examined channels | Producer+private working array bytes | Functional elapsed ms | Largest consume stage ms |
|---|---|---|---:|---:|---:|---:|---:|
| 512 | rgba16f-float32 | 513×515 | 4 | 1,056,780 | 34,078,720 | 83.4 | 79.0 |
| 512 | rgba16f-float32 | 2000×1500 | 12 | 12,000,000 | 34,078,720 | 856.2 | 123.0 |
| 512 | rgba16f-float32 | 4000×3000 | 48 | 48,000,000 | 34,078,720 | 3189.9 | 68.2 |
| 512 | rgba16f-float32 | 6000×4000 | 96 | 96,000,000 | 34,078,720 | 6423.2 | 69.8 |
| 512 | rgba8 | 513×515 | 4 | 1,056,780 | 8,912,896 | 39.0 | 31.7 |
| 512 | rgba8 | 2000×1500 | 12 | 12,000,000 | 8,912,896 | 298.0 | 32.7 |
| 512 | rgba8 | 4000×3000 | 48 | 48,000,000 | 8,912,896 | 1073.4 | 21.2 |
| 512 | rgba8 | 6000×4000 | 96 | 96,000,000 | 8,912,896 | 2143.2 | 21.4 |
| 256 | rgba16f-float32 | 513×515 | 9 | 1,056,780 | 8,519,680 | 78.2 | 22.9 |
| 256 | rgba16f-float32 | 2000×1500 | 48 | 12,000,000 | 8,519,680 | 814.6 | 18.0 |
| 256 | rgba16f-float32 | 4000×3000 | 192 | 48,000,000 | 8,519,680 | 3237.9 | 17.6 |
| 256 | rgba16f-float32 | 6000×4000 | 384 | 96,000,000 | 8,519,680 | 6496.2 | 30.5 |
| 256 | rgba8 | 513×515 | 9 | 1,056,780 | 2,228,224 | 52.1 | 15.7 |
| 256 | rgba8 | 2000×1500 | 48 | 12,000,000 | 2,228,224 | 261.8 | 5.3 |
| 256 | rgba8 | 4000×3000 | 192 | 48,000,000 | 2,228,224 | 1058.7 | 5.5 |
| 256 | rgba8 | 6000×4000 | 384 | 96,000,000 | 2,228,224 | 2100.6 | 5.8 |

These are Node CPU functional timings, not browser latency or GPU evidence. Total
elapsed includes synthetic input generation; consume-stage time includes private
copy, exhaustive numerical checks and tile-byte correlation hashing. Run order is
fixed, with no repeated distribution; do not infer production speedups from it.

The tracked per-stream working arrays stay independent of full source area: two
sets of four color tile carriers plus mask. At 512 edges that is 34,078,720 bytes
for Float32 and 8,912,896 for RGBA8; 256 edges reduce those values to 8,519,680 and
2,228,224. These counts exclude unrelated JS/runtime/fixture objects and do not
measure process RSS/heap peak or VRAM. Production admission must also include source
leases, retained masks, caches, preview scratch, history and full lifecycle costs.

**Falsified assumption:** a 512×512 unit of float proof is not necessarily a ≤50 ms
cooperative stage. The observed 3 MP largest stage was 123.0 ms, with 12/24 MP maxima
68.2/69.8 ms. The matched 256-edge run's observed maxima were 18.0/17.6/30.5 ms for
3/12/24 MP. Use 256 as an initial candidate or yield within larger tiles; real-browser
backends and CPU cancellation still require qualification. Smaller tiles improve
bounded-stage responsiveness without establishing lower total settlement latency.

Raw receipts are in `receipts/tile-feasibility-512.json` and
`receipts/tile-feasibility-256.json`, also retained under `/private/tmp/cp10-evidence/`.
