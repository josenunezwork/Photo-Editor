# ADR 2137 — Draft ADR: a local program may inspect layers and adjustments and choose layers

Date: 2026-12-26. Status: accepted; decided in the lane `neon131` under the owner's standing delegation for local automation ergonomics while keeping what leaves the device unchanged.

## Context

Every Layer command acts on the currently chosen layer or layer selection, and `getStatus()` only reported the active layer and counts. A local program working on a photo with multiple layers (such as two text layers) could not see which layer was which, could not switch layers, could not select a range for Group Selected Layers or Merge, and could not inspect existing adjustments on the active layer.

## Decision

**What a local program may now do.**
- Read `getStatus().layers` through `window.gimpshopAutomation.getStatus()`: up to 100 entries ordered top-down as shown in the Layers panel with every group open (`{ number, name, type, visible, opacity, blendMode, chosen, words? }`).
- Read `getStatus().activeLayer.adjustments`: the active layer's adjustment nodes ordered newest-first (`{ number, name, strength, on, values }` with scalar user settings and finite numeric slider arrays such as Hue-Saturation, Color Balance, and Selective Color, excluding hidden versioned parameters, internal LUT `assetId`/`digest` keys, and curve/levels/gradient payloads).
- Run `editor.layer.choose-layer` with `number` (1-based top-down integer) to call `setActiveLayer(id)`, and `editor.layer.choose-layers` with `from` and `to` (1-based top-down integers, `from <= to`) to call `setLayerSelection(ids, activeId)`. Both are `sideEffect: 'view'`, add no History step, and refuse out-of-range numbers or inverted ranges with the layer count.
- `editor.layer.mask-copy-to-layer` and the Copy Mask to Layer UI now count `destinationIndex` top-down from 1, matching every other layer-numbered command.

**What still may not happen.**
- Neither `layers` nor `activeLayer.adjustments` leaves the device to an online provider. Both `openAiAutomationInstructions(status)` and `function_call_output` serialization in `responsesProtocol.ts` recursively strip `layers` and `activeLayer.adjustments` from status-shaped records at any depth (including array- and wrapper-nested payloads), guarded by a regression test.
- Layers are never addressed by name, path, or arbitrary id—only bounded 1-based top-down row numbers.
- Neither choose command mutates pixels, layer structure, visibility, or History, and no confirmation gate on destructive or external commands is changed.
