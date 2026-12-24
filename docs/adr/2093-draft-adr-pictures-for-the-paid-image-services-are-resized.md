# ADR 2093 — Draft ADR: Pictures for the paid image services are resized with a sharper filter

- Status: proposed
- Date: 2026-12-24

## Context

A photo, or the part of it being edited, is resized to the size an image service accepts, and the reply is resized back.
Both steps averaged two neighbouring pixels each way, which softened fine lines and small print twice per edit.

## Decision

- Both steps use a clamped Catmull-Rom filter: four pixels each way, in linear light, with colour weighted by alpha. Every
  sample is held between its neighbours, so an edge gets no halo, and the colour under a transparent pixel never shows.
- The picture sent, the reply and the comparison copy change together. If only one did, a good reply would look moved. The
  fine step of the search that lines up a moved reply samples the same way, for the same reason.
- A moved reply that is put back into place as a whole uses the same filter. A regional one already had its own.
- The filter runs in WASM, or in plain code that rounds at the same steps. Both give the same bytes, so repeating a
  request repeats it exactly. The shared `resampleRgbaCatmullRom` is not used directly, because its plain code can differ
  from its WASM by one level.
- **What leaves the device.** The same part of the photo at the same size, to the same service. The pixels are sharper, so
  the bytes of every resized request change. Nothing else is added.

## Consequences

- One function serves every route, so the Gemini and OpenAI services, the agy route and the catalogue's clean plates
  (`scripts/catalogue/generatedCleanPlate.ts`) all change.
- Unchanged, byte for byte: removals on the tagged mask, which are sent and returned at their own size; anything else that
  needs no resize; and guide masks, which stay nearest-neighbour.
- On drawn lines and lettering, a send and a return keep 81%, 76% and 69% of the finest detail at three usual sizes. The old
  filter kept 59%, 58% and 52%.
- Resizing is about five times faster in WASM and about 1.7 times slower in plain code. Lining up a moved regional reply can
  take up to twice as long, a few tenths of a second more.
