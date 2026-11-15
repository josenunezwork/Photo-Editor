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
