# ADR 0223 — Draft: npm run engine prefers the newest installed LaMa toolkit image

- Status: accepted; decided by planning lane `edremplan` under the owner's delegation of architecture and product
  defaults, built in lane `edrem-engine`. It changes no spending, consent or what leaves the device.

## Context

`npm run engine` ran whatever sandbox image the saved settings named, or `gimpshop/general-image-worker:1` when none
was saved. Neither of those has local LaMa inpainting, so removals silently lost the LaMa layer source even when a
LaMa toolkit image (labelled `org.gimpshop.image-worker.inpaint=big-lama-local-v1`) was already installed. The doctor
only checked that the image existed. Separately, the worker printed the editor link before SAM 3.1 had loaded, so a
task started at once ran with no region capabilities and its regional paid repair was refused at the people check.

## Decision

- When the command line does not give `--docker-image`, and the saved or default image has no LaMa label, the
  launcher picks the newest installed image of the repository `gimpshop/general-image-worker` whose label
  `org.gimpshop.image-worker.inpaint` equals `big-lama-local-v1` exactly (newest by Docker creation time, ties broken
  by name). It adds `--qualified-python-tools installed` when that was not set, so the helpers and LaMa are offered
  for the picked image, and the doctor's sandbox image line says which image was picked instead of which, and how to
  make that the saved choice.
- A saved image that already has LaMa is kept, even when a newer LaMa image exists.
- `--docker-image` on the command line always wins as given. The doctor warns when it has no LaMa and names an
  installed LaMa image if there is one.
- When no qualifying image is installed, the configured or default image runs and the doctor warns that local LaMa
  inpainting is unavailable.
- When `qualified-python-tools` names a qualification file, the image is not changed: that file pins one image id.
- `npm run engine` waits up to 60 seconds for SAM 3.1 to load before printing the editor link, stops waiting at
  the runner's first failure, and says on stderr when it failed or is still loading. The `paired at` line that
  harnesses read is still printed at once.

## What still may not happen

- No image from any other repository is picked on the engine's own initiative, and nothing is pulled from a registry.
- The worker still pins the immutable image id and the label from one `docker image inspect`, as before.
- The raw `automation:image-worker` script reads no settings and makes no image choice; its default image is unchanged.
