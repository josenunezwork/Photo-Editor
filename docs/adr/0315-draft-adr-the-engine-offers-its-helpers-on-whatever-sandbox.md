# ADR 0315 — Draft ADR — The engine offers its helpers on whatever sandbox image is installed

Status: draft (lane eng-setup, 2026-12-22). Decided by the lane under the delegated product rule. Amends ADR 0223.
It changes no spending, consent or what leaves the device.

## Context

ADR 0223 offers the named helpers only when the launcher picks a LaMa image itself. With the image the manual builds,
`npm run engine` ran without them: no donor fill, mark removal or surface recolour. The desktop app asks for the helpers without
naming an image, so its bundled engine refused to start whenever Docker was running, and started when it was not.

## Decision

- When nothing names an image, the launcher uses, in this order: an installed image with the LaMa label, the default
  image, the newest installed image of `gimpshop/general-image-worker`. It names that image to the worker.
- It offers the helpers when that image holds what they import. The LaMa label is enough; otherwise one short container
  with no network, no host files, no write access and `--pull never` looks for the modules. If they are missing, or the
  look fails, the engine starts without the helpers and the check says why.
- With `sandbox: optional` and no image installed, the engine starts without its sandbox, as it does with no runtime.
- An image the person named, on the command line or in the settings, is still used exactly as ADR 0223 says.
- `npm run engine:setup-fill` is the one documented way to get the fill model. It states the download size and source
  first. The engine and the desktop app never run it.
