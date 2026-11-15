# 0130 — Responsive Raster Export and Honest Encoded Previews

## Status

Accepted 2026-11-15, decided by the planning session under the owner's delegation.

## Decision

Raster export encoding runs in a lazily loaded module worker. Full-document 8-bit export reads the existing
asynchronous GPU region path in bounded strips, fencing document identity and revision between strips. A fresh
export buffer transfers to the worker; borrowed buffers remain owned by their callers. Preview cancellation
terminates its encoder without canceling a requested download.

The former 16 MP preview cutoff is replaced by a 64 MP source/output preview memory limit. Export remains available
above that limit. Ordinary 24–48 MP photos get a small native-resolution region estimate followed by a full-file
measurement. The region estimate is explicitly approximate and never becomes an exact-byte receipt. TIFF and PDF
remain labelled source previews because browser image elements cannot display those files.

Resizing uses a separable tent in premultiplied linear light and returns straight-alpha pixels. This replaces the
canvas resize round trip, which quantizes RGB at low alpha. Native-size output retains its existing writer.

The existing recipe export step gains optional resize, preset and metadata-policy fields. Existing command ids,
shortcuts, format defaults and saved recipes remain valid. No network or filesystem authority is added.

Metadata choices describe the actual boundary: source location, camera information and timestamps are never
retained. Keep and Strip location retain only explicitly authored copyright fields; Strip all omits those fields.
Pixels remain sRGB and the source profile is never copied into an export. Last-used quality, matte, size and
metadata choice are saved locally per format; file names and authorship text are not added to this settings record.

## Evidence

A real 8000 × 6000 photograph at quality 85% produced identical native-size byte counts before and after worker
routing: JPEG 13,457,032 bytes, PNG 90,862,899 bytes, WebP 12,448,590 bytes. The encoder-only longest main-thread
tasks changed from 461/9,964/119 ms to 0/0/52 ms respectively in Chromium. These are encoder measurements,
separate from full editor readback and dialog timing.

## Timing table

Chromium, real photographs, Node 26.12.1 / zlib 1.2.12, one browser worker. The Long Tasks API reports tasks at
least 50 ms; “<50” means none was observed. Encoder setup/photograph decoding is excluded from encoder-only
numbers. Full editor preview and download rows include GPU readback and rendering. These are local measurements,
not a cross-device performance guarantee.

| Path | Before elapsed | After elapsed | Before longest task | After longest task |
| --- | ---: | ---: | ---: | ---: |
| 48 MP JPEG encoder, quality 85% | 1,469 ms | 688 ms | 461 ms | <50 ms |
| 48 MP PNG encoder | 9,971 ms | 13,062 ms | 9,964 ms | <50 ms |
| 48 MP WebP encoder, quality 85% | 9,984 ms | 11,276 ms | 119 ms | 52 ms |
| 48 MP full editor PNG preview | Not measured | 14,206 ms | Not measured | 79 ms |
| 48 MP JPEG download, after preview decode | Not measured | 2,696 ms | Not measured | <50 ms |
| 24 MP full editor PNG preview | Not measured | 8,847 ms | Not measured | <50 ms |
| 24 MP JPEG quality update, full file | Not measured | 1,179 ms | Not measured | Not separately measured |
| 24 MP JPEG download | Not measured | 1,380 ms | Not measured | <50 ms |

The 24 MP first region estimate arrived 161 ms after the dialog appeared (609 ms from opening the File menu).
A subsequent quality change produced its region estimate in 85 ms. The 48 MP JPEG preview and download both
measured 18,259,086 bytes; the 24 MP pair both measured 3,822,019 bytes. History remained unchanged in both journeys.
Resizing was inspected on real photographs; source names and photos are intentionally absent from tracked evidence.

## Remaining verification failure

The production build passes on the required Node 24.20.0 runtime, but the unchanged 375 kB Agent-family bundle
budget does not. With zlib 1.3.2.1-motley-42c2f19, the starting revision rebuilt in an isolated copy measures
376.28 kB; this implementation measures 376.27 kB. Node 26.12.1 / zlib 1.2.12 measures 375.55 kB and 375.53 kB
respectively. Neither runtime qualifies the budget. No budget was raised and no Ask implementation was changed
to hide the pre-existing failure. Landing still needs at least 1.27 kB removed from the Agent-family build under
the required runtime, followed by the bundle check. The focused export browser specification passes all three
journeys; the focused unit and chunk-policy selection passes 516 tests in 31 files.
